import { storeMedia } from "./storage.ts"
import { history } from "../domain/generation.ts"
import { execute } from "../domain/index.ts"
import type { Task } from "../domain/model.ts"
import { ensure, first, https, object, post, string } from "./http.ts"
import { providers, type Mutate, type ProviderEnv } from "./types.ts"

async function storePng(base64: string, env: ProviderEnv) {
  ensure(base64.length < 28_000_000)
  const bytes = Uint8Array.from(atob(base64), c => c.charCodeAt(0))
  ensure([137, 80, 78, 71, 13, 10, 26, 10].every((n, i) => bytes[i] === n))
  return storeMedia(env, bytes, "image/png", "png")
}

async function generate(env: ProviderEnv, task: Task, model: string, messages: ReturnType<typeof history>) {
  const prompt = task.prompt
  if (model === "gemini") {
    const endpoint = "https://generativelanguage.googleapis.com/v1beta/models/" +
      encodeURIComponent(env.GEMINI_MODEL ?? "gemini-2.5-flash") + ":generateContent"
    const reply = await post(endpoint, { "x-goog-api-key": env.GEMINI_API_KEY! },
      { contents: messages.map(m => ({ role: m.role === "assistant" ? "model" : "user",
        parts: [{ text: m.content }] })), generationConfig: { maxOutputTokens: 4096 } }, 90000)
    const parts = object(first(reply.candidates).content).parts
    ensure(Array.isArray(parts))
    return parts.map(p => object(p)).filter(p => p.thought !== true).map(p => string(p.text)).join("")
  }
  const base = https(env.OPENAI_BASE_URL || "https://api.openai.com/v1").href.replace(/\/$/, "")
  const headers = { Authorization: "Bearer " + env.OPENAI_API_KEY }
  if (task.kind === "image") {
    const size = task.style.endsWith(":3:4") ? "1024x1536" :
      task.style.endsWith(":1:1") ? "1024x1024" : "1536x1024"
    const reply = await post(base + "/images/generations", headers, {
      model: env.OPENAI_IMAGE_MODEL ?? "gpt-image-1.5", prompt: prompt + "\nStyle: " + task.style,
      size, n: 1, output_format: "png", quality: "medium",
    }, 150000)
    return storePng(string(first(reply.data).b64_json), env)
  }
  const reply = await post(base + "/chat/completions", headers, {
    model: env.OPENAI_MODEL ?? "gpt-4.1-mini", messages,
    max_completion_tokens: 4096,
  }, 90000)
  return string(object(first(reply.choices).message).content)
}

export async function runModel(env: ProviderEnv, mutate: Mutate, data: Record<string, unknown>) {
  const { provider, taskId } = data
  if (provider === "replicate") return predict(env, mutate, taskId)
  const enabled = providers(env)
  ensure(typeof provider === "string" && enabled.models.includes(provider), "模型未启用", 400)
  // 先持久化领取标记，CAS 重试范围内只读取和修改状态，网络请求只在提交后发起。
  const claim = await mutate((s, ctx) => {
    const task = s.tasks.find(t => t.id === taskId && t.userId === ctx.user?.id)
    ensure(task, "任务不存在", 404)
    if (task.status !== "pending") return null
    ensure(task.kind === "text" || (task.kind === "image" && provider === "openai" && enabled.images),
      "此模型不支持该任务", 400)
    ensure(!task.provider || task.provider === provider, "任务已绑定其他模型", 409)
    if (task.dispatchedAt !== undefined) {
      ensure(ctx.now - task.dispatchedAt > 300000, "该任务正在生成", 409)
      execute(s, { ...ctx, user: null }, "system.finish", { taskId, success: false, error: "上次生成已超时" })
      return null
    }
    task.dispatchedAt = ctx.now
    task.provider = provider
    return { task, messages: history(s, task) }
  })
  if (!claim) return { taskId }
  let output: string | undefined
  try {
    const result = (await generate(env, claim.task, provider, claim.messages)).trim()
    if (result.length && result.length <= 32000) output = result
  } catch {
    // 不持久化供应商原始错误，里面可能包含密钥、用户输入或暂存链接。
  }
  await mutate((s, ctx) => {
    if (s.tasks.find(t => t.id === taskId)?.status !== "pending") return
    execute(s, { ...ctx, user: null }, "system.finish", output ?
      { taskId, success: true, output } : { taskId, success: false, error: "生成服务暂时不可用" })
  })
  ensure(output, "生成未完成，预占已释放")
  return { taskId }
}

async function fetchOutput(env: ProviderEnv, task: Task, output: unknown) {
  const url = https(Array.isArray(output) ? output[0] : output)
  ensure(url.hostname === "replicate.delivery" || url.hostname.endsWith(".replicate.delivery"))
  ensure(!url.port)
  const response = await fetch(url, { redirect: "error", signal: AbortSignal.timeout(30000) })
  const max = 24 * 1024 * 1024
  ensure(response.ok && response.body && Number(response.headers.get("content-length")) <= max)
  const reader = response.body.getReader()
  const blocks: Uint8Array[] = []
  let length = 0
  while (true) {
    const next = await reader.read()
    if (next.done) break
    length += next.value.length
    if (length > max) {
      await reader.cancel()
      throw new Error("媒体文件过大")
    }
    blocks.push(next.value)
  }
  const bytes = new Uint8Array(length)
  let offset = 0
  for (const block of blocks) {
    bytes.set(block, offset)
    offset += block.length
  }
  const tag = (start: number, value: string) =>
    Array.from(value).every((v, i) => bytes[i + start] === v.charCodeAt(0))
  if (task.kind === "image") {
    if (tag(0, "\x89PNG\r\n\x1a\n")) return storeMedia(env, bytes, "image/png", "png")
    if (tag(0, "\xff\xd8\xff")) return storeMedia(env, bytes, "image/jpeg", "jpg")
    if (tag(0, "RIFF") && tag(8, "WEBP")) return storeMedia(env, bytes, "image/webp", "webp")
  }
  if (task.kind === "music") {
    if (tag(0, "RIFF") && tag(8, "WAVE")) return storeMedia(env, bytes, "audio/wav", "wav")
    if (tag(0, "ID3") || (bytes[0] === 255 && (bytes[1] & 224) === 224)) {
      return storeMedia(env, bytes, "audio/mpeg", "mp3")
    }
  }
  if (task.kind === "video" && tag(4, "ftyp")) return storeMedia(env, bytes, "video/mp4", "mp4")
  throw new Error("不支持的媒体格式")
}

// 预测 ID 是恢复进度的唯一依据。未能拿到 ID 时不重发计费请求。
// 每次轮询只领取一次短租约，防止重复刷新同时下载和写入同一件作品。
async function predict(env: ProviderEnv, mutate: Mutate, taskId: unknown) {
  const claim = await mutate((s, ctx) => {
    const task = s.tasks.find(t => t.id === taskId && t.userId === ctx.user?.id)
    ensure(task, "任务不存在", 404)
    if (task.status !== "pending") return { done: true } as const
    ensure(providers(env).replicate.includes(task.kind), "模型未启用", 400)
    ensure(!task.provider || task.provider === "replicate", "任务已绑定其他模型", 409)
    const timeout = task.predictionId ? 3_600_000 : 300_000
    if (task.dispatchedAt !== undefined && ctx.now - task.dispatchedAt > timeout) {
      execute(s, { ...ctx, user: null }, "system.finish", { taskId, success: false, error: "等待生成超时" })
      return { done: true } as const
    }
    if ((task.dispatchedAt !== undefined && !task.predictionId) ||
        (task.pollingAt !== undefined && ctx.now - task.pollingAt < 90_000)) return { done: false } as const
    task.provider = "replicate"
    task.dispatchedAt ??= ctx.now
    task.pollingAt = ctx.now
    return { task }
  })
  if (!claim.task) return { taskId, pending: !claim.done }
  const { task } = claim
  const base = "https://api.replicate.com/v1/predictions"
  const headers = { Authorization: "Bearer " + env.REPLICATE_API_TOKEN }
  let predictionId = task.predictionId
  let pending = false
  let output: string | undefined
  try {
    if (!predictionId) {
      const version = task.kind === "image" ? env.REPLICATE_IMAGE_VERSION :
        task.kind === "video" ? env.REPLICATE_VIDEO_VERSION : env.REPLICATE_MUSIC_VERSION
      const job = await post(base, { ...headers, "Cancel-After": "30m" },
        { version, input: { prompt: task.prompt } })
      const id = string(job.id)
      ensure(/^[a-zA-Z0-9_-]{1,128}$/.test(id))
      predictionId = id
      pending = !["failed", "canceled", "aborted"].includes(String(job.status))
    } else {
      pending = true
      const response = await fetch(base + "/" + predictionId, { headers, redirect: "error", signal: AbortSignal.timeout(15000) })
      if (response.ok) {
        const job = object(await response.json())
        ensure(job.id === predictionId)
        if (job.status === "succeeded") {
          pending = false
          output = await fetchOutput(env, task, job.output)
        } else if (job.status === "failed" || job.status === "canceled" || job.status === "aborted") pending = false
      } else if (response.status === 404 || response.status === 410) pending = false
    }
  } catch {
    // 已领取 ID 后轮询异常允许重查，创建失败和媒体校验失败直接释放。
  }
  await mutate((s, ctx) => {
    const current = s.tasks.find(t => t.id === taskId)
    if (current?.status !== "pending" || current.pollingAt !== task.pollingAt) return
    delete current.pollingAt
    if (pending) current.predictionId = predictionId
    else execute(s, { ...ctx, user: null }, "system.finish", output ?
      { taskId, success: true, output } : { taskId, success: false, error: "媒体生成未完成" })
  })
  ensure(pending || output, "生成未完成，预占已释放")
  return { taskId, pending }
}

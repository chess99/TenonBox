import { storeMedia } from "./storage.ts"
import { history } from "../domain/generation.ts"
import { execute } from "../domain/index.ts"
import { taskResult, taskTimedOut, type Context, type DomainState, type Task } from "../domain/model.ts"
import { ensure, first, https, object, post, string } from "./http.ts"
import { allowedOutput, enqueue, poll, type Queue } from "./queue.ts"
import { isOpenRouter, providers, type Mutate, type ProviderEnv } from "./types.ts"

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
    ...(isOpenRouter(env) ? { max_tokens: 4096 } : { max_completion_tokens: 4096 }),
  }, 90000)
  return string(object(first(reply.choices).message).content)
}

// 领取和回写都检查时限，防止迟到的结果延长预占或在超时后扣款。
function finishOverdue(s: DomainState, ctx: Context, task: Task) {
  if (!taskTimedOut(task, ctx.now)) return false
  execute(s, { ...ctx, user: null }, "system.finish", { taskId: task.id, success: false, error: "等待生成超时" })
  return true
}

export async function runModel(env: ProviderEnv, mutate: Mutate, data: Record<string, unknown>) {
  const { provider, taskId } = data
  if (provider === "replicate" || provider === "fal" || provider === "kie") return predict(env, mutate, taskId, provider)
  const enabled = providers(env)
  ensure(typeof provider === "string" && enabled.models.includes(provider), "模型未启用", 400)
  // 先持久化领取标记，CAS 重试范围内只读取和修改状态，网络请求只在提交后发起。
  const claim = await mutate((s, ctx) => {
    const task = s.tasks.find(t => t.id === taskId && t.userId === ctx.user?.id)
    ensure(task, "任务不存在", 404)
    if (task.status !== "pending") return { result: taskResult(task) }
    ensure(task.kind === "text" || (task.kind === "image" && provider === "openai" && enabled.images),
      "此模型不支持该任务", 400)
    ensure(!task.provider || task.provider === provider, "任务已绑定其他模型", 409)
    if (finishOverdue(s, ctx, task)) return { result: taskResult(task) }
    ensure(task.dispatchedAt === undefined, "该任务正在生成", 409)
    task.dispatchedAt = ctx.now
    task.provider = provider
    return { task, messages: history(s, task) }
  }, { taskId })
  if (claim.result) return claim.result
  let output: string | undefined
  try {
    const result = (await generate(env, claim.task, provider, claim.messages)).trim()
    if (result.length && result.length <= 32000) output = result
  } catch {
    // 不持久化供应商原始错误，里面可能包含密钥、用户输入或暂存链接。
  }
  return mutate((s, ctx) => {
    const current = s.tasks.find(t => t.id === taskId && t.userId === ctx.user?.id)
    ensure(current, "任务不存在", 404)
    if (current.status !== "pending" || finishOverdue(s, ctx, current)) return taskResult(current)
    execute(s, { ...ctx, user: null }, "system.finish", output ?
      { taskId, success: true, output } : { taskId, success: false, error: "生成服务暂时不可用" })
    return taskResult(current)
  }, { taskId })
}

async function fetchOutput(env: ProviderEnv, provider: Queue, task: Task, output: unknown) {
  const url = https(Array.isArray(output) ? output[0] : output)
  ensure(allowedOutput(provider, url))
  const signal = AbortSignal.timeout(30000)
  // 只重试明确的下载超时，不把重定向或其他网络错误当作暂时故障。
  const read = <T>(operation: Promise<T>) => operation.catch((error: unknown) => {
    if (signal.aborted && (error === signal.reason ||
        (error instanceof DOMException && error.name === "AbortError"))) return undefined
    throw error
  })
  const response = await read(fetch(url, { redirect: "error", signal }))
  if (!response) return
  if (response.status === 408 || response.status === 429 ||
      (response.status >= 500 && response.status < 600)) {
    void response.body?.cancel().catch(() => {})
    return
  }
  const max = 24 * 1024 * 1024
  ensure(response.ok && response.body && Number(response.headers.get("content-length")) <= max)
  const reader = response.body.getReader()
  const blocks: Uint8Array[] = []
  let length = 0
  while (true) {
    const next = await read(reader.read())
    if (!next) return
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
async function predict(env: ProviderEnv, mutate: Mutate, taskId: unknown, provider: Queue) {
  const claim = await mutate((s, ctx) => {
    const task = s.tasks.find(t => t.id === taskId && t.userId === ctx.user?.id)
    ensure(task, "任务不存在", 404)
    if (task.status !== "pending") return { result: taskResult(task) }
    const enabled = providers(env)
    ensure(provider === "replicate" ? enabled.replicate.includes(task.kind)
      : task.kind === "image" && enabled.imageProviders.includes(provider), "模型未启用", 400)
    ensure(!task.provider || task.provider === provider, "任务已绑定其他模型", 409)
    if (finishOverdue(s, ctx, task)) return { result: taskResult(task) }
    if ((task.dispatchedAt !== undefined && !task.predictionId) ||
        (task.pollingAt !== undefined && ctx.now - task.pollingAt < 90_000)) return { result: taskResult(task) }
    task.provider = provider
    task.dispatchedAt ??= ctx.now
    task.pollingAt = ctx.now
    return { task }
  }, { taskId })
  if (claim.result) return claim.result
  const { task } = claim
  let predictionId = task.predictionId
  let pending = false
  let output: string | undefined
  try {
    if (!predictionId) {
      predictionId = await enqueue(provider, env, task)
      pending = true
    } else {
      const result = await poll(provider, env, predictionId)
      pending = result.state === "pending"
      if (result.state === "complete") {
        output = await fetchOutput(env, provider, task, result.output)
        pending = output === undefined
      }
    }
  } catch {
    // 不泄露上游鉴权信息、文件签名或用户内容。终态异常统一释放预占。
  }
  return mutate((s, ctx) => {
    const current = s.tasks.find(t => t.id === taskId && t.userId === ctx.user?.id)
    ensure(current, "任务不存在", 404)
    if (current.status !== "pending" || finishOverdue(s, ctx, current) || current.pollingAt !== task.pollingAt)
      return taskResult(current)
    delete current.pollingAt
    if (pending) current.predictionId = predictionId
    else execute(s, { ...ctx, user: null }, "system.finish", output ?
      { taskId, success: true, output } : { taskId, success: false, error: "媒体生成未完成" })
    return taskResult(current)
  }, { taskId })
}

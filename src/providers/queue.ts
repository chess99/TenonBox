import type { Task } from "../domain/model.ts"
import { ensure, first, object, post, string } from "./http.ts"
import type { ProviderEnv } from "./types.ts"

export type Queue = "replicate" | "fal" | "kie"
type Status = { state: "pending" | "failed" } | { state: "complete"; output: unknown }
const pending: Status = { state: "pending" }
const failed: Status = { state: "failed" }
const fal = "https://queue.fal.run/fal-ai/flux"
const kie = "https://api.kie.ai/api/v1/jobs"
const replicate = "https://api.replicate.com/v1/predictions"

const sizes = {
  "3:4": "portrait_4_3", "4:3": "landscape_4_3", "1:1": "square_hd", "16:9": "landscape_16_9",
}
function ratio(task: Task): keyof typeof sizes {
  const size = task.style.split(":").slice(-2).join(":")
  return Object.hasOwn(sizes, size) ? size as keyof typeof sizes : "1:1"
}

function auth(env: ProviderEnv, provider: Queue) {
  if (provider === "fal") return { Authorization: "Key " + env.FAL_KEY }
  return { Authorization: "Bearer " + (provider === "kie" ? env.KIE_API_KEY : env.REPLICATE_API_TOKEN) }
}

export function allowedOutput(provider: Queue, url: URL) {
  if (url.port || url.hash) return false
  if (provider === "kie") return url.hostname === "tempfile.aiquickdraw.com"
  const domain = provider === "fal" ? "fal.media" : "replicate.delivery"
  return url.hostname === domain || url.hostname.endsWith("." + domain)
}

export async function enqueue(provider: Queue, env: ProviderEnv, task: Task) {
  const headers = auth(env, provider)
  let id: unknown
  const prompt = task.prompt + "\nStyle: " + task.style.split(":")[0]
  if (provider === "fal") {
    const job = await post(fal + "/schnell", headers, {
      prompt, image_size: sizes[ratio(task)], num_images: 1, enable_safety_checker: true, output_format: "png",
    })
    id = job.request_id
  } else if (provider === "kie") {
    const job = await post(kie + "/createTask", headers, {
      model: "google/nano-banana", input: { prompt, aspect_ratio: ratio(task), output_format: "png" },
    })
    ensure(job.code === 200)
    id = object(job.data).taskId
  } else {
    const version = task.kind === "image" ? env.REPLICATE_IMAGE_VERSION :
      task.kind === "video" ? env.REPLICATE_VIDEO_VERSION : env.REPLICATE_MUSIC_VERSION
    const job = await post(replicate, { ...headers, "Cancel-After": "30m" }, { version, input: { prompt: task.prompt } })
    ensure(!["failed", "canceled", "aborted"].includes(String(job.status)))
    id = job.id
  }
  ensure(typeof id === "string" && /^[a-zA-Z0-9_-]{1,128}$/.test(id))
  return id
}

// 固定拼装每家服务的状态地址，忽略响应中的自定义查询链接。临时断网只重查，不重复计费。
async function get(url: string, headers: { Authorization: string }) {
  const response = await fetch(url, { headers, redirect: "error", signal: AbortSignal.timeout(15000) })
    .catch(() => null)
  if (!response || response.status === 429 || response.status === 408 || response.status >= 500) return null
  ensure(response.ok)
  return object(await response.json())
}

export async function poll(provider: Queue, env: ProviderEnv, id: string): Promise<Status> {
  ensure(/^[a-zA-Z0-9_-]{1,128}$/.test(id))
  const headers = auth(env, provider)
  if (provider === "fal") {
    const path = fal + "/requests/" + id
    const job = await get(path + "/status", headers)
    if (!job) return pending
    if (job.request_id !== id || job.error) return failed
    if (job.status === "IN_QUEUE" || job.status === "IN_PROGRESS") return pending
    if (job.status !== "COMPLETED") return failed
    const result = await get(path, headers)
    if (!result) return pending
    if (result.error || (Array.isArray(result.has_nsfw_concepts) && result.has_nsfw_concepts.includes(true))) return failed
    return { state: "complete", output: string(first(result.images).url) }
  }
  if (provider === "kie") {
    const reply = await get(kie + "/recordInfo?taskId=" + id, headers)
    if (!reply || reply.code === 429 || reply.code === 500) return pending
    if (reply.code !== 200) return failed
    const job = object(reply.data)
    if (job.taskId !== id || (job.model && job.model !== "google/nano-banana")) return failed
    if (["waiting", "queuing", "generating"].includes(String(job.state))) return pending
    if (job.state !== "success") return failed
    const urls = object(JSON.parse(string(job.resultJson))).resultUrls
    ensure(Array.isArray(urls))
    return { state: "complete", output: string(urls[0]) }
  }
  const job = await get(replicate + "/" + id, headers)
  if (!job) return pending
  if (job.id !== id || ["failed", "canceled", "aborted"].includes(String(job.status))) return failed
  return job.status === "succeeded" ? { state: "complete", output: job.output } : pending
}

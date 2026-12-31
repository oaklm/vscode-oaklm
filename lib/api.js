// The calls to OakLM. Nothing here knows VS Code.

const origin = 'https://api.oaklm.com'

class ApiError extends Error {
  constructor(status, message) {
    super(message)
    this.status = status
  }
}

/** What to do, in one sentence. OakLM's own errors already say it, so they are passed on. */
async function problem(response) {
  const said = (await response.json().catch(() => null))?.error?.message
  if (response.status === 401) return new ApiError(401, 'OakLM does not know this API key. Create one at https://oaklm.com/#keys and enter it under "Chat: Manage Language Models".')
  return new ApiError(response.status, said ?? `OakLM answered with HTTP ${response.status}. Try again soon.`)
}

const headers = (key, agent) => ({ Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', 'User-Agent': agent })

async function listModels({ key, agent, signal, base = origin }) {
  const response = await fetch(`${base}/v1/models`, { headers: headers(key, agent), redirect: 'error', signal })
  if (!response.ok) throw await problem(response)
  return (await response.json()).data
}

/** The data of each server-sent event, however the network cuts the bytes. */
async function* events(body) {
  const decoder = new TextDecoder()
  let rest = ''
  for await (const bytes of body) {
    rest += decoder.decode(bytes, { stream: true })
    const lines = rest.split(/\r?\n/)
    rest = lines.pop()
    for (const line of lines) if (line.startsWith('data:')) yield line.slice(5).trim()
  }
  if (rest.startsWith('data:')) yield rest.slice(5).trim()
}

/** Streams one reply: `{ text }` as it comes, and each `{ call }` once it is complete. */
async function* chat({ key, agent, body, signal, base = origin }) {
  const response = await fetch(`${base}/v1/chat/completions`, {
    method: 'POST',
    headers: headers(key, agent),
    body: JSON.stringify({ ...body, stream: true }),
    redirect: 'error',
    signal,
  })
  if (!response.ok) throw await problem(response)
  const calls = new Map()
  let finished
  let complete = false
  for await (const data of events(response.body)) {
    if (data === '[DONE]') {
      complete = true
      break
    }
    const event = JSON.parse(data)
    if (event.error) throw new ApiError(502, event.error.message ?? 'The reply stopped before it was complete. Try again.')
    const choice = event.choices?.[0]
    if (!choice) continue
    if (choice.delta?.content) yield { text: choice.delta.content }
    for (const { index = 0, id, function: part } of choice.delta?.tool_calls ?? []) {
      const call = calls.get(index) ?? { id: '', name: '', input: '' }
      calls.set(index, { id: id ?? call.id, name: call.name + (part?.name ?? ''), input: call.input + (part?.arguments ?? '') })
    }
    finished = choice.finish_reason ?? finished
  }
  // Whatever the network cut off may look whole, so no call of it may run.
  if (!complete && !finished) throw new ApiError(502, 'The connection ended before the reply was complete. Try again.')
  // A call that the reply limit cut off would run with half of its input.
  if (finished === 'length' && calls.size) throw new ApiError(502, 'The reply reached its limit inside a tool call. Ask for smaller steps.')
  if (finished === 'length') yield { text: '\n\n*The reply reached its limit. Ask to go on.*' }
  for (const { id, name, input } of calls.values()) {
    let parsed
    try {
      parsed = input.trim() ? JSON.parse(input) : {}
    } catch {
      throw new ApiError(502, `The model wrote a broken call of ${name}. Try again.`)
    }
    yield { call: { id, name, input: parsed } }
  }
}

module.exports = { ApiError, chat, listModels }

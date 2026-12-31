// Stand-ins for VS Code and for OakLM, so no test needs the network or the editor.
const { createServer } = require('node:http')

class LanguageModelTextPart { constructor(value) { this.value = value } }
class LanguageModelToolCallPart { constructor(callId, name, input) { Object.assign(this, { callId, name, input }) } }
class LanguageModelToolResultPart { constructor(callId, content) { Object.assign(this, { callId, content }) } }
class LanguageModelDataPart { constructor(data, mimeType) { Object.assign(this, { data, mimeType }) } }
class LanguageModelError extends Error {
  static NoPermissions(message) { return Object.assign(new LanguageModelError(message), { code: 'NoPermissions' }) }
  static NotFound(message) { return Object.assign(new LanguageModelError(message), { code: 'NotFound' }) }
}
const vscode = {
  LanguageModelTextPart, LanguageModelToolCallPart, LanguageModelToolResultPart, LanguageModelDataPart, LanguageModelError,
  LanguageModelChatMessageRole: { User: 1, Assistant: 2 },
  LanguageModelChatToolMode: { Auto: 1, Required: 2 },
}

const models = [
  { id: 'deepseek-v4.1-flash-1214', name: 'DeepSeek V4.1 Flash 1214', context_length: 1_000_000, max_output_tokens: 16_384, architecture: { input_modalities: ['text', 'image'] }, pricing: { prompt: '0.000000018', completion: '0.00000009', input_cache_read: '0.0000000015' } },
  { id: 'glm-5.3', name: 'GLM 5.3', context_length: 1_000_000, max_output_tokens: 8_192, architecture: { input_modalities: ['text'] }, pricing: { prompt: '0.000000075', completion: '0.00000072', input_cache_read: '0.000000023' } },
  { id: 'no-sizes' },
  { id: 'gift', name: 'Gift', context_length: 200_000, max_output_tokens: 8_192, pricing: { prompt: '0', completion: '0' } },
]

/** `answer` gets each chat request and returns events to stream, or `{ status, message }`. */
async function api(answer = () => []) {
  const seen = []
  const server = createServer(async (request, response) => {
    let raw = ''
    for await (const part of request) raw += part
    const body = raw ? JSON.parse(raw) : undefined
    seen.push({ path: request.url, headers: request.headers, body })
    const refuse = (status, message) => (response.writeHead(status, { 'content-type': 'application/json' }), response.end(JSON.stringify({ error: { message } })))
    if (request.headers.authorization === 'Bearer wrong') return refuse(401, 'x')
    if (request.url === '/v1/models') return response.end(JSON.stringify({ data: models }))
    const reply = answer(body, response, request)
    if (!Array.isArray(reply)) return reply && refuse(reply.status, reply.message)
    response.writeHead(200, { 'content-type': 'text/event-stream' })
    const text = reply.map((event) => `data: ${typeof event === 'string' ? event : JSON.stringify(event)}\n\n`).join('')
    // Cut in the middle of a character and of a line.
    const bytes = Buffer.from(text)
    for (let at = 0; at < bytes.length; at += 7) response.write(bytes.subarray(at, at + 7))
    response.end()
  })
  await new Promise((done) => server.listen(0, '127.0.0.1', done))
  return { seen, base: `http://127.0.0.1:${server.address().port}`, close: () => (server.closeAllConnections(), new Promise((done) => server.close(done))) }
}

const token = () => {
  const listeners = new Set()
  return { isCancellationRequested: false, onCancellationRequested: (run) => (listeners.add(run), { dispose: () => listeners.delete(run) }), cancel() { this.isCancellationRequested = true; for (const run of listeners) run() }, listeners }
}

module.exports = { api, models, token, vscode }

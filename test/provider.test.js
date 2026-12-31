const assert = require('node:assert/strict')
const { existsSync } = require('node:fs')
const { join } = require('node:path')
const { inspect } = require('node:util')
const { describe, test } = require('node:test')
const { createProvider } = require('../lib/provider')
const { convert } = require('../lib/convert')
const { api, token, vscode } = require('./fake')

const { LanguageModelTextPart: Text, LanguageModelToolCallPart: Call, LanguageModelToolResultPart: Result, LanguageModelDataPart: Data } = vscode
const user = (...content) => ({ role: 1, content })
const assistant = (...content) => ({ role: 2, content })
const word = (content, finish_reason = null) => ({ choices: [{ delta: { content }, finish_reason }] })

async function setup(t, answer, settings) {
  const server = await api(answer)
  t.after(server.close)
  const provider = createProvider(vscode, { agent: 'oaklm-vscode/test', base: server.base, ...settings })
  const list = (apiKey = 'key', silent = true) => provider.provideLanguageModelChatInformation({ silent, configuration: apiKey && { apiKey } }, token())
  const ask = async (conversation, options = {}, stop = token()) => {
    const [model] = await list()
    const parts = []
    await provider.provideLanguageModelChatResponse(model, conversation, { toolMode: 1, ...options }, { report: (part) => parts.push(part) }, stop)
    return parts
  }
  return { ...server, provider, list, ask, chats: () => server.seen.filter(({ path }) => path !== '/v1/models') }
}

describe('the list of models', () => {
  test('has sizes, pictures and prices, and never shows the key', async (t) => {
    const { list, seen } = await setup(t)
    const listed = await list('secret-key')
    const [flash, glm] = listed
    assert.deepEqual(listed.map(({ id }) => id), ['deepseek-v4.1-flash-1214', 'glm-5.3', 'gift'])
    assert.deepEqual([listed[2].pricing, listed[2].capabilities.imageInput], [undefined, false])
    assert.deepEqual([flash.id, flash.maxInputTokens, flash.maxOutputTokens, flash.capabilities], ['deepseek-v4.1-flash-1214', 983_616, 16_384, { toolCalling: true, imageInput: true }])
    assert.equal(glm.capabilities.imageInput, false)
    assert.equal(flash.pricing, '$0.018 in, $0.09 out')
    assert.equal(flash.tooltip, 'OakLM. For one million tokens: $0.018 in, $0.09 out, cached input $0.0015.')
    assert.doesNotMatch(inspect([flash, glm], { showHidden: true, depth: 9 }), /secret-key/)
    assert.equal(seen[0].headers.authorization, 'Bearer secret-key')
    assert.equal(seen[0].headers['user-agent'], 'oaklm-vscode/test')
  })
  test('is empty without a key and asks nobody', async (t) => {
    const { provider, seen } = await setup(t)
    for (const configuration of [undefined, {}, { apiKey: ' ' }]) assert.deepEqual(await provider.provideLanguageModelChatInformation({ silent: false, configuration }, token()), [])
    assert.equal(seen.length, 0)
  })
  test('keeps the keys of two groups apart', async (t) => {
    const { list, provider, chats } = await setup(t, () => ['[DONE]'])
    const [[one], [two]] = [await list('first'), await list('second')]
    for (const model of [two, one]) await provider.provideLanguageModelChatResponse(model, [user(new Text('Hi'))], { toolMode: 1 }, { report() {} }, token())
    assert.deepEqual(chats().map(({ headers }) => headers.authorization), ['Bearer second', 'Bearer first'])
  })
  test('is asked for once in five minutes for each key', async (t) => {
    let now = 0
    const { list, seen } = await setup(t, undefined, { now: () => now })
    await list('a'); await list('a'); await list('b')
    assert.equal(seen.length, 2)
    now = 5 * 60_000
    await list('a')
    assert.equal(seen.length, 3)
  })
  test('says what is wrong with a key, but only when somebody is looking', async (t) => {
    const { list } = await setup(t)
    assert.deepEqual(await list('wrong'), [])
    await assert.rejects(list('wrong', false), /OakLM does not know this API key\. Create one at https:\/\/oaklm\.com\/#keys/)
  })
})

describe('a reply', () => {
  test('streams text, also when the network cuts a character', async (t) => {
    const { ask, chats } = await setup(t, () => [word('Grüße '), word('aus dem 🌳'), word('', 'stop'), { choices: [], usage: {} }, '[DONE]'])
    const parts = await ask([user(new Text('Hi'))], { modelOptions: { temperature: 0.1, unknown: 1 } })
    assert.deepEqual(parts.map(({ value }) => value), ['Grüße ', 'aus dem 🌳'])
    assert.deepEqual(chats()[0].body, { model: 'deepseek-v4.1-flash-1214', messages: [{ role: 'user', content: 'Hi' }], temperature: 0.1, stream: true })
  })
  test('hands over each tool call whole', async (t) => {
    const piece = (index, id, name, args) => ({ choices: [{ delta: { tool_calls: [{ index, ...(id && { id }), function: { ...(name && { name }), arguments: args } }] } }] })
    const { ask, chats } = await setup(t, () => [piece(0, 'c1', 'read', '{"pa'), piece(1, 'c2', 'list', ''), piece(0, null, null, 'th":"a.js"}'), { choices: [{ delta: {}, finish_reason: 'tool_calls' }] }, '[DONE]'])
    const tools = [{ name: 'read', description: 'Reads', inputSchema: { type: 'object' } }, { name: 'list', description: 'Lists' }]
    const parts = await ask([user(new Text('Go'))], { tools, toolMode: 2 })
    assert.deepEqual(parts, [new Call('c1', 'read', { path: 'a.js' }), new Call('c2', 'list', {})])
    const { tool_choice, tools: sent } = chats()[0].body
    assert.equal(tool_choice, 'required')
    assert.deepEqual(sent[1].function.parameters, { type: 'object', properties: {} })
  })
  test('never runs a call that was cut off or is broken', async (t) => {
    const call = (args, reason) => [{ choices: [{ delta: { tool_calls: [{ index: 0, id: 'c', function: { name: 'write', arguments: args } }] }, finish_reason: reason }] }, '[DONE]']
    const cut = await setup(t, () => call('{"text":"half', 'length'))
    await assert.rejects(cut.ask([user(new Text('Go'))]), /reached its limit inside a tool call/)
    const broken = await setup(t, () => call('{"text":', 'tool_calls'))
    await assert.rejects(broken.ask([user(new Text('Go'))]), /broken call of write/)
    const lost = await setup(t, () => call('{"text":"looks whole"}').slice(0, 1))
    await assert.rejects(lost.ask([user(new Text('Go'))]), /connection ended before the reply was complete/)
  })
  test('that reached its limit says so', async (t) => {
    const { ask } = await setup(t, () => [word('Half a'), word('', 'length'), '[DONE]'])
    assert.deepEqual((await ask([user(new Text('Go'))])).map(({ value }) => value), ['Half a', '\n\n*The reply reached its limit. Ask to go on.*'])
  })
  test('passes on what OakLM says when it cannot answer', async (t) => {
    const cases = [
      [{ status: 402, message: 'Your credit is used up. https://oaklm.com/#billing' }, { message: /credit is used up/ }],
      [{ status: 403, message: 'This model needs a plan.' }, { code: 'NoPermissions', message: 'This model needs a plan.' }],
      [{ status: 404, message: 'Unknown model.' }, { code: 'NotFound' }],
      [[word('Half'), { error: { message: 'The reply stopped.' } }], { message: 'The reply stopped.' }],
    ]
    for (const [answer, expected] of cases) {
      const { ask } = await setup(t, () => answer)
      await assert.rejects(ask([user(new Text('Hi'))]), expected)
    }
  })
  test('stops at once when somebody presses Stop', async (t) => {
    const stop = token()
    let closed
    const left = new Promise((done) => (closed = done))
    const { ask } = await setup(t, (_body, response, request) => {
      request.socket.on('close', closed)
      response.writeHead(200, { 'content-type': 'text/event-stream' })
      response.write(`data: ${JSON.stringify(word('One'))}\n\n`)
      setTimeout(() => stop.cancel(), 30)
      return null
    })
    assert.deepEqual((await ask([user(new Text('Count'))], {}, stop)).map(({ value }) => value), ['One'])
    await left
    assert.equal(stop.listeners.size, 0)
  })
  test('says so without a network', async () => {
    const provider = createProvider(vscode, { agent: 'x', base: 'http://127.0.0.1:1' })
    await assert.rejects(provider.provideLanguageModelChatResponse({ id: 'm', key: 'k' }, [], {}, {}, token()), /No connection to OakLM/)
  })
})

describe('messages', () => {
  const { messages, tokens } = convert(vscode)
  const png = new Data(new Uint8Array([1, 2, 3]), 'image/png')
  test('keep their order, with calls, results and pictures', () => {
    const list = messages([
      { role: 3, content: [new Text('Be brief')] },
      user(new Text('Look'), png),
      assistant(new Text('Reading'), new Call('c1', 'read', { path: 'a' })),
      user(new Result('c1', [new Text('one'), new Text(' two'), png]), new Result('c2', []), new Text('Go on')),
      assistant(new Call('c3', 'list')),
    ])
    const picture = { type: 'image_url', image_url: { url: 'data:image/png;base64,AQID' } }
    assert.deepEqual(list, [
      { role: 'system', content: 'Be brief' },
      { role: 'user', content: [{ type: 'text', text: 'Look' }, picture] },
      { role: 'assistant', content: 'Reading', tool_calls: [{ id: 'c1', type: 'function', function: { name: 'read', arguments: '{"path":"a"}' } }] },
      { role: 'tool', tool_call_id: 'c1', content: [{ type: 'text', text: 'one' }, { type: 'text', text: ' two' }, picture] },
      { role: 'tool', tool_call_id: 'c2', content: '(no output)' },
      { role: 'user', content: 'Go on' },
      { role: 'assistant', content: null, tool_calls: [{ id: 'c3', type: 'function', function: { name: 'list', arguments: '{}' } }] },
    ])
  })
  test('ignore parts that a newer VS Code adds, and empty messages', () => {
    assert.deepEqual(messages([user(new Data(new Uint8Array(), 'cache_control'), new Text('Hi')), assistant(), user()]), [{ role: 'user', content: 'Hi' }])
  })
  test('are counted, pictures and results too', () => {
    assert.equal(tokens('x'.repeat(360)), 100)
    assert.ok(tokens(user(png)) > 1500)
    assert.ok(tokens(user(new Result('c', [new Text('x'.repeat(3600))]))) >= 1000)
  })
})

test('the manifest names files that exist and one vendor', () => {
  const manifest = require('../package.json')
  const [{ vendor, icon, configuration }] = manifest.contributes.languageModelChatProviders
  for (const file of [manifest.main, manifest.icon, icon.light, icon.dark, 'README.md', 'LICENSE', 'CHANGELOG.md']) assert.ok(existsSync(join(__dirname, '..', file)), file)
  assert.equal(vendor, 'oaklm')
  assert.equal(configuration.properties.apiKey.secret, true)
  assert.ok(manifest.keywords.length <= 30)
  assert.equal(manifest.dependencies, undefined)
})

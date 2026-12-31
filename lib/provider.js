const { ApiError, chat, listModels } = require('./api')
const { convert } = require('./convert')

const fresh = 5 * 60_000
// A price for one million tokens, without zeros that say nothing.
const price = (perToken) => `$${Number((Number(perToken) * 1e6).toFixed(4))}`

/** One model of OakLM's list, as VS Code wants it. */
function describe({ id, name, context_length: context, max_output_tokens: reply, architecture, pricing }) {
  // A model that comes with a plan has no price per token, and "$0" would promise too much.
  const costs = Number(pricing?.prompt) > 0 && `${price(pricing.prompt)} in, ${price(pricing.completion)} out`
  return {
    id,
    name: name ?? id,
    family: id,
    version: '1',
    maxInputTokens: context - reply,
    maxOutputTokens: reply,
    capabilities: { toolCalling: true, imageInput: architecture?.input_modalities?.includes('image') ?? false },
    tooltip: costs ? `OakLM. For one million tokens: ${costs}${pricing.input_cache_read ? `, cached input ${price(pricing.input_cache_read)}` : ''}.` : 'OakLM',
    // Newer versions show this in the column "Pricing". Older ones ignore it.
    pricing: costs || undefined,
    isUserSelectable: true,
  }
}

function createProvider(vscode, { agent, base, now = Date.now }) {
  const { messages, tools, tokens } = convert(vscode)
  const lists = new Map()
  // Two groups can have two keys. VS Code hands the same object back, so nobody else needs to see which key belongs to it.
  const keys = new WeakMap()
  const withKey = (models, key) =>
    models.map((model) => {
      const entry = { ...model }
      keys.set(entry, key)
      return entry
    })

  const known = async (key, signal) => {
    const last = lists.get(key)
    if (last && now() - last.at < fresh) return last.models
    // Without its sizes VS Code could not tell when a chat gets too long.
    const models = (await listModels({ key, agent, base, signal })).filter((model) => model.context_length > model.max_output_tokens).map(describe)
    lists.set(key, { at: now(), models })
    return models
  }
  const abortWith = (token) => {
    const stop = new AbortController()
    if (token?.isCancellationRequested) stop.abort()
    const listening = token?.onCancellationRequested(() => stop.abort())
    return { signal: stop.signal, done: () => listening?.dispose() }
  }

  return {
    async provideLanguageModelChatInformation(options, token) {
      const key = options.configuration?.apiKey?.trim()
      if (!key) return []
      const { signal, done } = abortWith(token)
      try {
        return withKey(await known(key, signal), key)
      } catch (error) {
        // An old list is better than none, and in the background VS Code asks again by itself.
        if (lists.has(key)) return withKey(lists.get(key).models, key)
        if (options.silent || signal.aborted) return []
        throw error
      } finally {
        done()
      }
    },

    async provideLanguageModelChatResponse(model, conversation, options, progress, token) {
      const { signal, done } = abortWith(token)
      const { temperature, top_p } = options.modelOptions ?? {}
      const body = { model: model.id, messages: messages(conversation), ...tools(options.tools, options.toolMode), temperature, top_p }
      try {
        for await (const { text, call } of chat({ key: keys.get(model), agent, base, body, signal }))
          progress.report(text ? new vscode.LanguageModelTextPart(text) : new vscode.LanguageModelToolCallPart(call.id, call.name, call.input))
      } catch (error) {
        if (signal.aborted) return
        if (!(error instanceof ApiError)) throw new Error('No connection to OakLM. Check your network and try again.')
        if (error.status === 401 || error.status === 403) throw vscode.LanguageModelError.NoPermissions(error.message)
        if (error.status === 404) throw vscode.LanguageModelError.NotFound(error.message)
        throw error
      } finally {
        done()
      }
    },

    async provideTokenCount(_model, value) {
      return tokens(value)
    },
  }
}

module.exports = { createProvider, describe }

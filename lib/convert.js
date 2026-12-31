// Between VS Code's messages and those of the API.

const base64 = (data) => Buffer.from(data).toString('base64')

const convert = (vscode) => {
  const isText = (part) => part instanceof vscode.LanguageModelTextPart
  const isCall = (part) => part instanceof vscode.LanguageModelToolCallPart
  const isResult = (part) => part instanceof vscode.LanguageModelToolResultPart
  const isImage = (part) => part instanceof vscode.LanguageModelDataPart && part.mimeType.startsWith('image/')
  const isWritten = (part) => part instanceof vscode.LanguageModelDataPart && /^(text\/|application\/json)/.test(part.mimeType)

  /** Text and pictures as parts of a message. Plain text stays a string. */
  const contentOf = (parts) => {
    const list = parts.flatMap((part) => {
      if (isText(part)) return part.value ? [{ type: 'text', text: part.value }] : []
      if (isImage(part)) return [{ type: 'image_url', image_url: { url: `data:${part.mimeType};base64,${base64(part.data)}` } }]
      if (isWritten(part)) return [{ type: 'text', text: Buffer.from(part.data).toString('utf8') }]
      // Newer versions can send parts that this one does not know, such as cache marks. Those with text keep it.
      return typeof part?.value === 'string' && part.value ? [{ type: 'text', text: part.value }] : []
    })
    return list.every(({ type }) => type === 'text') ? list.map(({ text }) => text).join('') : list
  }

  /** @returns the messages for the API, in the same order. */
  const messages = (all) =>
    all.flatMap(({ role, content }) => {
      const results = content.filter(isResult).map(({ callId, content: parts }) => ({ role: 'tool', tool_call_id: callId, content: contentOf(parts) || '(no output)' }))
      const calls = content.filter(isCall).map(({ callId, name, input }) => ({ id: callId, type: 'function', function: { name, arguments: JSON.stringify(input ?? {}) } }))
      const rest = contentOf(content.filter((part) => !isResult(part) && !isCall(part)))
      if (role === vscode.LanguageModelChatMessageRole.Assistant)
        return rest.length || calls.length ? [{ role: 'assistant', content: rest || null, ...(calls.length && { tool_calls: calls }) }] : []
      // System messages have a role of their own that is not public yet. Results come before what the user adds.
      const name = role === vscode.LanguageModelChatMessageRole.User ? 'user' : 'system'
      return [...results, ...(rest.length ? [{ role: name, content: rest }] : [])]
    })

  const tools = (list, mode) =>
    list?.length
      ? {
          tools: list.map(({ name, description, inputSchema }) => ({ type: 'function', function: { name, description, parameters: inputSchema ?? { type: 'object', properties: {} } } })),
          tool_choice: mode === vscode.LanguageModelChatToolMode.Required ? 'required' : 'auto',
        }
      : {}

  /** Our models have about four bytes per token in English and code. A picture counts as 1,500. */
  const tokens = (value) => {
    if (typeof value === 'string') return Math.ceil(Buffer.byteLength(value) / 3.6)
    return value.content.reduce((sum, part) => {
      if (isImage(part)) return sum + 1500
      if (isResult(part)) return sum + tokens({ content: part.content })
      if (isCall(part)) return sum + tokens(part.name + JSON.stringify(part.input ?? {}))
      return sum + tokens(typeof part?.value === 'string' ? part.value : isWritten(part) ? Buffer.from(part.data).toString('utf8') : '')
    }, 4)
  }

  return { messages, tools, tokens }
}

module.exports = { convert }

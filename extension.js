const vscode = require('vscode')
const { createProvider } = require('./lib/provider')

const site = 'https://oaklm.com'
const open = (address) => vscode.env.openExternal(vscode.Uri.parse(address))

function activate(context) {
  const { version } = context.extension.packageJSON
  context.subscriptions.push(
    vscode.lm.registerLanguageModelChatProvider('oaklm', createProvider(vscode, { agent: `oaklm-vscode/${version}` })),
    // VS Code's own window asks for the key and keeps it in its secret storage.
    vscode.commands.registerCommand('oaklm.addModels', () => vscode.commands.executeCommand('workbench.action.chat.manage')),
    vscode.commands.registerCommand('oaklm.getKey', () => open(`${site}/?ref=vscode#keys`)),
    vscode.commands.registerCommand('oaklm.openRequests', () => open(`${site}/#requests`)),
  )
}

module.exports = { activate, deactivate() {} }

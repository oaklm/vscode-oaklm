# DeepSeek, GLM and Kimi for Copilot Chat

Use low-cost models in the chat and the agent of VS Code, with one API key from [OakLM](https://oaklm.com/?ref=vscode).

**It needs an OakLM key.** A key from DeepSeek, Z.ai or Moonshot AI does not work here.

![The agent of VS Code fixes a bug in a small shop with DeepSeek V4.1 Flash 1214](https://raw.githubusercontent.com/oaklm/vscode-oaklm/main/media/chat.png)

- **No Copilot plan and no GitHub account.** VS Code's own chat and agent do the work. Only the model behind them comes from OakLM.
- **Always the current models.** DeepSeek, GLM, Kimi, Gemini, Qwen, MiniMax, Grok and Mistral, each with its real size and price.
- **Tools and pictures work.** The agent reads and changes files and runs commands once you allow it. Most of the models also read screenshots.
- **Small and open.** About 250 lines without dependencies or telemetry.

In our test on January 1, 2027, the agent found and fixed a bug in a small file with DeepSeek V4.1 Flash 1214 for $0.0005. Larger work costs more.

## Set up

Install it from the [VS Code Marketplace](https://marketplace.visualstudio.com/items?itemName=oaklm.oaklm), or run `code --install-extension oaklm.oaklm`. Then:

1. [Get an API key](https://oaklm.com/?ref=vscode#keys). OakLM is a paid service: credit starts at $5 and does not expire, or take a 30-day plan.
2. Press `Ctrl+Shift+P`, on a Mac `Cmd+Shift+P`, and run **OakLM: Add models**.
3. Press **Add Models**, choose **OakLM**, keep the group name and paste your key.
4. Open the chat, click the button beside **Agent** and choose a model. DeepSeek V4.1 Flash 1214 costs the least.

VS Code keeps your key in its secret storage.

### Titles and other small tasks

Without a GitHub account VS Code has no model for small tasks such as the title of a chat. Add this line to your settings, and the model of your chat does them too:

```json
"chat.byokUtilityModelDefault": "mainAgent"
```

## Good to know

- **Completions while you type** come from GitHub Copilot only. This extension is for the chat and the agent.
- **VS Code can start with another model** than the cheapest one, so look at the name under your question. All prices are on [oaklm.com/models](https://oaklm.com/models?ref=vscode).
- **What a request cost** stands in the console: run **OakLM: See what each request cost**. A request that fails before an answer begins is free.
- **In a company** an administrator can turn off models with an own key.
- **In the browser version** of VS Code the button **Add Models** stayed off in our test.

## Your data

The extension sends your messages, the files and pictures that the chat adds, and the list of tools to `https://api.oaklm.com`, and nothing anywhere else. OakLM stores no prompts and no answers. The provider of a model may keep them under its own rules, and the [page of each model](https://oaklm.com/models?ref=vscode) says who else could read them. See our [privacy policy](https://oaklm.com/privacy).

## Help

Write to support@oaklm.com. MIT licence.

OakLM makes this extension and runs the service behind it. We are not affiliated with Microsoft, GitHub or the makers of the models.

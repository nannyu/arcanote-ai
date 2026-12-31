# Arcanote AI · 秘页

Chat about a selection or a few notes. Turn a Markdown page into an editable conversation with its own model, role and instructions. Works in the native Obsidian editor with English and Simplified Chinese controls.

[Download the latest release](https://github.com/nannyu/arcanote-ai/releases/latest) · [中文说明](README.zh-CN.md) · [Free for noncommercial use](LICENSE) · [Request commercial permission](https://github.com/nannyu/arcanote-ai/issues/new?title=Commercial%20license%20request)

![Smart note in the native editor](docs/note.png)

## Get started

Under **Settings → Arcanote AI → Interface language**, choose **Follow system** (default), **简体中文** or **English**. Chinese system locales use Simplified Chinese. Other locales use English. Changes take effect immediately and are saved on this device for the current vault. Switching languages keeps your notes and chat history intact.

1. Use Obsidian 1.11.4 or later. For a manual install, download the three files from the same GitHub release into your vault's `.obsidian/plugins/arcanote-ai/` folder. Check that `arcanote-ai/main.js`, `arcanote-ai/manifest.json` and `arcanote-ai/styles.css` sit one directory below it. Restart Obsidian and enable Arcanote AI under Community plugins.
2. On desktop you can add a local agent as described below. For an API connection, open **Settings → Arcanote AI → Add model**. Pick a provider, check the base URL and type an exact model ID from your provider or local model list. Enter your API key if required. Save. The first model becomes the default.
3. Open **Arcanote AI → Open AI assistant** from the command palette or tap the floating star. Select a passage before opening to attach it. Type `@` at the start of a word to pick a note by path, or tap **Current note**. Remove unwanted chips before sending.
4. Choose **Insert at cursor** on a reply to add it after the original selection or at the cursor. This leaves the selection intact. If the note changes, reopen the assistant or copy the answer.

### Upgrading from Scroll AI

Disable Scroll AI before enabling Arcanote AI. Install the new folder as `.obsidian/plugins/arcanote-ai/` and keep the old folder as a backup. On the same device and vault, the plugin reuses existing profiles, key references, page settings, conversations and language preferences. It reads both generations of Markdown markers. Opening a note does not rewrite it. Reassign any custom hotkeys under the new plugin name.

## Permissions

The note picker lists Markdown files in the current vault. Copy writes the selected reply to the system clipboard. It never reads clipboard contents. Desktop CLI profiles use filesystem access and launch a local process with your operating system permissions. API profiles require neither capability.

## Desktop CLI agents

1. Install a trusted CLI and sign in from your terminal. Under **Settings → Arcanote AI → Desktop CLI agents**, choose Codex, Claude Code, Claude Code · ACP, Antigravity, OpenCode, Kimi Code, Qwen Code, Devin or Reasonix. If discovery fails, enter an absolute executable path. The generic ACP option accepts a stdio server that needs no arguments.
2. Choose **Test connection**, select a model or keep `default`, then choose **Add agent**. Codex uses app-server. ACP reports models when it creates a session. Native Claude Code checks the version and verifies login on first use. Arcanote AI does not install CLIs or ask for their credentials.
3. Select the profile in chat, smart notes or selection editing. All start in a temporary directory. Only chat offers **Use vault as working directory**. Codex and ACP tools can then edit files directly. Native Claude Code uses plan mode in the vault. Supported approval requests offer a one-time choice in vault mode and are declined in temporary mode. Tools may act without requesting approval. Stopping does not undo completed actions.
4. Codex and ACP can reuse a chat session for up to five idle minutes. Switching tabs or working directories ends the process. A new session receives the local conversation text. **Context** shows plugin inputs. The CLI may retain previous references, load instructions, access files and send data to its provider independently.

On desktop, the plugin checks standard executable locations outside the vault to locate the selected CLI. It uses a temporary folder outside the vault for isolated working files and removes it when the session ends. CLIs inherit your environment and OS permissions. A temporary working directory does not restrict file access. CLI requests time out after ten minutes. Provider billing and retention rules apply. On mobile, use an API profile.

## Editing and conversations

- Select text in editing mode and run **Edit selection with AI**. Enter the instruction and choose **Preview**. Red shows removed text and green shows added text. Only **Apply** replaces the original range. Changes to the note invalidate the preview. The edit request uses only the instruction, selected text and editing rules.
- **Context** lists the model, instructions, conversation, references and question before sending. Expand each item to inspect its contents.
- **Fork here** starts an independent tab ending at that reply. Use **History** to search titles and reopen closed tabs. Reattach any references before sending.
- **Usage** totals reported input and output tokens for the selected profile on this device, including smart notes and edits. Set USD prices per million tokens, a monthly budget and a token limit to see estimated cost and remaining allowance. This does not query your provider's balance or block requests. Missing usage is listed separately.

![Assistant with a reply](docs/assistant.png)

Screenshots show a temporary desktop vault with synthetic text and a simulated provider.

## Smart notes

Choose **New smart note** or **Convert to smart note** from the command palette. Use the scroll icon to choose the model, role, instructions and number of recent lines. Write at the end and press **Send** or **Cmd/Ctrl + Enter**. Edit previous turns in place. Undo the inserted reply with the editor's undo command. Switching pages, stopping or editing during generation prevents a stale reply from being inserted.

The page stays Markdown. **Source** shows conversation separators and fenced code. Preview supports HTML, SVG and Markdown fences in sandboxed frames. **Convert to plain note** keeps your file, links and any existing settings reference for later reuse. Preserve the trailing HTML comment and paired role markers when using other editors.

Auto keeps up to 80 recent lines within a 36,000-character budget. Manual mode accepts 1–10,000 lines within the same budget. Older text is summarized in chunks of up to 32,000 characters. Editing the summarized prefix invalidates that cache. Summary requests can add cost. A page over two million UTF-16 code units must be split. A provider may have smaller limits.

## Connections, costs and privacy

Arcanote AI is free. It requires no Arcanote AI account, relay or sync server. Cloud providers generally require their own account and API key and may charge per request. Check the selected provider's retention and billing policies. The plugin has no analytics, self-updater or background vault upload.

| Preset | Base URL |
| --- | --- |
| [OpenAI](https://developers.openai.com/api/reference/resources/chat/subresources/completions/methods/create) | https://api.openai.com/v1 |
| [DeepSeek](https://api-docs.deepseek.com/api/create-chat-completion/) | https://api.deepseek.com |
| [Kimi](https://platform.moonshot.ai/docs/guide/start-using-kimi-api) | https://api.moonshot.ai/v1 or https://api.moonshot.cn/v1 |
| [Ollama](https://docs.ollama.com/api/openai-chat-completions) | http://127.0.0.1:11434/v1 |
| OpenAI-compatible | Your HTTPS base URL |

API profiles use non-streaming Chat Completions with text messages. The plugin appends `/chat/completions`. HTTP is limited to loopback. On a phone, loopback means the phone itself. Use an HTTPS endpoint for a server on another device.

- **Assistant** sends the question, previous questions and answers in this session, and up to six currently attached text selections or note snapshots including reference names or paths. References are cleared after each successful send. Previous answers can still contain their text. Chats and drafts persist in device-local vault storage. Changing models or starting a new chat creates a separate tab. Closing a tab keeps its history. Attached snapshots are not stored with the draft.
- **Smart notes** send the page text, role and instructions to the selected provider, including older text for summarization. Creating, converting and opening notes do not trigger model calls. Links do not automatically attach linked files.
- **Storage** uses Obsidian secret storage for API keys and device-local vault storage for profiles and page settings. A page stores a random settings reference. On another device, configure a model and reselect page settings. Changing settings creates a new reference so undo and copies can preserve their prior settings. Old settings remain locally. Removing a model clears its key and requires affected notes to select a new model.
- **Stop** discards pending results. Obsidian's request API may finish an already dispatched request, which can still incur charges. API requests time out locally after 120 seconds each.

## Build and verify

Use Node.js 24 and npm. No parent project or private dependencies are required.

```sh
npm ci
npm run lint
npm test
npm run build
```

The three release files are in `dist/arcanote-ai/`. For the optional integration tests use a local Obsidian desktop executable and Playwright WebKit.

```sh
npm run test:desktop
npx playwright-core install webkit
npm run test:mobile
```

With Codex installed, run `node --import tsx tests/codex.mjs` for two real app-server turns using a temporary home and a loopback model.

The desktop test launches a new temporary profile, a synthetic vault and a loopback API. It defaults to the macOS installation. Set `OBSIDIAN_BIN` for another executable and `OBSIDIAN_ASAR` for a downloaded desktop app archive if the bundled version is older. Mobile tests use WebKit, real CodeMirror and a simulated Obsidian host. Set `WEBKIT_BIN` to override WebKit's executable.

## License and attribution

The source is available under the [Arcanote AI Noncommercial License 1.0](LICENSE). Noncommercial use, modification and redistribution are free under its terms. Internal use by a for-profit business, paid client work, and commercial products or services require prior written permission. [Request a commercial license](https://github.com/nannyu/arcanote-ai/issues/new?title=Commercial%20license%20request) without posting confidential details. Releases 0.3.2 and 0.3.3 retain their MIT terms.

The editor, page conversation and preview modules adapt code from [WebObsidian by xnohat](https://github.com/xnohat/webobsidian), under the [original MIT terms](THIRD_PARTY_NOTICES). The build appends notices for bundled dependencies, including DOMPurify (Apache-2.0) and markdown-it (MIT), to the JavaScript file.

# Antigravity Orchestrator for Paseo

Choose the planner and executor independently in Paseo's **built-in Antigravity provider**. Each role can use a different thinking level. The normal ACP path stays available in the same chat.

[中文说明](OVERVIEW.zh-CN.md) · [How it works](#how-it-works) · [Development](#development)

## Requirements

- Paseo daemon and client 0.21.5 or newer.
- Node.js 20+ available to the daemon. On desktop, make sure Node is on the daemon's PATH.
- A signed-in official `agy` CLI with Orchestrator, `models`, `--settings`, `--conversation` and stream JSON support. Tested with 1.6.0 on Linux. macOS and Windows are unverified.
- The built-in Antigravity launch command, normally `agy acp`. An account manager such as ZeroSub is optional.

## Set up a pair

After installing the plugin in Paseo, open or reload an interactive Antigravity agent.

1. Pick an **Orchestrator** model in the normal picker.
2. In the session controls, set **CLI planner** and **CLI executor**. Pick different combinations if you want a handoff. Selecting the same model at the same level can produce a single-model run.
3. Set **Orchestrator** to **Custom CLI pair**. Check your permission mode before sending a text prompt.
4. Choose **Built-in ACP** to return to native approvals, slash commands, attachments or Paseo-specific tools.

The plugin starts with built-in ACP. In **Settings → Plugins → Antigravity Orchestrator**, you can save a default for the host or a workspace. Run `agy models` under the intended account and enter the IDs in the first column. For example, a planner might be `gemini-4-carbon-high` and an executor `gemini-4-neon-xhigh`. These IDs are examples. Available choices depend on the current account.

Session settings take precedence over workspace settings, which take precedence over the host default. A workspace can explicitly stay on built-in ACP. Reload the agent after changing defaults. If a default pair is unavailable, the plugin leaves the agent on ACP. If an explicitly saved option is stale, reset that option before retrying.

## How it works

Paseo's [launch wrap](https://paseo.sh/docs/plugins/hooks#launch-wraps) starts a small Node process. The wrapper normally relays the official ACP connection. It adds three select controls using the local account's model catalog. A custom text turn closes the idle ACP writer and starts the unmodified [headless CLI](https://antigravity.google/docs/cli/headless/) with a session-only pair of display names and the conversation ID returned by ACP. Prompts go over stdin. Switching back reloads the saved conversation. No account tokens are copied, and the plugin does not edit CLI settings or the Paseo installation.

The plugin runs on the daemon. The launch hook also covers other commands Paseo starts for the wrapped session. Unrelated commands are passed through with inherited stdio. Other providers, background agents, history-only launches and existing wraps are left alone. Unsupported custom binaries and special ACP flags pass through unchanged.

## Limits and permissions

- The CLI decides which models run. The controls describe the requested pair. They do not attest to Google's actual routing. The current role filter covers known Gemini planner and executor families plus Opus and Sonnet where offered.
- The wrapper passes the active native mode to the CLI. Paseo's own Full Access approval handling does not run inside the headless CLI. The plugin never sets the CLI flag that bypasses all approvals. Use **Auto** for supported workspace edits. Choose built-in ACP for interactive approvals. A CLI tool can be denied even if the response completes.
- Custom turns support text and tool status followed by the final answer. Use built-in ACP for images, slash commands, steering, client tools and sessions that rely on ACP-specific instructions or injected MCP servers. Avoid opening the same conversation for concurrent writes in another client.
- Cancellation stops the active CLI process. An interrupted edit may already be on disk. Failed prompts are never resubmitted automatically.
- The plugin stores model defaults and workspace identifiers through Paseo settings. It inherits the provider's environment and existing account login. Data sent to the model is handled by the official CLI. There is no separate analytics service.
- To disable the integration, select **Built-in ACP** or disable the plugin and reload the agent. Existing conversations remain in the official CLI.

## Development

Paseo compiles the client and server entries. There is no production install script, bundled binary or runtime dependency download. For local checks, use Node 22 and npm.

```sh
npm ci --ignore-scripts --legacy-peer-deps
npm run typecheck
npm test
```

The deterministic protocol tests use a local test double and require no credentials. The executable fixture requires a POSIX host. For a real smoke test, use a disposable workspace and an authorized test account. Ask for a small file edit and a checksum, then reload the agent and ask it to repeat a random phrase from the first prompt without tools. Verify the response, tool timeline, history and role handoff separately. Never publish login files or raw conversation logs.

Licensed under [Apache-2.0](LICENSE). Independent community plugin.

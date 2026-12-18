# Antigravity Orchestrator

Choose separate planning and execution models, including their thinking levels, in Paseo's built-in Antigravity sessions. For example, let Gemini Carbon High plan and review a change while Gemini Neon XHigh implements it.

## How to use it

Open or reload an interactive Antigravity chat. Pick an Orchestrator model, choose **CLI planner** and **CLI executor**, then change **Orchestrator** from **Built-in ACP** to **Custom CLI pair**. The options come from the current account's model list. Switch back to **Built-in ACP** for interactive approvals, attachments and slash commands.

The plugin settings screen lets you save a host default or a workspace override. Enter model IDs from `agy models`. Explicit session choices take precedence. A default pair unavailable on the current account leaves the session on built-in ACP.

## Requirements

Use Paseo 0.21.5 or later, Node.js 20 or later on the daemon PATH, and a signed-in Google Antigravity CLI with Orchestrator access. Linux with agy 1.6.0 is tested. Other operating systems are unverified. A session that already has a launch wrapper keeps it. No account manager is required.

## Access and limits

The plugin wraps interactive Antigravity launches on the host. It uses the existing login and working directory. In custom mode it passes text prompts to the local CLI over standard input, resumes the same conversation by ID and relays tool status and the final reply to Paseo. Google processes requests according to your account and CLI settings. Model defaults and workspace IDs are stored in Paseo plugin settings. The plugin has no independent telemetry or API client.

The native CLI runs with your account's tool permissions. Headless turns cannot show interactive approval prompts. A tool requiring approval can be denied even when the turn completes. Paseo Full Access maps to the underlying default mode for custom turns. For workspace edits, select Auto where available. Use built-in ACP for Paseo-provided tools, interactive permissions and steering. Only one custom turn can run per session. Model availability and actual routing depend on Google.

# Multica Bridge

[简体中文](README.zh-CN.md)

**Work in Codex. Share progress in Multica.**

A small, unofficial local bridge built on [Multica](https://github.com/multica-ai/multica).
Codex is the conversation and execution entry; Multica keeps the team's shared
tasks and progress. The agent follows a lightweight workflow, using MCP tools
and the authenticated API for operations the tools do not cover.

```mermaid
flowchart LR
    You[You] <--> Codex[Codex: discuss and execute]
    Codex -->|Task operations: MCP or API| Multica[Multica: team tasks and progress]
    Codex -->|Selected output| Bridge[Local bridge]
    Bridge -->|Filter and mirror| Multica
```

The bridge adds reliable synchronization, not another model. Connect when ready,
pause before private discussion, and resume into the same task and Chat without
uploading the paused interval. Each chat has one parent task; child tasks define
scope while execution records stay in the parent Chat.

## Get started

You need **Node.js 24+**, local Codex records, and a working Multica login.
Download or clone this repository, then ask your agent:

> Read docs/setup.md and help me install and configure this bridge locally.
> Check prerequisites, reuse my existing Multica login, and never print credentials.
> Register MCP and verify the connection. Do not synchronize this installation chat.

For installation commands, MCP configuration and a manual fallback, follow the
[setup guide](docs/setup.md). No server deployment or build step is needed for
the bridge; Multica runs separately.

## Use it in your existing chat

- **“Create a Multica task for this work and start syncing.”** The agent recommends
  a Multica project, all affected product labels, and a task-nature label for you to confirm, creates the task, and connects this chat.
- **“Pause Multica sync.”** Send this separately; wait for confirmed pause before
  continuing with private discussion.
- **“Resume Multica sync.”** Reuses the original task and Chat; paused content stays local.

Task descriptions include concise Summary and Notes sections (use `暂无` when there are no notes). New tasks default to low priority and a human
owner. The agent can move work to in progress or review; you decide completion.
Connected Codex chat titles receive an `M-` prefix.

Only explicitly connected chats sync. User inputs appear as `用户消息`; visible
replies may still quote them. Uploaded content is available to your configured
server. Redaction is best effort. Start with a disposable task; see
[security](SECURITY.md) and [compatibility](docs/compatibility.md).

A platform project is a Multica Project; product labels identify affected systems
and allow multiple selections; a code repository is a Git repository. These are distinct.

## More

- [How it works](docs/architecture.md) · [Agent instructions](AGENTS.md) · [中文说明](AGENTS.zh-CN.md)
- [Testing](docs/testing.md) · [Contributing](CONTRIBUTING.md)
- [MIT](LICENSE): commercial use allowed, with notices retained.
  Multica and Codex keep their own terms. This project is not affiliated with
  OpenAI or Index Labs. [Attribution](NOTICE) · [Sources](docs/provenance.md) · [License review](docs/compliance.md)

Experimental source release; npm publication is intentionally disabled.

## Draft tasks

For requests that still need research, use `preview_draft_task` with a stable task `key`, short `title`, `summary`, and required nonempty `notes` (explicitly use `暂无` when empty in meaning). Resolve an explicitly named assignee from the user’s context with `get_task_options`; otherwise omit `assignee_id` to use the logged-in user. Show the full preview, then pass its `key` and `preview_id` with `confirmed: true` to `create_draft_task` only after user confirmation. Edits require a new preview. Creation does not bind a chat, start sync, or dispatch an agent. Retries use the same key.

`draftTask` in the config example controls the default status key, priority and label names: Backlog, medium, no labels. Set `draftTask.labelNames` to the existing labels used by your team. No platform project is inferred. Explicit input overrides defaults; `label_ids: []` clears labels. IDs are resolved from current workspace options, never hard-coded. Missing labels return `needs_labels` with all missing names: tell the user and suggest creating them, wait for agreement, then re-preview after creation. Ambiguous or incomplete options stop preview. The creator remains the authenticated platform identity. Ordinary `prepare_task` behavior is unchanged.

## Antigravity

Task tools and explicit execution mirroring also support Antigravity through stdio MCP and official command hooks. Use a separate configuration/state directory and follow the [Antigravity setup guide](docs/antigravity.md). Codex remains the default source client.

Mirror profiles configure only platform display name, description, and mirror instructions. They do not load skills or change the client model. Status reports observed model/effort only. Final-reply comments remain an optional parent-task choice, reused without per-turn prompts.

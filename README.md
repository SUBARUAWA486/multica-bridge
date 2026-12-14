# Multica Bridge

[简体中文](README.zh-CN.md)

**Work with your agent. Share progress in Multica.**

A small, unofficial local bridge built on [Multica](https://github.com/multica-ai/multica).
Use **Codex or Antigravity** for conversation and execution; keep team tasks and
progress in Multica. The agent follows a lightweight workflow through MCP tools
and the authenticated API. The bridge mirrors selected output without running
another model.

```mermaid
flowchart LR
    You[You] <--> Client[Codex or Antigravity]
    Client -->|Task operations: MCP or API| Multica[Multica: team tasks and progress]
    Client -->|Selected output| Bridge[Local bridge]
    Bridge -->|Filter and mirror| Multica
```

## Get started

You need **Node.js 24+**, npm, an authenticated Multica deployment, and supported
local records from your client. Download or clone this repository, then ask:

> Read INSTALL.md and install Multica Bridge for my current client.
> Reuse my existing Multica login, ask for missing target information, configure
> MCP and verify the connection. Do not synchronize this installation chat.

| Client | Setup | Capture |
| --- | --- | --- |
| Codex — default | [Setup guide](docs/setup.md) | Explicitly selected local records |
| Antigravity | [Adapter guide](docs/antigravity.md) | Official command hooks and selected transcript |

The default remains **Codex**. Antigravity requires `sourceClient: "antigravity"`,
its hooks, and a separate private configuration/state directory. Its real-client
transcript compatibility still needs validation; synthetic integration tests pass.
Multica runs separately; the bridge needs no build step or exposed HTTP port.

After an upgrade and MCP reconnection, a running Bridge daemon with a different version is gracefully restarted to match; configuration and synchronization state are preserved.

## Everyday use

- **“Create a Multica task for this work and start syncing.”** Confirm the proposed
  platform project, affected product labels, and task-nature label together.
- **“Pause Multica sync.”** Send separately; wait for confirmed pause before private discussion.
- **“Resume Multica sync.”** Keep the same task and Chat, without uploading the paused interval.
- **“Preview this request as a draft.”** Review the saved preview, then confirm creation.
  Draft creation does not connect a chat or start synchronization.

One chat binds one explicitly selected task. Work on children within an existing
parent chat stays in that parent Chat. A new independent chat can explicitly bind
a child task and sync to its own Chat, without copying records to the parent.
Creating a child never changes an existing chat's target. Platform project means task ownership in Multica; product labels
identify affected systems and allow multiple selections; code repository means Git.

Ordinary tasks default to Todo, low priority and a human owner. Drafts default to
Backlog and low priority; `draftTask` config can override defaults and supply team labels.
When ownership is clear, the agent suggests a platform project and product labels
in the same preview. Unclear fields can stay unset or use a configured other label.
Specific products replace other while retaining the draft marker.
The agent can move work to in progress or review; you decide completion.
Summary and Notes are required. Draft `notes` must be explicit and nonempty;
use `暂无` when there is nothing to add. Proposed substantive notes need confirmation.

Only explicitly connected chats sync. User input becomes `用户消息`; replies can
still quote it. Synchronization and redaction are best effort; your configured
server receives the uploaded content. See [security](SECURITY.md) and
[compatibility](docs/compatibility.md). Start with a disposable task.

Mirror profiles configure platform display name, description and mirror instructions,
not client models or skills. Final replies can optionally be copied to the explicitly
bound task's comments, whether parent or child. This is a one-time choice for that
task, default off; comments are not copied to its parent or other children.
Both clients receive guidance to add `M-` to the current chat title through their own native capability. The caller performs the rename; failures are reported without stopping sync.

## More

- [Installation entry](INSTALL.md) · [Architecture](docs/architecture.md)
- [Agent instructions](AGENTS.md) · [中文说明](AGENTS.zh-CN.md)
- [Testing](docs/testing.md) · [Contributing](CONTRIBUTING.md)
- [MIT](LICENSE): commercial use allowed with notices retained. Multica and the
  supported clients keep their own terms. No affiliation with OpenAI, Google or
  Index Labs. [Attribution](NOTICE) · [Sources](docs/provenance.md) · [License review](docs/compliance.md)

Experimental source release; npm publication is intentionally disabled.

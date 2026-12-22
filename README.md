# Multica Bridge

[简体中文](README.zh-CN.md)

Manage [Multica](https://github.com/multica-ai/multica) tasks from **Codex or Antigravity**.
You can also share subsequent progress from a selected chat with your team.

This unofficial local bridge runs without starting another model.
**Only chats you explicitly connect are synced.** Creating a task alone leaves the chat disconnected.

[Install](INSTALL.md) · [Everyday use](#everyday-use) · [API reference (中文)](docs/api-reference.md) · [Security](SECURITY.md)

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

For upgrades, [preserve your config and state](docs/setup.md#manual-fallback-and-updates).
Reconnect MCP and restart a running daemon even for a same-version revision.

## Everyday use

| Ask your agent | What happens |
| --- | --- |
| “Create a task for this work without syncing.” | Review the project, affected products and type of work together. The agent returns a task link. |
| “Preview this request as a draft.” | Review the full preview before creation. Changes require a new preview. |
| “Which agents can I find in this workspace?” | List visible agents by name, ID and available description. The lookup sends no messages and assigns no work. |
| “Only check workspace titles and labels.” | The agent reports findings. Specify the scope separately for any bulk changes. |
| “Connect this chat to the selected task and start syncing.” | After confirmation, subsequent output is mirrored and the client attempts to prefix the chat title with `M-`. |
| “Pause Multica sync.” | Send separately. Wait for `confirmed` before discussing private material. |
| “Resume Multica sync.” | Reuse the same task and Chat without uploading the paused interval. |

### Task content

Prefer `[Functional area] Specific change`, for example `[Workloads] Support rollback to a prior revision`.
You can supply your own title and wording. By default, the assistant skips issue history scans when suggesting titles and labels. Metadata-only edits preserve the description.
Use the literal Chinese headings shown in this Feature example.

```markdown
## 摘要
Allow operators to select a previous revision and roll back.

## 背景
Operators need to restore service quickly after deploying the wrong version.

## 方案
暂无

## 备注
暂无
```

Common fix and feature labels such as `BugFix`, `Fix` and `Feature` use all four sections by default. [Customize the label list](docs/setup.md#optional-task-templates). Other task types require only `## 摘要` (Summary) and `## 备注` (Notes). Summary needs meaningful text. At creation, Background, Plan and Notes may use `暂无`. Mermaid is optional.

Only when the model initiates a transition to review, check the final description against the work. Require substantive text in every required section except Notes and at least one relevant Mermaid diagram for every task type. Preserve accurate content, submit necessary edits with the status, and ask once about any unresolved gaps. Skip routine checks and reminders during execution. Normal discussion and requested edits remain available. Honor explicit user instructions to switch status directly.

The agent suggests relevant details such as reproduction steps or compatibility limits.
Keep notes short. Use `暂无` when there is nothing to add. Confirm substantive notes proposed by the agent.
Choose one owning project, all affected products and usually one task type.
The project description provides context. Its lead does not automatically become the assignee.

Ordinary tasks default to Todo, low priority and the current user. Drafts default to Backlog
and low priority, configurable via `draftTask`. Unclear ownership may stay unset.
Specific products replace the fallback while retaining the draft marker.
The agent can move work to in progress or review. You decide when it is complete.

### What gets shared

One chat binds one task. Work on children in a parent chat stays there.
Use a separate chat to explicitly sync a child. Publishing final replies as comments on the
bound task is an opt-in choice at creation or association time, off by default.
Mirror profiles control the displayed identity and mirror instructions. They leave client models and skills unchanged.

User input becomes `用户消息`. Replies and tool output can still quote it.
Tool arguments and results are off by default. Sent or in-flight content cannot be recalled.
See [security](SECURITY.md) and [compatibility](docs/compatibility.md) for limits on redaction and delivery.

### MCP and API access

The agent uses MCP where applicable and the [authenticated API client](docs/api-reference.md)
for other operations. No Multica source checkout is required. Your deployment and permissions
determine the available operations. See [workflow topics](docs/architecture.md#workflow-discovery-and-direct-api-calls).

Use `get_task_options(kind="members")` for people and `get_task_options(kind="agents")` for agents.
Bridge does not load Multica Workspace Context as instructions for the local client. A client launched by a Multica runtime may receive platform instructions separately.

### Review a commit in an issue comment

Ask the assistant to “Post this commit as an interactive diff on the issue.” Reconnect MCP after upgrading to discover `publish_commit_diff`. See `get_workflow(topic="commit_diff")`.

Supply the local Bridge task `key`, absolute Git worktree root `repository`, and full commit SHA `commit`. The default local preview lists files and change counts. Set `publish=true` only when the user has authorized sharing the entire commit. The tool verifies the saved comment and reuses its previous comment for that issue and commit. Merges use the first parent. Renames appear as deletions and additions.

The Multica HTML preview uses a 15% sidebar. Select a file to switch diffs or select it again to collapse. Publishing leaves chat bindings and agent runs untouched. Privacy filtering or an oversized comment stops publication.

## More

- [Installation entry](INSTALL.md) · [Architecture](docs/architecture.md)
- [Agent instructions](AGENTS.md) · [中文说明](AGENTS.zh-CN.md)
- [Testing](docs/testing.md) · [Contributing](CONTRIBUTING.md)
- [MIT](LICENSE): commercial use allowed with notices retained. Multica and the
  supported clients keep their own terms. No affiliation with OpenAI, Google or
  Index Labs. [Attribution](NOTICE) · [Sources](docs/provenance.md) · [License review](docs/compliance.md)

Experimental source release; npm publication is intentionally disabled.

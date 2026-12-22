# Codex local setup

[简体中文](setup.zh-CN.md)

This guide covers the default Codex client. For Antigravity, follow
[its adapter guide](antigravity.md); shared installation starts at [INSTALL.md](../INSTALL.md).

The bridge runs on the same machine as Codex. Multica runs separately. There is
no build step and no bridge HTTP port to expose.

## 1. Prepare

Check that `node --version` reports 24 or later. For a first installation, run the commands below.
Skip `git clone` and `cd` if you are in the repository root. Skip the copy step if you use an external config.

```sh
git clone https://github.com/SUBARUAWA486/multica-bridge.git
cd multica-bridge
npm ci --omit=dev --ignore-scripts
if [ -z "${MULTICA_BRIDGE_CONFIG:-}" ] && [ ! -e config.local.json ]; then
  cp config.example.json config.local.json
fi
```

`config.local.json` is ignored by Git. Keep login profiles and runtime state
outside the repository. If an installation already exists, preserve its private
config and state rather than creating a second runtime.

## 2. Configure

Edit your chosen config file and replace all placeholders with actual deployment data.
Paths must be absolute; do not use literal `~` or `$HOME` in JSON.

| Required field | Value |
| --- | --- |
| `serverUrl` | Multica base URL; prefer HTTPS outside local testing |
| `workspaceId` / `workspaceSlug` | UUID and URL slug of the intended Multica workspace |
| `profilePath` | Existing Multica login profile JSON containing `token` |
| `codexHome` | Local Codex directory containing `state_5.sqlite` and `sessions/` |
| `stateDir` | Dedicated private directory outside this repository; retain it across upgrades |

Use your existing Multica login. The agent should inspect available local setup
and authenticated workspace metadata, ask only for missing choices, and never
print the profile's token. Do not guess workspace IDs or silently choose another
server. If the profile or required records cannot be found, stop and report the
missing prerequisite. Do not copy the token into bridge config.

### Optional settings

- `localWorkspaceRoot` masks a local project root. Omit it to default to the home directory.
- `draftTask`: draft defaults (Backlog, low priority); `labelNames` can hold a draft marker and a fallback product label. Inspect effective values with `get_status.draftTask`.
- `toolPayloads`: include tool arguments/results; defaults to false.
- `projectLabelPrefix`: optional hint for your workspace's product-label convention (legacy config name).
- `privacy`: opt-in email/private-address masking; defaults to false.
- `clientPresence`: defaults to disabled. To disconnect on Multica exit, enable
  it and supply the actual absolute main executable paths. Closing a window is
  not exiting. Reopening skips content produced while the application was closed.

For a config outside this repository, set `MULTICA_BRIDGE_CONFIG` to its absolute
path in both MCP and CLI environments. It otherwise defaults to `config.local.json`
in this repository, regardless of the calling chat's directory.

### Optional label hints

`labelHints` accepts `productPrefix`, `fallbackProduct` and `draft` names.
When the prefix is omitted, the existing `projectLabelPrefix` applies.
An empty prefix disables suggestions. `suggestedProductLabels` and its legacy
alias `suggestedProjectLabels` contain the same candidates. Always consult
the full label list. Hints leave `draftTask.labelNames` and selection unchanged.

Optional configuration fragment. Replace names with existing workspace labels. Omit `draftTask` for hints alone.

```json
{
  "labelHints": {
    "productPrefix": "Product-",
    "fallbackProduct": "Product-Other",
    "draft": "Draft"
  },
  "draftTask": {
    "labelNames": ["Draft", "Product-Other"]
  }
}
```

### Optional task templates

The default four-section labels are Fix, BugFix, Bug, Hotfix, 修复, 缺陷修复, Feature, Enhancement, 新功能, 功能开发. A single matching label adds Background and Plan. Matching uses the whole name, ignoring case, whitespace, hyphens (`-`) and underscores. For example, `Bug Fix` and `bug-fix` match `BugFix`, while `Product-Fix` does not.

To customize this rule, add the following fragment to the local Bridge configuration. The list **replaces all defaults**. Include any default names you want to keep.

```json
{
  "taskTemplates": {
    "detailedLabels": ["Repair", "New Capability"]
  }
}
```

Omit `taskTemplates.detailedLabels` for the defaults. Set it to `[]` for two sections on every task. Automatic review transitions still require Mermaid. This setting applies only to the Bridge instance using that config file and leaves existing tasks untouched. Inspect `get_status.taskTemplates` to verify the effective list.

## 3. Register MCP

Add a stdio MCP server named `multica_bridge` in your Codex client's MCP configuration.
Use these values; replace placeholder paths and use a Node 24+ executable:

Codex uses `~/.codex/config.toml` by default; project-scoped `.codex/config.toml`
requires a trusted project. Use user-level registration for access from other
project chats. See the [official Codex MCP guide](https://developers.openai.com/codex/mcp).

```toml
[mcp_servers.multica_bridge]
command = "/absolute/path/to/node"
args = ["--disable-warning=ExperimentalWarning", "/absolute/path/to/multica-bridge/src/mcp.mjs"]

[mcp_servers.multica_bridge.env]
MULTICA_BRIDGE_CONFIG = "/absolute/path/to/multica-bridge/config.local.json"
```

This is a configuration fragment; preserve unrelated MCP entries. Have the agent
use the client's supported registration mechanism, then reconnect MCP (or restart
Codex if needed). Do not start `src/mcp.mjs` as a background daemon: the client
owns its stdio connection. The separate bridge daemon is started by `start_bridge`
or sync controls.

If Codex CLI is installed, this registers the same server without manually
editing TOML (inspect any existing entry before replacing it):

```sh
codex mcp add multica_bridge \
  --env MULTICA_BRIDGE_CONFIG=/absolute/path/to/multica-bridge/config.local.json \
  -- /absolute/path/to/node --disable-warning=ExperimentalWarning \
  /absolute/path/to/multica-bridge/src/mcp.mjs
```

## 4. Verify

Check API access and daemon health without creating a task. See the [API reference (中文)](api-reference.md).

Ask the agent to call `get_workflow`, `get_status`, `get_task_options(kind=labels)`,
and `start_bridge`, then inspect `get_status` again:

- Server/workspace match your choice; the label request succeeds.
- The daemon reports fresh health and no relevant registration error.
- If presence following is enabled and Multica is closed, waiting is expected;
  open Multica to verify connectivity.

Local status alone does not prove authentication. MCP discovery works without
credentials; successful authenticated requests are also needed.

Only with explicit consent, test sync in a separate disposable chat and task. Explicitly request connection, wait for
`confirmed`, produce a harmless reply, and check server readback with
`get_sync_status` using `verify_remote=true`. Then pause, wait for `confirmed`,
and resume. Confirm the same remote Chat is retained. Readback verifies storage,
not client rendering. Do not bind the installation chat or upload earlier history.

## Manual fallback and updates

From the repository root (set the same `MULTICA_BRIDGE_CONFIG` if needed):

```sh
node --disable-warning=ExperimentalWarning src/cli.mjs workflow
node --disable-warning=ExperimentalWarning src/cli.mjs status
node --disable-warning=ExperimentalWarning src/cli.mjs start
node --disable-warning=ExperimentalWarning src/cli.mjs shutdown
```

`shutdown` requests daemon exit; confirm it stopped before restarting. It does not
stop Codex execution.

For manual sync control, run `node --disable-warning=ExperimentalWarning src/cli.mjs sync pause.json`.
The file contains `{"action":"pause","thread_id":"<current chat UUID>"}`.
Use `"action":"resume"` to resume, or `"action":"connect"` with an existing task
`"key"` for the first connection. If pause returns `pending`, poll
`operation <request-id>` until `confirmed`.

See `src/cli.mjs` for CLI arguments. For example, `update-task <local-key> <file>`
accepts a flat JSON object such as `{"title":"[Navigation] Fix menu overlap"}`.
The MCP `update_task` equivalent is
`{"key":"local-example","fields":{"title":"[Navigation] Fix menu overlap"}}`.
Use the Bridge local key here. A platform issue number may have no local mapping.
The CLI `workflow` command works without login.
For Multica operations not exposed as tools, the agent can use `get_status.apiAccess`
and the existing API client. Report API errors; do not request application control
just because a tool is missing.

Follow these steps even for a same-version revision. Version checks alone cannot detect it.

1. Pause each active sync and wait for every pause to return `confirmed`.
2. Request `shutdown` and wait for the daemon to exit. Keep your private config and `stateDir`.
3. Update the source, run `npm ci --omit=dev --ignore-scripts` and reconnect MCP.
4. Start the daemon and verify connectivity. Resume paused chats only on explicit request.

See [compatibility](compatibility.md) for supported record shapes and API limits,
and [security](../SECURITY.md) before syncing sensitive work.

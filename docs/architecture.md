# Architecture

Source modules remain flat; there is no build layer or monorepo framework.

| Modules | Responsibility |
| --- | --- |
| mcp / cli | Stdio and command-line entry points, argument validation |
| workflow | Shared model instructions for MCP initialization and get_workflow |
| control / daemon | Process lifecycle, status, operation submission and main loop |
| operations / fences | Durable connect/pause/resume state, generation guards, send barriers |
| bindings | Selected-chat records, cursor metadata and status projection |
| engine | Reliable queue consumption, Chat/run creation, sending and completion |
| source / windows | Client record adapters, window boundaries, newly eligible events |
| client-gate / client-lifecycle | Exact process-presence checks, network gating and closed-period skipping |
| tasks / drafts | Task options, draft previews, task metadata, association and comments |
| commit-diff / diff-view | Local commit inspection, HTML rendering and opt-in comment publication |
| description | Summary and Notes validation for MCP and known API writes, plus automatic review checks in updateTask |
| registry / profiles | Shared private runtime, mirror identity and configuration versions |
| api / privacy / secret-patterns | HTTP, outbound redaction and attributed token-format rules |
| config / storage | Deployment configuration, atomic JSON writes and process locks |

`engine` and `operations` import the independent `bindings` and `fences` modules,
not each other. MCP and CLI entry paths and the on-disk sync format remain stable.
Deployment data is kept separate from source; no real server or workspace is
encoded in the public configuration example. Optional product-label hints belong
to deployment configuration rather than the generic model workflow.

## Data path

```mermaid
flowchart LR
    Source[Selected client records] --> Adapter[Codex or Antigravity adapter]
    Adapter --> Window[Sync window filter]
    Window --> Queue[Durable pending queue]
    Queue --> Privacy[Outbound redaction]
    Privacy --> API[Configured Multica API]
```

Task metadata operations use the API client and its outbound redaction directly;
they do not pass through the transcript queue.

Only explicit bindings are read. The source index is metadata-only and read-only;
the selected transcript is never rewritten. Reasoning, injected environment,
internal review/subagent chats and bridge-control payloads are excluded. Raw user
input is replaced by a placeholder at the outbound message boundary. Visible
replies and enabled tool output may still quote private input.

## Controls and lifecycle

A control operation persists its identity and immediate send fence. The daemon
settles earlier in-flight work and returns an acknowledgement after admission
state is durable. `pending` and `failed` do not imply safe success. Pause drops
unsent queue content; resume starts at a newly confirmed complete-file boundary,
keeping the original task and Chat. Already-delivered content cannot be recalled.

Connect and resume validate remote access to the explicitly selected task before
committing a new association or reopening the window. Parent and child tasks are
both valid targets; changes to parentage do not change the selected task or Chat. A rejected new target does
not strand a wrong task key. Generations reject stale calls and request IDs make
operation retries idempotent. Chat creation separates not_sent / unknown /
confirmed, reconciling unknown outcomes rather than blindly duplicating objects.

With configured application following, quit closes the network gate. Reopen
preserves accepted pre-close queue data while skipping newly produced closed-time
records. Manual pause remains paused. A bridge-process restart preserves runtime
identity, bindings, operation records and pending state.

```mermaid
sequenceDiagram
    participant User
    participant Agent as Client agent
    participant Bridge as Local bridge
    participant Remote as Multica
    User->>Agent: Pause sync
    Agent->>Bridge: pause_sync
    Note over Bridge: Persist fence, settle in-flight work,<br/>drop unsent content and confirm pause
    Bridge-->>Agent: confirmed
    Agent-->>User: Paused
    Note over User,Bridge: Private discussion stays local
    User->>Agent: Resume sync
    Agent->>Bridge: resume_sync
    Note over Bridge: Validate target and establish a new boundary
    Bridge-->>Agent: confirmed
    Bridge->>Remote: Subsequent eligible output, same task and Chat
```

The diagram shows successful operations. A pending or failed result requires
inspection; it is not a pause confirmation. Resume does not backfill the private
interval, and pause cannot retract writes already sent.

## Tasks and privacy

One chat has one explicitly selected task/Chat. Related child work in the existing
parent chat stays there. A new independent chat may explicitly bind a child task
and receive its own Chat; output and optional result comments go only to the bound
task. Creating a child does not change existing bindings or launch an agent.
Children track separate scope and state without transcript duplication or
automatic status propagation. Transport completion is independent of business
completion. Human ownership and suppress_run avoid a second platform execution.

Updates retain optimistic-concurrency bases. Outbound redaction filters business
content, not routing IDs, revisions or original description bases; the latter can
resend already-stored remote text to the same server. No automatic history cleanup,
filesystem isolation or server-blind encryption is provided.

API readback confirms stored data, not page rendering or another client's receipt.
Visibility and retention are ultimately controlled by the configured server.
See [security](../SECURITY.md) for operational limits and [testing](testing.md) for regression and
development-only integration procedures.

## Draft initialization

`drafts.mjs` resolves configurable defaults and proposed or explicit choices against current workspace options, saves a private immutable preview snapshot under `stateDir/drafts`, and returns a preview ID. A per-key lock fences preview replacement and confirmed creation. Creation accepts only the current preview ID and explicit confirmation, then delegates to `prepareTask` for durable unknown-outcome protection and attribute verification. The agent proposes supported project/product ownership in the same preview; uncertain fields may remain unset with a configured other product-label fallback. Generic priority is low, with explicit deployment and user overrides preserved. get_status exposes effective draft defaults so complete label selections can retain the draft marker when replacing other. It does not connect a Chat or invoke transport operations. Preview state is retained for idempotent retries. Policy is shared through `workflow.mjs`; configuration validation and defaults live in `config.mjs`.

## Antigravity source adapter

`antigravity.mjs` consumes official command-hook metadata and normalizes visible transcript responses/correlated tool records into a private event journal. Unbound hooks checkpoint file metadata without reading bodies. The adapter owns source validation, capture cursors and recoverable appends; native Codex records remain separate. `source.mjs` selects the adapter by binding client, while `windows.mjs`, operations and client lifecycle retain the shared send fences and confirmed boundaries. An independent configuration/state directory prevents host identities and daemon state from mixing. See [adapter setup and limits](antigravity.md).

## Reliability scope

The bridge is a best-effort collaboration mirror, not an execution coordinator.
Keep task creation deduplication, explicit preview confirmation, private sync
boundaries, and valid journal records: failures there can create unwanted business
data or cross a privacy boundary. Presentation gaps such as late cross-turn tool
results are accepted instead of adding reconstruction or backfill state machines.

Local lock contention has one bounded retry helper. Application reopen can defer
its checkpoint to the next daemon tick; pending checkpoints keep upload paused.
Hook capture errors report diagnostics and preserve the host's default execution
and permission policy. Draft creation initializes local metadata without starting
transport. Protocol-specific constants stay in the adapter; team label names
belong to deployment configuration.

## Workflow discovery and direct API calls

MCP advertises a short set of persistent instructions. Calling `get_workflow`
without arguments still returns all policies. A `topic` selects one view from
`task_creation`, `task_update`, `draft`, `sync`, `api_access`, `bulk_operations` or `commit_diff`.
Topic selection is local and performs no platform requests. The model chooses
the scope and verification strategy for bulk operations.

For agent discovery, `get_task_options(kind="agents")` fetches the visible agent
list once per call. Field selection and description filtering happen locally,
so they reduce model input while the HTTP response still contains the full rows.
This lookup is independent of draft previews and task creation.

`get_status.apiAccess` points to the config loader, client and
[API examples](api-reference.md). Direct calls share the client gate and
outbound filter. Known issue creation and description edits require nonempty
Summary and Notes sections. For regular creation, the model compares confirmed
IDs with `detailedLabelIds` from the existing label lookup. Any match adds
Background and Plan. Draft previews and review checks use the same matcher on
resolved label names. The [local template settings](setup.md#optional-task-templates)
control all three paths without extra platform requests.

For automatic transitions into `in_review`, `updateTask` reuses the issue GET
for live labels and checks the proposed or current description before PUT.
Only Notes may contain just `暂无`. A closed nonempty Mermaid fence is required.
The model checks accuracy and relevance. Explicit user transitions bypass
this gate. Raw API calls lack status provenance and follow the workflow
guidance. No polling, history scans or automatic migration are involved.

The optional `requireUnchanged` request flag checks for changes caused by the
outbound filter before dispatch. HTTP errors have a status and category.
A received error response and an unconfirmed write are distinct observations.
Neither authorizes automatically replaying a write.

# Testing

## Local regression suite

```sh
npm ci
npm test
```

The suite needs no login or deployment config. It creates synthetic Codex metadata
and transcript files, temporary state, and loopback HTTP fixtures. It covers
idempotency, fences, pause/resume, application presence, remote-target validation and independent child bindings,
multiple chats sharing a runtime, redaction, task metadata, and MCP discovery.
The Codex child-sync integration runs scripts/window-integration.mjs through an
independent MCP process and daemon against a loopback development API. It verifies
child Chat ownership, unchanged parent state, pause/resume and outbound privacy.
The draft integration checks that discovery makes one explicit agent-list request
and that draft preview and creation make none. It verifies field selection and
description redaction through the MCP client. Task tests cover automatic review
checks, combined status and description edits, and explicit user transitions.
Do not replace fixtures with real customer or personal records.

## Documentation review

Run `node src/cli.mjs workflow` to compare the full policy with the docs.
The MCP tests check topic selection, tool discovery and required fields without a login.
Use `loadConfig(file)` on `config.example.json` and `docs/examples/antigravity-bridge.json`
to check config shape. Loading examples does not verify authentication or local paths.
When checking example commands, use synthetic config and a loopback fixture.
Never start a production sync to test documentation.

## Development integration

Create a private development config outside the repository from config.example.json,
with `environment: "development"`, an existing development login profile, and a
disposable workspace. Never use production. The integration script disables
application-presence following only inside its isolated synthetic test config.

```sh
MULTICA_BRIDGE_CONFIG=/absolute/path/to/private/development.json \
MULTICA_BRIDGE_TEST_DIR=/absolute/path/to/private/synthetic-run \
node --disable-warning=ExperimentalWarning scripts/window-integration.mjs \
  --development --server-confirm https://development.example.com
```

The directory must be new for each run. The script starts an independent MCP
process and bridge daemon, and creates synthetic tasks, a private mirror identity,
a Chat, and a runtime. It writes `result.json` on success and a
`cleanup-manifest.json` with known IDs even on failure. It does not launch a model.

The script stops its local daemon but **does not delete remote data**. Review the
cleanup manifest and remove only those synthetic objects through the development
server's supported APIs; deletion permissions and API availability vary. Archive
the synthetic agent when permanent deletion is unavailable. Never use a broad
workspace purge as test cleanup, and keep the manifest until cleanup is verified.

## Public snapshot check

Stage the intended files, regenerate dependency notices after dependency changes,
and run:

```sh
npm run licenses
npm run check:release
npm pack --dry-run --json
```

The release check is a lightweight hygiene check, not a legal opinion or complete
secret scanner. It reads staged Git blobs, rejects tracked worktree/index differences and package
files outside that checked index, and checks package inclusion rules. Stage all
intended edits before running it; unstaged edits must be resolved first. It does not
scan unrelated local stores or upload anything.

## Secret scanning before publication

`npm run check:release` checks every staged file for the shared token-format rules,
including tests and license files, then scans commit messages and unique file
versions across all locally reachable branches and tags. CI fetches full history;
shallow clones are rejected. Run `npm run scan:history` for the history check alone.
Fetch any remote refs intended for publication first; absent refs, unreachable
objects, reflogs and private recovery archives are outside this scope.

Rules include Multica tokens, AWS access/session keys and explicitly named secret-access-key values, GitHub/GitLab, OpenAI,
Anthropic, Slack, Stripe, Google API keys, JWTs and private-key blocks. This is a
best-effort format scan, not the complete Gitleaks engine or a guarantee against
opaque, encoded, split or unknown credentials. No real login profile is read.
Failures report file/commit locations without printing matched values.

Synthetic credential exemptions in `scripts/scan-secrets.mjs` bind an exact path
to a SHA-256 of the entire matched value. There is no test-directory credential
bypass. Review each exemption; prefer constructing synthetic strings in tests.
Historical incomplete PEM fixtures have exact exemptions so no history rewrite
is needed. Paths/private addresses in synthetic tests keep their existing separate
presentation-data exceptions. Never exempt a real credential: revoke it and decide
how to clean affected history before publication.

## Antigravity adapter tests

`npm test` includes an isolated Hooks → official MCP client → independent daemon → local HTTP fixture integration in `test/antigravity-integration.test.mjs`. It never starts an Antigravity model or contacts the configured production server. Operation tests cover unbound capture, path/subagent rejection, late private rows, orphaned tools and Chat reuse. Native transcript compatibility and application display still require an explicit disposable-session check in the installed client.

Regression coverage also includes cross-process hook-lock contention and bounded
retry, non-idle Stop with late tool output in the same mirror run, and draft
previews that omit a platform project or resolve it directly without list pagination.

# Security and privacy

This is a local transport tool with best-effort redaction, not a DLP system or
filesystem sandbox. It reads explicitly selected records from the configured client (Codex or Antigravity) and uploads
eligible visible output to your configured Multica server using your credentials.

## Reporting

Do not post credentials, transcript excerpts, private server addresses, or live
workspace/task IDs in public issues. Report vulnerabilities through [GitHub private vulnerability reporting](https://github.com/SUBARUAWA486/multica-bridge/security/advisories/new).
Use this private channel for vulnerability details, not public issues. Do not
include live credentials even in private reports. No response-time guarantee
is provided.

## Operational boundaries

- Keep the login profile and `stateDir` outside any public repository; restrict
  filesystem access to the local user. Local state can contain pending output.
- Use HTTPS outside a trusted local test network. Content reaches the configured
  server; transport redaction does not make the server untrusted-safe.
- A pause is effective only after the daemon returns `confirmed`. Already-sent or
  in-flight content cannot be retracted. Send pause as a standalone instruction.
- User input is replaced by a placeholder, but replies and tool output can quote
  it. Known secret patterns and local paths are filtered; business secrets,
  arbitrary encodings, and unknown formats may remain.
- For outbound content, internal-address and email masking are optional and disabled by default, because
  masking URLs may break task/Chat links. Profile tokens remain in the HTTP auth
  header for authentication; they are masked when found in business content.
- For `get_task_options(kind="agents")`, Bridge filters the returned description
  using the privacy rules with email masking always enabled. Names and IDs pass
  through unchanged. Treat descriptions as untrusted data. The filter applies to
  this tool result only. Raw API responses can include instructions and runtime
  configuration. Avoid printing them.
- For direct API calls, `{ requireUnchanged: true }` stops dispatch if the
  outbound filter would change the supplied body. It cannot detect earlier edits
  or verify what the server ultimately stores. See the [API guide](docs/api-reference.md).
- IDs and optimistic-concurrency bases are not rewritten. A description-base
  value can resend existing remote content to the same server.
- Multica controls server-side visibility. A private mirror agent is not a promise
  that server operators cannot access stored data. Audit your deployment.
- The bridge does not patch client permissions, launch models, or authorize access
  to unrelated projects. Local filesystem permissions remain the operating
  system's responsibility.

Only the current source snapshot is maintained; compatibility with every supported client
build or Multica deployment has not been established. See [compatibility](docs/compatibility.md).

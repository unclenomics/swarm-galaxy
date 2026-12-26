# Provider request evidence

On the worker that owns the run, use the authenticated environment API at
`GET /api/orchestration/threads/{threadId}/runs/{runId}/request-evidence`.
The session needs `orchestration:read` and `diagnostics:read`. The server checks
that the run belongs to the thread and that the project exists on that environment.
The response is private and disables HTTP caching. It contains up to 128 recent
captures, ordered oldest to newest within that window. An empty result means the
worker has no retained evidence for that run.

Each version 1 record carries environment, project, thread, run, attempt and
turn ordinal. Each start, retry or steer has its own capture ID. T3 records the
parent environment and thread when it has that link. The observations are in
adapter call order. A capture marked `pending` has no recorded completion.
`adapter-returned` means the adapter operation returned successfully. A failed
operation may have reached its adapter boundary before the error.

## What the worker can observe

| Adapter                    | Evidence                                                                                                                                                             |
| -------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Claude                     | SDK query options with T3-supplied instruction text measured at query open. Prompt and steer text blocks before T3 offers them to the SDK.                           |
| Codex                      | Text inputs and T3 additional context at `turn/start` and `turn/steer`. Explicit history at `thread/inject_items` and explicit compaction at `thread/compact/start`. |
| All other enabled adapters | Run outcome and attribution, with request content marked unavailable.                                                                                                |

The downstream field remains `unknown`. The SDK or app server can load user and
workspace rules, follow imports, rehydrate and compact history, invoke tools or
skills, apply settings and add tool results after T3 hands off a request.
A recognized filename in a text block is only a reference in that block.
When Codex reports instruction sources as part of opening, resuming or forking
a session, later start evidence carries the report's time and file categories.
This is a report about that session load. It cannot establish which file
contents entered a later model request.
Native callbacks, tool replies, internal context changes and provider-created
turns outside those adapter calls have no content evidence here.

Stored text evidence consists of the source category, exact UTF-8 byte count,
recognized rule-file references and a keyed fingerprint. The key lives only
in the worker process, so fingerprints can be compared within that process's
lifetime and are not cross-worker identifiers. Large blocks omit the fingerprint.
Attachment counts cover native image, audio or document blocks in the observed
message. The record excludes raw text, attachment data, environment variables,
credentials and private reasoning. The evidence table keeps at most 4,096
captures. Reads omit records older than seven days and writes prune expired rows.

## Controlled check

From the repository root with workspace dependencies installed:

```sh
vp test run --maxWorkers=1 \
  apps/server/src/orchestration-v2/Adapters/ClaudeAdapter.test.ts \
  apps/server/src/orchestration-v2/Adapters/CodexAdapter.test.ts \
  apps/server/src/orchestration-v2/ProviderRequestEvidence.test.ts \
  apps/server/src/orchestration-v2/http.test.ts \
  -t 'records Claude|records Codex|retained attachment budget counters|attempted Codex|changing the service tier|compacts Codex with|preserves redacted|requires both scopes|serves safe request'
```

These fixtures make no model calls. They compare T3's outgoing SDK and app-server
requests with tracing on and off. The nested rule files, imported file and
referenced-only assignments file use separate markers. Their contents are
absent at the observed boundary in these fixtures. The simulated later tool
result appears in a steer, and the original start omits it. The checks also
cover resumed and compacted context, a failed native request, linked parent
identity, an opaque recorder, a file edit after capture, and access control.
The planted secret is absent from the database record and the authenticated
HTTP response in the respective checks.

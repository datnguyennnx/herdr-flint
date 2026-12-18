# Data flow

This document traces how GitHub data moves from the network to the UI, agent prompt, and write actions, including caching and how errors, partial results, and truncation propagate.

## 1. Read paths (list and detail)

```
Herdr view (main.js)
  -> lib/api.js (fetchIssueList / fetchPrList / fetchIssueDetail / fetchPrDetail)
  -> lib/helper.js callCli(args, cwd)
       exec(<appHome>/mods/herdr-flints/bin/herdr-flints,
            [...args, "--json", "--cwd", cwd], { timeout })
  -> Rust main.rs -> cli.rs dispatch
       repo.rs: git rev-parse --show-toplevel; git remote [-v] / get-url
       gh.rs:   gh issue list / gh pr list / gh issue view / gh api graphql / gh api --paginate --slurp
       features/*: build versioned JSON envelope
  -> stdout JSON line
  -> lib/helper.js: strip ANSI, find last JSON object/array line, classify result
  -> lib/api.js: normalize* (lib/normalize.js)
  -> main.js: applyListPayload / applyIssueDetail / applyPrDetail
       cachePut in core/cache.js + state update + view render
```

### List flow

- CLI: `issue list` runs `gh issue list --repo <slug> --state open --limit N --json number,title,author,labels,updatedAt,url`; `pr list` runs `gh pr list ... --json number,title,author,headRefName,baseRefName,updatedAt,url,isDraft,labels`. Envelope includes `schemaVersion`, `kind`, `workspace {root, owner, repo}`, `items`, `capabilities {read:true, write:false}`.
- JS: `normalizeIssueList` / `normalizePrList` validate defensive fields (positive integer numbers, author/login, labels, dates normalized to ISO or null, PR draft/branch/review fields), preserving the repo identity even on error results.
- UI: `applyListPayload` keeps cached items on failure and marks `stale`; a repo identity change resets selection and drops the active solve target; `view` renders cards with title/meta/labels.

### Issue detail flow

- CLI `issue show`: `gh issue view <n> --repo <slug> --json number,title,body,author,labels,state,stateReason,url,createdAt,updatedAt,assignees,milestone,closedByPullRequestsReferences`; then paginated comments and timeline endpoints (`repos/{slug}/issues/{n}/comments?per_page=100`, `.../timeline?per_page=100`) fetched concurrently via scoped threads. Each optional collection failure becomes a `warnings` entry and an empty array. References are resolved through `problem::refs`; a reference resolution failure adds `references unavailable: ...` and returns empty references/counts. Output schema `flints.issue/v1`.
- JS `normalizeIssueDetail`: extracts comments, timeline, references, links, solver reports (from comments, preferring verified and latest by `createdAt`), preserves raw comment bodies; returns `{ok, repo, issue, comments, references, links, timeline, report, reports}`.
- UI `prepareDetail`: splits issue body markdown into prose/code blocks (fence-aware) and creates read-only `EditorState` instances for code blocks. Renders description, solver report card (with `maintainer-verified`/`unverified` badge, source id, association, and author link), comments, related references.

### PR detail flow

- CLI `pr show`: one GraphQL query for the PR (`subject` + `maintainer` fields), then bounded pagination (max 3 pages per connection) for labels, closing issues, review threads, review-thread comments, and checks (`statusCheckRollup.contexts`). REST collections (`issues/{n}/comments`, `pulls/{n}/reviews`, `pulls/{n}/commits`, `pulls/{n}/files`) are fetched concurrently via `api_pages`; file entries for the snapshot are summarized without patches. Missing/failed non-critical collections become `warnings` + empty arrays; truncated connections set `pagination.*.truncated`/`hasMore` and `truncated: true`, with warnings. `null` PR from GraphQL maps to `not_a_pull_request`. Output schema `flints.pr/v1` with fields `subject`, `workspace`, `maintainer`, `conversation {comments, reviews}`, `threads`, `commits`, `files`, `checks`, `links {closingIssues}`, `pagination`, `truncated`, `capabilities`, `references`, `referenceCounts`, `warnings`.
- JS `normalizePrDetail`: flattens subject+maintainer into `pr`, normalizes comments/reviews/threads/checks/commits/files, extracts solver reports from comments and reviews, and computes `changedFiles` fallback from `files.length`. `preparePrDetail` builds markdown blocks for the description and each timeline entry (commits, comments, reviews excluding `PENDING`), sorted by timestamp.
- UI: header status/review/merge/check chips, Conversation/Commits/Files tabs; review threads show up to 40 threads (first 10 comments each); files tab parses unified patches with `diffRows` and shows first 300 rows per file.

### Other read commands

- `issue timeline` (`flints.issue.timeline/v1`): comments + timeline; optional collection failures become warnings.
- `pr threads` (`flints.pr.threads/v1`): GraphQL review threads with bounded pagination; `--unresolved` removes resolved threads, `--outdated` keeps only outdated; counts include total/shown/unresolved/outdated/pages/hasMore/truncated.
- `pr diff` (`flints.pr.diff/v1`): `repos/{slug}/pulls/{n}/files?per_page=100` via `api_pages`; `--file` exact path, basename (no `/`), or `*`/`?` glob; `--format patch` renders unified diff text; markdown lists files; exits `file_not_found` if `--file` matches nothing.
- `pr commits` (`flints.pr.commits/v1`) and `pr checks` (`flints.pr.checks/v1`, summary buckets pass/fail/pending/other, pages/hasMore/truncated).

## 2. Context and solve flow (CLI and agent)

```
flints context|solve <kind> <REF>
  -> cli.rs parse (kind, REF, --json, --cwd), check_slug
  -> features/problem/mod.rs context()
       -> issue::context::show() or pr::context::snapshot()
            -> repo/gh/git fetch + references (problem/refs.rs)
       -> build_context():
            root summary: repo/kind/number/title/url/state/author/labels,
                          body cut to 6000 chars (+ bodyTruncated),
                          timestamps, PR maintainer fields, counts
            references + referenceCounts
            warnings (reference warnings/errors, incomplete-context)
            errors (reference errors)
            contextComplete = no errors and no incomplete/truncated warnings
            brief::build(kind, snapshot, root, references)
                -> sections with provenance, sanitization, caps
                -> apply token budget
            attaches brief AND taskBrief (same value)
  -> context markdown: render_context_md() (requires brief; preview derived from brief sections)
     context JSON:     flints.context/v1 envelope
  -> solve: prompt::render(kind, ctx) -> flints.solve/v1 {prompt, brief, taskBrief, ...}
            solve markdown == prompt text
```

The solve prompt is what an agent receives. It contains the user-instruction framing, a trust boundary, trusted repository guidance from the brief `repository-guidance` section (when present), untrusted root metadata and fenced description excerpt (1500 chars) from the `task` section, related graph from `related` sections, fenced context brief sections, context limits/truncation receipt and warnings, fresh CLI commands, reply style (natural reply, `Proven commit: [<sha>](https://github.com/.../commit/<sha>)`, `Thank you a lot!`, optional Solver report template), and operating rules. Prompt and context markdown render description, related, and section content from brief sections; a value without a brief renders no brief-derived content. It does not write to GitHub.

References discovery (`problem/refs.rs`):

1. Collect from root links (issue `linkedPullRequests`; PR `closingIssues`).
2. For PRs, fetch timeline via REST (`issues/{n}/timeline?per_page=100`) and collect `cross-referenced` events. Failures are recorded as reference errors (`stage: timeline`, classified kind) without aborting.
3. Scan text of body/comments (and PR reviews/thread comments) for `https://github.com/o/r/(issues|pull)/N`, `owner/repo#N`, `gh-N`, `#N`; skip fenced and 4+-indented code blocks; enforce token boundaries; dedupe case-insensitively.
4. Cap at 20 references total and 10 cross-repo references; mark counts `truncated` and warn.
5. Resolve all edges in one batched GraphQL query with `q0...` aliases; missing/inaccessible nodes are recorded as `missing` errors; count totals/issues/prs.

## 3. Agent launch flow

```
User clicks Solve with agent / triage icon
  -> FlintsPanel.resolveSolveTarget(ref, {requireOpen, requireFresh})
       validates target identity, freshness (stale blocked), repo match, kind/number, open (list only), cwd
  -> FlintsPanel.beginSolve -> launchSolve({kind, number, folder, repo, agent, agentKey, cx})
  -> features/solve/client.js
       listSolveAgents() (cached 5 min) via host knownAgents()
       if no agent: pick explicit agentKey, else lastAgent localStorage/global, else first agent
       rememberSolveAgent(key) (localStorage "flints.solve.lastAgent" + global cache)
       resolveFlintsCli():
          $HERDR_APP_HOME/mods/herdr-flints/bin/herdr-flints
          ~/.local/bin/flints
          PATH/common dirs
       resolveAgentCommand(): build argv from agent.run; resolve executable on
          host PATH (probed via sh/printenv) + ~/.local/bin + /opt/homebrew/bin + /usr/local/bin
       exec("herdr-app", ["do","terminal.open","--folder",folder,"--place","right","--argv",JSON(argv)])
         -> extract terminal id from output
       exec("hc", ["wait", terminal, "--timeout", ceil(readinessMs/1000)])
       exec("hc", ["send", terminal, "<solve task text>"])
         -> agent runs `flints solve <kind> <N>` itself and works in the folder
```

On failure after `terminal.open`, the mod attempts orphan cleanup:

```
exec("herdr-app", ["do","terminal.kill","--terminal", terminal])
```

If cleanup command is unavailable/fails, `cleanedUp` is false. If launch fails and clipboard fallback is available (`cx.write_to_clipboard`, task exists, missing binary is not `flints`), the task command is copied to clipboard and the result is `clipboard-fallback`.

## 4. Write-action flow

```
flints issue comment|close | pr comment|review|reply ... [--apply]
  -> cli.rs parse flags (--body-file / --comment-file / --reason / --event)
  -> features/actions/mod.rs
       repo::resolve(cwd) (even for dry run)
       read_body(): regular file, <= 200,000 bytes, no NUL, UTF-8, non-empty
       dry run (default):
         returns ok:true, action, applied:false, dryRun:true,
                 commandOk:false, actionOk:false, bodyFile, bodyBytes,
                 bodyPreview (first 400 chars + …), target fields, error:null
         no gh call is made
       apply (--apply):
         gh issue comment/pr comment -> gh ... --body-file - (body via stdin)
         gh issue close --reason completed|"not planned" (then optional comment call)
         gh pr review <--approve|--request-changes|--comment> --body-file -
         pr reply:
           repo::resolve(cwd) -> slug (also for dry run; result includes repo)
           validate thread id (non-empty, no whitespace/control)
           apply only: GraphQL query node(id) ownership check
             -> thread_not_found / thread_repo_mismatch
           GraphQL mutation addPullRequestReviewThreadReply via `gh api graphql --input -`
           requires returned comment URL to be a valid https://github.com URL
         Effect::from_output: extract first GitHub URL line; otherwise derive URL
           (issue/pull URL) and warn "gh output was not a GitHub URL; derived ..."
         returns url + urlSource ("gh"|"derived"), message, warnings
```

Notes:

- The CLI resolves the repository even for dry runs (`repo::resolve` is called before the dry-run branch).
- `issue close` performs close and optional comment as two `gh` calls; if the second fails, the close is not rolled back.
- Body content is never placed in process argv.

## Caching and polling

### In-memory caches (`core/cache.js`)

- Separate Maps: issue list, PR list, issue detail, PR detail; global via `globalThis[Symbol.for("herdr.flints.cache.v1")]`; LRU cap `CACHE_CAP = 20` per map (delete+set refresh; oldest evicted).
- Keys: `kind|normalizedCwd|repoIdentity#number` where `repoIdentity` is `host|owner/repo|root`.
- TTLs: `LIST_STALE_MS = 10_000`, `DETAIL_STALE_MS = 60_000`.
- Behavior: cached data renders immediately (SWR); if fresh and not forced, no fetch; otherwise fetch in background and replace on success. Cached detail rendering passes `fresh=false` so it does not rewrite the cache timestamp.
- Only in-memory; nothing is written to disk/localStorage for cache.

### Polling (`main.js`)

- `cx.timer.every(30_000, pollTick)`; skips when closed/checking, window hidden/inactive, solve menu open/busy, opening a pane, pane not in active tab, any inflight load, before `nextPollAt`, or data is fresher than the TTL (`lastGoodAt`).
- Failure backoff: `pollFailures` capped at 5; `nextPollAt = now + min(5 min, 30s * 2^(failures-1))`; resets to 0 and updates `lastGoodAt` on success.
- `Cmd+Shift+R` (`cmd-shift-r`, `secondary-shift-r`, `ctrl-shift-r`) forces reload; `nextCommand()` handles `"focus"` and `"refresh"` commands.

### Other caches

- Agent list: `globalThis[Symbol.for("herdr.flints.solve-agents.v2")]`, TTL 5 minutes; `knownAgents()` refetched when stale/forced. On failure returns previously cached agents if present.
- Resolved executables: `EXECUTABLE_CACHE` keyed by binary/path env/home; host PATH probed once (`PATH_ENV_CACHE`); rescan clears executable and PATH caches.
- Rust CLI: no cache; each invocation calls `git`/`gh` fresh.

## Error, partial, and truncation propagation

### Error layers

| Layer | Representation | Exit / handling |
| --- | --- | --- |
| CLI usage | stderr `herdr-flints: ...` + usage hint | exit 2; helper maps non-zero exit to `exec` error with first sanitized stderr line |
| CLI repo/gh failure | `{"ok":false,"error":"<kind>","message":"..."}` on stdout | exit 1; helper maps payload `ok:false` to `{ok:false,error,message}` with friendly text for known codes and secret redaction |
| `gh`/`git` process | Rust `Failure` kinds (`gh_missing`, `gh_failed`, `timeout`, `auth`, `sso`, `permission_denied`, `rate_limited`, `network`, `not_found`, `graphql_error`, `cancelled`; repo: `not_git_repo`, `no_remote`, `not_github`, `git_missing`, `git_failed`) | JSON error envelope; helper may override messages for `auth`, `not_git_repo`, etc. |
| helper exec failure | `{ok:false, error:"helper_missing"|"timeout"|"exec"|"parse", message}` | ENOENT/exit 127 -> `helper_missing`; timeout/exit 124 -> `timeout`; invalid JSON -> `parse` |
| UI fetch failure | preserves cached/existing data and sets `stale:true` and `error`; shows stale warning bar; first-load failure shows error + Retry | stale state blocks solve launches; poll backoff |
| UI target change | repository identity or item number mismatch | closes overlay / marks target lost ("The GitHub target changed; reopen this view.") |

Secret redaction (`lib/helper.js`): strips ANSI, then redacts GitHub token prefixes, `github_pat_...`, Authorization/token/bearer/password/secret/api-key patterns, URL credentials, and env-style `*TOKEN*=` assignments; collapses whitespace and truncates to 400 chars. Rust clips first lines to 500 chars.

### Partial-result propagation

- Issue/PR snapshots and issue timeline: optional collections (comments/timeline/reviews/commits/files) and reference resolution failures add entries to `warnings` (and `errors` for reference errors) rather than failing the whole snapshot. `pr show` also exposes `truncated` and `pagination` flags.
- Context envelope: aggregates snapshot warnings (references warnings/errors, `incomplete-context`), reference `errors`, and `contextComplete` (`false` when any error or incomplete/truncated warning). `brief.warnings` repeats reference warnings plus brief-level truncation warnings.
- CLI markdown/prompt: `## Warnings` / `## Context limits` shows warnings and truncation receipts; `## Truncation receipt` lists every included/truncated section with reason and token estimate.
- JS normalization: drops snapshot `warnings`/`truncated` fields from the normalized detail result; UI shows stale/error states and empty/partial collections but does not render CLI warnings or truncation receipts. This is the current UI preview limitation.

### Truncation points

| Location | Limit / behavior |
| --- | --- |
| `gh` output capture (`gh.rs`) | 8 MiB per stream (`MAX_OUTPUT_BYTES`); excess discarded; reader join waits 2 s per stream. |
| PR GraphQL connections (`pr/context.rs`) | Max 3 pages per connection (`MAX_PAGES`), including per-thread comment pages; sets `hasMore`/`truncated`, adds warnings, marks `commentsTruncated` on threads. |
| REST lists | `gh api --paginate --slurp` fetches all pages; output still bounded by 8 MiB capture. |
| References (`problem/refs.rs`) | Max 20 total, max 10 cross-repo; sets `referenceCounts.truncated`, warnings. |
| Context root body (`problem/mod.rs`) | 6000 chars (`BODY_MAX_CHARS`); sets `bodyTruncated`. |
| Brief sections (`problem/brief.rs`) | task 6000, comments/reviews 1200, threads 1800, related 400, checks 1500, commits 400, guidance 1500 chars; max comments 20, reviews 10, threads 15, commits 10, related 20; guidance read max 64 KiB. Reasons: `section-limit`, `body-limit`, `source-limit`. |
| Brief budget (`apply_budget`) | Default 8000 approximate tokens; only the `task` section is partially cut to fit; all other sections are included or excluded whole with `inclusion=false`/`truncated=true`/reason `budget`. |
| Solve prompt body | 1500-char excerpt (`BODY_EXCERPT_CHARS`) plus note to run `flints <kind> show <n> --json`; fenced untrusted content bounded by caps above. |
| Issue show markdown / PR show markdown | Body display capped at 20,000 chars with a truncation note; `--json` retains full fetched body (context still cuts to 6000). |
| UI detail | PR review threads show first 40 threads and 10 comments/thread; files tab shows first 300 diff rows/file; changed-files note when `changedFiles > files.length`; solver/comments/timeline are rendered from normalized data (no extra hard cap in UI beyond fetch caps). |
| UI list | `--limit` default 30, max 100; open items only. |

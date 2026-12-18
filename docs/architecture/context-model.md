# Context model (TaskBrief v1)

Flints builds a versioned, deterministic context model for issues and PRs and exposes it through `flints context` and `flints solve`. The model is `flints.brief/v1`, embedded in `flints.context/v1` (as both `brief` and its compatibility alias `taskBrief`) and `flints.solve/v1`.

## Schema: `flints.brief/v1`

```json
{
  "schemaVersion": "flints.brief/v1",
  "target": {
    "host": "github.com",
    "owner": "ada",
    "repo": "herdr",
    "kind": "issue",
    "number": 7
  },
  "generatedAt": "2026-01-02T00:00:00Z",
  "sections": [
    {
      "id": "task",
      "kind": "task",
      "title": "Fix crash",
      "content": "It crashes on start. ...",
      "provenance": {
        "source": "github:issue.body",
        "url": "https://github.com/ada/herdr/issues/7",
        "author": "ada",
        "authorAssociation": null,
        "createdAt": "2026-01-01T00:00:00Z",
        "updatedAt": "2026-01-02T00:00:00Z",
        "repository": "ada/herdr",
        "trustedForInstructions": false
      },
      "included": true,
      "estimatedTokens": 42,
      "truncated": false,
      "truncationReason": null,
      "epistemic": "observed"
    }
  ],
  "warnings": [],
  "budget": {
    "estimatedTokens": 42,
    "limit": 8000,
    "truncatedSections": 0
  }
}
```

Field notes:

- `target.host` is currently always `"github.com"`; `target.owner`/`target.repo`/`number`/`kind` come from the context root or snapshot subject. `kind` is `"pr"` or `"issue"`.
- `generatedAt`: deterministic. If `FLINTS_BRIEF_GENERATED_AT` is set and non-empty after inline sanitization (max 64 chars), it is used; otherwise the lexicographically latest `updatedAt`/`createdAt` among root and snapshot candidates is used; fallback `"1970-01-01T00:00:00Z"`. No wall-clock time is read.
- `sections`: ordered deterministically (see below). Every section has `included`, `truncated`, `truncationReason`, `estimatedTokens`, `epistemic` (always `"observed"`), and `provenance`.
- `provenance.trustedForInstructions` is `true` only for the local `repo:AGENTS.md` guidance section; all GitHub sections are `false`.
- `warnings`: strings for truncation, budget, and reference issues.
- `budget`: `estimatedTokens` (sum of included section estimates), `limit`, `truncatedSections` (count of sections with `truncated` true or `included` false).

## Deterministic section selection and order

Sections are built in this fixed order and are never sorted differently:

1. `task` — body from root (or snapshot issue/subject); title from root title or generated `Issue|PR <repo>#<n>`. Cap 6000 chars. Source truncation (`root.bodyTruncated`) sets reason `body-limit` unless shorter section cap applies (`section-limit`).
2. `maintainer-decision` (PR only) — `reviewDecision`, `mergeable`, `mergeStateStatus`, `headRefName`, `baseRefName` lines (1500 cap; section id `maintainer-decision`).
3. `discussion` — comments from snapshot conversation: first 20 (`comment-0...`), each 1200 chars; warning when more than 20 exist; empty bodies skipped.
4. `maintainer-decision` — reviews following comments: first 10 (`review-0...`), each 1200 chars; warning when more than 10; includes state/body.
5. `review-thread` (PR) — first 15 threads (`thread-0...`), each 1800 chars; title is `path:line (outdated|resolved|unresolved)`; warning when more than 15.
6. `related` — first 20 reference previews (`related-0...`), 400 chars each; line format `- [PR #9] Title — STATE · +N −M · files N · REVIEW · via <relation> (<source>)`; warning when >20.
7. `checks` — one section `checks` with lines from check nodes (name/context, status/state, conclusion, description; 1500 cap).
8. `commit` — first 10 commits (`commit-0...`), 400 chars each; title `Commit <short-sha>: <headline>`; warning when >10.
9. `repository-guidance` — local `AGENTS.md` at `snapshot.workspace.root` if present and non-empty: read max 64 KiB, cap 1500 chars, `trustedForInstructions: true`, source `repo:AGENTS.md`; warning if unreadable.

Section IDs/kind values are stable contract for consumers. All content is sanitized via `sanitize_block_limited` (block rules, delimiter escaping, fence neutralization); titles/provenance via `sanitize_inline`.

## Token estimate and budget

- **Approximation:** `estimate_tokens(text) = 0` for empty, else `ceil(chars / 4)` where `chars` is the count of Unicode scalar values (`chars().count()`). Section estimate is over `title + "\n" + content` (or the non-empty part alone). This is a deterministic size heuristic, not a tokenizer-accurate count for any model; it is documented as approximate in the receipt text.
- **Budget limit resolution (`token_budget_from_env`)**: check env vars in this order, first valid positive whole number wins:
  1. `FLINTS_CONTEXT_TOKEN_BUDGET`
  2. `FLINTS_TASK_BRIEF_TOKEN_BUDGET`
  3. `FLINTS_BRIEF_TOKEN_BUDGET`
  4. `FLINTS_CONTEXT_BUDGET`
  5. `FLINTS_TOKEN_BUDGET`
  Invalid or zero values fall through; if none apply, default `8000`.
- **Allocation (`apply_budget`)**: walks sections in order, tracking remaining tokens:
  - If the whole section fits remaining, it stays `included: true`.
  - If the section does not fit and is `kind == "task"` with remaining > 0, its content is cut to fit (via char budget `remaining*4 - title chars - 1`, adding `…` and shrinking until the estimate fits). It is marked `truncated: true`, `truncationReason: "budget"`, and `included: true` if non-empty and fits, else `included: false`.
  - Any other section that does not fit is excluded whole: `included: false`, `truncated: true`, `truncationReason: "budget"` (content is retained in JSON but marked excluded; rendered markdown/prompt skip excluded sections).
  - If any section is truncated or excluded, a warning is appended: `task brief truncated: N section(s) shortened or excluded (budget limit L approximate tokens)`.
- **Budget receipt:** `budget_receipt` renders `estimatedTokens=<n>/<limit> (approximate deterministic estimate: ~4 chars/token, not model-accurate); truncatedSections=<n>`.

## Truncation receipts and warnings

- Each section carries its own receipt fields: `included`, `truncated`, `truncationReason` (`null`, `section-limit`, `body-limit`, `source-limit`, `budget`), `estimatedTokens`.
- Context markdown `render_context_md`:
  - Includes `## Trust boundary`, grouped sections (`## Description`, `## Maintainer decisions and discussion`, `## Review threads`, `## Related`, `## Checks`, `## Commits`, `## Repository guidance (local, trusted)`), only sections with `included != false`.
  - `## Truncation receipt` prints the budget receipt line and one line per section where `truncated || !included`: `- <id>: included=<bool>; truncated=<bool>; reason=<reason|->; estimatedTokens=<n>`.
  - `## Warnings` lists brief warnings (sanitized, max 400 chars each).
  - `## Query` lists useful follow-up CLI commands.
- Solve prompt `prompt::render`:
  - Renders trusted guidance from the brief `repository-guidance` section separately, root metadata, fenced description excerpt (1500 chars) from the `task` section, related graph from `related` sections, fenced sections for discussion/maintainer-decision/review-thread/checks/commit, `## Context limits` (budget receipt + per-section truncation lines when `truncatedSections > 0` + warnings), fresh commands, reply style, rules.
  - Excluded sections are not rendered; related references omitted by budget produce `(related references omitted by token budget)`. Both context markdown and the solve prompt render section content from brief sections; a value without a brief renders no brief-derived content.
- Warnings include reference failures (`references: <stage> failed (<kind>): <message>`), `incomplete-context: reference lookup had failures; related context may be incomplete`, `incomplete-context: linked references exist but none were resolved`, `reference list was truncated; some related issues/PRs may be omitted`, list truncation warnings (`discussion truncated...`, `reviews truncated...`, `review threads truncated...`, `related references truncated...`, `commits truncated...`), repository guidance warning, and the budget truncation warning.

## `flints.context/v1` envelope

`flints context issue|pr <REF>` returns:

- `schemaVersion: "flints.context/v1"`
- `kind`, `workspace {root, owner, repo}`, `root` (summary: kind, repo, number, title, url, state, isDraft for PR, author, labels, body cut to 6000 chars + `bodyTruncated`, createdAt, updatedAt, PR maintainer fields, `counts {comments, reviews, threadsTotal, threadsUnresolved, commits, files, checks}`)
- `references`, `referenceCounts {total, issues, prs, truncated, warnings, errors}`
- `capabilities {read: true, write: true}` (context enablement, not auto-write)
- `warnings`, `errors`, `contextComplete` (`true` only when no errors and no warning starting `incomplete-context` or containing `truncated`)
- `brief` and `taskBrief` (same `flints.brief/v1` value; `taskBrief` is a compatibility alias)

`flints solve <kind> <REF>` returns `flints.solve/v1`: `schemaVersion`, `kind`, `root`, `references`, `referenceCounts`, `prompt`, `capabilities`, `warnings`, `errors`, `contextComplete`, `brief`, `taskBrief`.

## Markdown and JSON export

- `flints context issue 7` → brief-based markdown preview; `flints context issue 7 --json` → `flints.context/v1` JSON including the same brief sections/receipt fields.
- `flints solve issue 7` → prompt markdown (the `prompt` string); `flints solve issue 7 --json` → `flints.solve/v1` including prompt + brief.
- The markdown renderer consumes the same `brief` object as the JSON payload: included sections, related lines, provenance lines, warnings, and truncation receipt are derived from the payload. Rendering requires the brief; if a value has no brief, `render_context_md` returns an empty string.
- Domain-level preview/payload parity is asserted by tests (`build_context_attaches_brief_and_renders_consistent_preview_payload`): `brief.stringify() == taskBrief.stringify()`, section kinds/flags match, related lines are identical between context markdown and solve prompt, and `&lt;/untrusted>` plus provenance lines appear in both.
- **UI preview limitation:** there is no in-app context preview UI yet. The Herdr mod calls `issue show`/`pr show` for lists/details and delegates `flints solve` to the launched agent; it does not invoke `flints context`, render the TaskBrief, show truncation receipts/warnings, or offer a preview-vs-payload toggle. Preview and parity exist at the CLI/domain level only.

## Known limitations

- Token counts are approximate (`ceil(chars/4)`); they are not model-specific tokenizer counts.
- `brief.target.host` is fixed to `github.com` even when repository resolution accepts extra hosts via `HERDR_FLINTS_GITHUB_HOSTS`.
- `generatedAt` is derived from content timestamps or env override, not the current clock.
- Repository guidance covers only a single root `AGENTS.md` (no nested or other agent instruction files).
- Excluded sections keep their sanitized/limited content in JSON with `included: false`; consumers must check `included` before rendering JSON content.

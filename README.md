# Flints

Solve GitHub issues and PRs with CLI agents inside Herdr.

## Install

```sh
make install      # builds helper, installs mod, links `flints`, adds bar + layout + cmd-shift-f
make uninstall    # removes everything installed
```

## Use in Herdr

- Click **Flints** in the toolbar or press `cmd-shift-f` to open the Issues / PR list.
- On a card: **↗** opens detail; the **triage icon** opens the CLI picker and solves that item immediately.
- In detail: view **Related issues & PRs**, comments, and highlighted **Solver reports**; **Solve with agent** opens the chosen CLI in a side panel.
- `Cmd+Shift+R` while the Flints detail/list is focused reloads new comments/reports.
- Agent panel submits its work to GitHub (comments/reviews).

## CLI

```sh
flints context issue|pr <ref> --json        # summary + related issues/PRs
flints solve issue|pr <ref>                 # start prompt for an agent
flints skill                                # agent style guide + commands
flints issue comment <ref> --body-file <file> [--apply]
flints issue close <ref> --reason completed|not_planned [--comment-file <file>] [--apply]
flints pr comment <ref> --body-file <file> [--apply]
flints pr review <ref> --event approve|request-changes|comment --body-file <file> [--apply]
flints pr reply <thread-id> --body-file <file> [--apply]
```

Write commands are dry-run by default; add `--apply` to post to GitHub.

## Agent reply style

`Hi @<login>, ...` acknowledge the suggestion, say what was checked/fixed/tested, then:

`Proven commit: [<full-sha>](https://github.com/<owner>/<repo>/commit/<full-sha>)`
`Thank you a lot!`

# dev-workflow

Development workflow skills, reusable agent-instruction snippets, an output style, and a status line.

## Skills

| Skill | What it does |
| --- | --- |
| `mental-model` | Builds or refreshes `docs/mental-model.md`: what the product does, how the pieces fit, data flow, vocabulary, invariants, with Mermaid diagrams. |
| `stepwise-plan` | Writes a step-by-step implementation plan file, then runs it one task at a time with a review stop after each task. |
| `agent-snippets` | Inserts, updates, checks and removes versioned instruction snippets in `CLAUDE.md` / `AGENTS.md` (`communication-style`, `hard-rules`, `package-versions`). Script: `snippet.mjs` (`list`, `check`, `apply`, `remove`, `--dry-run`). It takes over a hand-written section with the same heading instead of duplicating it. |
| `awesome-statusline` | Installs, updates or removes a 4-line Catppuccin status line: model and effort, git state, directory and branch, context bar, 5-hour and 7-day usage bars. |

## Output style

**Plain English**: the ELI5 + ASD-STE-100 communication style, with Claude Code's coding instructions kept (`keep-coding-instructions: true`). It is never forced on. Pick it per project with `/output-style` or `/config` → Output style, which saves to `.claude/settings.local.json`. To share it with the repo, set `"outputStyle": "dev-workflow:Plain English"` in `.claude/settings.json` (the value is case-sensitive). Only one output style is active at a time, and it applies to Claude Code only. For other agents, use the `communication-style` snippet in `AGENTS.md` instead.

## Requirements

- Node.js 24+ for `snippet.mjs`.
- `bash` and `jq` for `awesome-statusline`, and a terminal with truecolor and emoji support.

## Third-party code

`skills/awesome-statusline/scripts/awesome-statusline.sh` is an unmodified copy of [`awesome-statusline-medium.sh`](https://github.com/dr-jun/claude-statusline/blob/340fff157269f6c3915d839f06c95c7043e975d0/scripts/awesome-statusline-medium.sh) from [dr-jun/claude-statusline](https://github.com/dr-jun/claude-statusline) (MIT, © 2025 Seong-Jun Kang). The license is in `LICENSE` next to the script.

## Install

```
/plugin install dev-workflow@michelini-dev-skills
```

---
name: awesome-statusline
description: Installs, updates or removes the 4-line Catppuccin status line for Claude Code (model and effort, git state, directory and branch, context window bar, 5-hour and 7-day usage bars). Use when the user asks to "install my statusline", "set up the status line on this machine", "restore my statusline", "update the statusline script" or "remove the statusline".
---

# Awesome statusline

The script is `${CLAUDE_SKILL_DIR}/scripts/awesome-statusline.sh`. A plugin cannot turn on the main status line itself, so copy the script to `~/.claude/` and point the user's settings at it. Do not point settings at the plugin folder: its path changes with each plugin version.

## Install or update

1. Check that `jq` is available (`command -v jq`). If it is missing, tell the user how to install it and stop.
2. If `~/.claude/awesome-statusline.sh` exists and differs from the bundled script, show the diff and ask before replacing it.
3. Copy the script:
   ```sh
   cp "${CLAUDE_SKILL_DIR}/scripts/awesome-statusline.sh" ~/.claude/awesome-statusline.sh
   chmod +x ~/.claude/awesome-statusline.sh
   ```
4. Read `~/.claude/settings.json`. If it has a different `statusLine`, show it to the user and ask before replacing it. Back up the file, then set only this key and keep everything else:
   ```json
   "statusLine": {
     "type": "command",
     "command": "bash ~/.claude/awesome-statusline.sh"
   }
   ```
5. Check it. This must print four lines and no errors:
   ```sh
   echo '{"model":{"display_name":"Opus"},"workspace":{"current_dir":"'"$PWD"'"},"context_window":{"context_window_size":200000,"current_usage":{"input_tokens":50000}}}' | bash ~/.claude/awesome-statusline.sh
   ```
   `Usage: unavailable` is correct here, because the sample has no `rate_limits`.

## Remove

Delete the `statusLine` key from `~/.claude/settings.json` only if it points at this script, then delete `~/.claude/awesome-statusline.sh`.

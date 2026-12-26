![Code Link: run Claude Code on your Mac from Claude chat. New Mac tools stay off until you say yes. Beside it, the approval window asking whether to run “blender_render”, with what it reads, changes and runs, and Deny and Allow buttons](docs/header.png)

# Code Link

**Drive Claude Code on your Mac from Claude chat, and let Claude grow its own Mac toolbox, one approved action at a time.**

Code Link is a small MCP server (stdio, zero dependencies, MIT). It gives Claude chat two things:

1. **Claude Code jobs:** start headless Claude Code runs in your project folders, check on them, continue them and stop them.
2. **Mac Link:** a fixed menu of Mac chores that Claude can *extend*. When Claude hits a chore it can't do, it logs a wish, drafts a new action, and you approve it in a window on your Mac. Approved actions are pinned by SHA-256 and run inside a `sandbox-exec` profile that, by default, gives them no network, no other programs, no writes outside a temp folder and nothing readable in your home folder.

There is no "run any command" tool.

> **macOS only, local only.** Code Link calls your own `claude` CLI with your own sign-in. It never handles or forwards Claude credentials and there is no hosted version.

## What it protects, and what it doesn't

Code Link **reduces the damage a job or action can do**. It is not a VM, and it is not prompt-injection proof.

| | Claude Code jobs | Mac Link evolved actions |
| --- | --- | --- |
| Sandbox | `sandbox-exec`: everything allowed **except writing** to Code Link itself, its approval files and config, registered MCP server folders, the Claude app config, LaunchAgents, Claude Code's settings/instructions/hooks/add-ons, `~/.local/bin`, `~/.local/share/claude`, shell startup files and your `protectDirs` | `sandbox-exec` built on macOS defaults with denies for network, other programs, writes, home-folder reads and native code outside system folders; each approved proposal opens only what it declared. System files and most system services stay reachable |
| Reads your files | Yes, like any Claude Code run (Claude Code's own permission rules apply) | No, unless declared; keys, `.env`, wallet- and secret-named files and `secretDirs` are never readable |
| Network | Yes | No, unless declared |
| If the sandbox is missing | Refuses to start the job | Refuses to run |

Secret blocking works on folder and file **names**, so a secret stored under an innocent name is not caught. Anything a job can read, it could send over the network.

## Tools

| Tool | What it does |
| --- | --- |
| `code_run` | Start a job in a project folder; returns a `job_id` |
| `code_status` | State, progress and final result of a job |
| `code_continue` | Follow-up that resumes the same Claude Code session |
| `code_stop` | Stop a running job |
| `code_jobs` | Recent jobs |
| `code_health` | Claude Code version, running jobs, limits |

## Limits (enforced in code)

- Jobs run only in project folders inside the home folder. The home folder itself, dot-folders, Library, Applications, Desktop, Documents and Downloads are blocked.
- 3 jobs at once (`CODE_LINK_MAX_JOBS`), 120 minutes per job (`CODE_LINK_MAX_MINUTES`).
- Effort and spending limits per job: `effort` and `max_budget_usd` on `code_run`, with your own defaults and ceilings in `config.json` (see Configure). A job asking for more than your ceiling is refused.
- If a job that can edit files is already running in the same folder, or one inside or around it, the new job still starts but its result carries a `warning`.
- Permission modes: `acceptEdits` (default), `plan`, `dontAsk`, `auto`. `bypassPermissions` exists only when the server is started with `CODE_LINK_ALLOW_BYPASS=1`.
- A folder's own `.claude` settings (hooks, allow rules) load only when a job sets `project_settings: true`. Use that for your own projects, not cloned repos.
- The folder rule limits where a job starts. It is not a sandbox: Claude Code's permission rules decide what a running job can touch.
- Each job runs under its own wrapper (`src/runner.js`), so the time limit and exit state hold even if the app restarts the server.

## Register in the Claude desktop app

```bash
git clone https://github.com/safwaankira/code-link
```

Add to `mcpServers` in `claude_desktop_config.json`, then restart the app:

```json
"code-link": { "command": "node", "args": ["/absolute/path/to/code-link/src/index.js"] }
```

Requirements: macOS, Node 20+, and Claude Code installed and signed in (`claude --version` works).

## Configure (optional)

Create `~/.code-link/config.json` to fit your machine (see `config.example.json`):

```json
{
  "apps": ["Google Chrome"],
  "secretDirs": [".my-agent", "Library/Application Support/MyAgentApp"],
  "protectDirs": ["Library/Application Support/MyAgentApp"],
  "jobs": { "effort": "medium", "maxEffort": "high", "maxBudgetUsd": 5, "keepDays": 30 }
}
```

- `apps`: extra apps `restart_app` may quit and reopen (Claude is always allowed).
- `secretDirs`: extra folders, relative to your home folder, that evolved actions can never read or write.
- `protectDirs`: extra folders that Claude Code jobs can never write, e.g. another agent's data.
- `jobs.effort`: default effort for jobs (`low`, `medium`, `high`, `xhigh`, `max`). `jobs.maxEffort`: the highest a job may ask for.
- `jobs.maxBudgetUsd`: default and highest spend per job, in US dollars. It is passed to Claude Code as `--max-budget-usd`, which stops the job once it is reached, so a job can end slightly above it. It applies to each job, so a follow-up with `code_continue` starts a new limit.
- `jobs.keepDays`: finished job logs older than this are deleted (default 30, `0` keeps them all). A deleted job can't be continued.

With `maxEffort` set, the `ultrathink` keyword is switched off in jobs too.

If the file can't be read, or has an unknown or invalid setting, jobs and approved Mac Link actions are refused until you fix it, so a typo never means "no limit". Restart the app after changing the file.

## Test

- `npm test`: full protocol check with a fake `claude`.
- `node test/real.mjs`: tiny live run against the real Claude Code.
- `node test/sandbox-check.mjs`: on a Mac, probes the real sandbox and prints every check. Run it from Terminal: `sandbox-exec` can't nest, so it fails inside a Code Link job.
- On a Mac, `test/mac.mjs` skips itself, because there it would touch the real Claude config and open real windows; it runs on Linux CI.

Job logs live in `~/.code-link/jobs/<job_id>/`.

## Mac Link (the `mac_*` tools)

Mac chores from a fixed menu. There is no run-any-command tool.

| Tool | What it does |
| --- | --- |
| `mac_actions` | List built-in actions, approved evolved actions and waiting proposals |
| `mac_do` | Run one action by name |
| `mac_result` | Result of a request that was waiting for your answer |
| `mac_wish` | Record a chore no action covers |
| `mac_propose` | Save a new action as an inactive file |
| `mac_activate` | Ask the user, in a window on the Mac, to switch a proposal on |
| `mac_ask_again` | Undo "Don't ask again" for an action |
| `mac_retire` | Switch an evolved action off |
| `mac_evolve` | Report of wishes, failures and usage, used to decide what to add or retire |

Built-in actions: `info`, `processes`, `mcp_list` (read) and `mcp_register`, `mcp_unregister`, `restart_app` (change).

### How it evolves, and what keeps that safe

1. A chore with no matching action is recorded with `mac_wish`; failures and unknown-action attempts are logged automatically.
2. `mac_evolve` reports them, and a new action is written with `mac_propose`. A proposal is only a file.
3. `mac_activate` opens a window on the Mac that lists what the action could read, change, run and reach online, and lets you read its code. Only a click on Switch on activates it. No Code Link tool can answer the window.
4. An active action is pinned to exactly what was approved: its code and its declared access (SHA-256). If either changes, it refuses to run.
5. Evolved actions run in a macOS sandbox (`sandbox-exec`) and get only what the proposal declared and the window showed. By default: no network, no other programs, no writes outside a temp folder, nothing readable in the home folder. Keys, `.env` files, app data, Pictures, Movies, Music, Public and Private can't be read or written whatever is declared, and this repo can't be written. `node test/sandbox-check.mjs` proves this on the Mac.
6. "change" actions ask before each run, unless you tick "Don't ask again". Tell Claude to ask again and it calls `mac_ask_again`. "read" actions run without asking. Adding, replacing or removing a connector asks every time, because connectors run without a sandbox.
7. Claude Code jobs started in this repo, or in any folder that holds a registered MCP server, may only run in plan (read-only) mode. Evolved actions can never write there either. On macOS every job also runs under a sandbox profile that blocks writes to this repo, the approval files and config, registered MCP server folders, the Claude app's config folder, LaunchAgents, Claude Code's settings, `CLAUDE.md`, hooks, agents, commands, skills and plugins, `~/.local/bin` and `~/.local/share/claude` (where the claude binary lives), shell startup files, wherever the job was started. This is meant to stop a job or action from rewriting these limits or planting code or instructions that later runs or the Claude app would pick up. It covers the known places, not every possible one. Side effect: Claude Code can't update itself from inside a job.

### The approval window

- Deny is the default. Return, Esc or no answer for 5 minutes all count as Deny (the timer pauses while you read the code, for at most 30 minutes in all).
- Allow unlocks only after the window has been in front for two seconds and you have scrolled through everything it says.
- One window opens at a time, and at most five requests can wait.
- Text written by Claude is labelled as Claude's. Hidden and direction-changing characters are spelled out, and inputs are shown in full.
- The window is a local page with no network access, drawn by macOS (`osascript` and WebKit). If it can't open, a plain system dialog asks instead. That dialog has no unlock delay and no "Don't ask again". It refuses long requests and new actions, because it can't show them in full.

It guards against Claude acting without your click through these tools. It can't stop other software that already controls your mouse or your user account.

Look at the windows with sample requests: `node test/window-preview.mjs`. Nothing you click there runs.

State and logs live in `~/.code-link/mac/` (`log.jsonl`, `wishes.jsonl`, `registry.json`).

## Similar projects

- [steipete/claude-code-mcp](https://github.com/steipete/claude-code-mcp): one-shot Claude Code runs from any MCP client, with permissions skipped by default.
- [anthropics/sandbox-runtime](https://github.com/anthropics/sandbox-runtime): Anthropic's own sandbox for agent processes.

Code Link's difference is Mac Link: a toolbox Claude extends itself, where every new power needs your click and stays pinned to what you approved.

## License

MIT

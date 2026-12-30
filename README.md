# Agent Session Manager

[Español](README.es.md)

VS Code extension that shows every repo where you have used Claude Code, with its sessions. There are
no paths to configure: they are read from the local history. It is in English and Spanish, following the
language of VS Code.

![Open sessions with their state, the list of repos and an agent running in an editor tab](docs/screenshot.png)

- **List:** recent repos first, with worktrees inside their main repo.
- **Add a repo:** the `+` in the header opens the folder picker, to start in a repo where you have not
  used Claude yet, or just to add it to the list. Right-click to remove it, while it has no sessions.
- **Search:** by project, repo and title.
- **Projects:** your own groups of repos, whatever folder they are in. Drag a repo or use
  "Move to project…". You can also pin repos to the top.
- **Accounts:** choose one to see only its projects, repos and sessions, or "All". Each
  `~/.claude*` folder with history is an account.
  A new session uses the account set in the repo's `.envrc` (direnv, `CLAUDE_CONFIG_DIR`). Without it,
  the one already used in the repo or, if the repo is new, it suggests the one of your shell. It asks
  when in doubt.
- **Open:** click a session to resume it in an editor tab, in this window and with its account.
  Right-click to open it in the window of its repo (a new one if there is none); if it was already open
  here, it asks before moving it. The `+` button starts a new session. The tab closes when you exit
  Claude; if Claude fails, the error stays visible until you press Enter.
- **Open sessions:** those running in this or another window, with their state. The ones waiting for
  you go first. Click one to go to it. The one in the tab you are looking at is selected.
- **Terminal:** open a normal terminal where an agent is working, with the button of an open session or of
  its tab, or by right-clicking a session, worktree or repo.
- **Alerts:** when a session opened from here finishes (⭐) or needs you (🔔), you get a notification, a
  counter on the icon and a mark in the lists and on its tab, until you look at it.
- **Quota:** the status bar shows the 5-hour window, the week and what you have spent today, and warns
  you when you get close to the limits.

Sessions started by scripts (`sdk-cli`) are hidden; show them from the `…` menu.

## Installation

Download the `.vsix` from [Releases](https://github.com/lfern/vs-agent-mgr/releases) and run:

    code --install-extension vs-agent-mgr-<version>.vsix

Or use "Extensions: Install from VSIX…" in VS Code. With WSL or SSH, install it on the remote side,
where Claude Code is.

It needs:

- VS Code 1.93 or later.
- [Claude Code](https://claude.com/claude-code), installed and logged in.
- `bash`. Only tested on Linux and WSL; it does not work on Windows without WSL.
- Optional: [direnv](https://direnv.net), to choose the account of each repo with its `.envrc`.

## Settings

`agentMgr.sound`: sound when a session finishes or needs you. Off by default, so it does not repeat the
sound of Claude Code hooks you may already have. On Linux it uses `pw-play`, `paplay` or `aplay`.

`agentMgr.quota.*`: quota limits and warnings.

## Quota

Every 5 minutes it asks Claude Code with `claude -p "/usage"`, which spends no tokens. It counts all the
use of the account, also from other terminals. If there is no answer, it uses the data of the sessions
opened from here and, if that is old, marks it with a clock.

It warns you while VS Code is in front, or as soon as you come back to it:

- **5-hour window and week:** at 80% and 95%.
- **Pace:** if the part of the week's quota you have spent is larger than the part of the week that has
  passed. Once a day, and never on the first day of the week.
- **Today:** the budget is what was left of the week at the start of the day, divided by the days left.
  It counts from yesterday's last reading. Without one, from today's first, and then it shows the time.

## Several sessions in one window

If you have the Claude Code extension, a session may show this when you open another one:

> Visual Studio Code switched to another Claude Code session · /ide to switch back

It is not an error, and the session keeps working. Claude Code's extension connects each window to one
session, the newest. The others do not see the text you select or the file you have open, and show their
changes in the terminal instead of in the editor.

- To connect a session again, type `/ide` in it.
- To have several connected at once, open each repo in its own window: right-click the session.
- Without the connection, you can still name a file and its lines: `@src/app.ts#L10-20`.

## What it touches

Claude Code's history and `settings.json` files are only read. Alerts and quota use the extension's own
hooks and status line, passed with `claude --settings`: they only affect sessions opened from here, and
your status line still runs. What the extension saves is in its VS Code storage folder.

## Development

    npm install
    npm run check      # lint and tests
    npm run package    # creates the .vsix

The rules for the code are in [AGENTS.md](AGENTS.md), for people and for coding agents.

To release: update the version in `package.json` and `CHANGELOG.md`, then push a `v<version>` tag.

## License

[MIT](LICENSE). Independent project, not affiliated with Anthropic. Claude is a trademark of Anthropic.

# Changelog

Format based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## [Unreleased]

## [0.4.3] - 2026-12-31

### Added
- The session of the tab in front is selected in the list of open sessions.
- Button in the tab of a session to open a terminal where its agent is working.

### Fixed
- The quota could not be asked when the week resets in another year, as in the last days of December.

## [0.4.2] - 2026-12-29

### Changed
- Starting a session is faster: it no longer waits for your shell each time to find out the account.

### Fixed
- On systems without `ps`, or with a reduced one as in Alpine, a session that was still running could be opened again.
- A double click on a session could open it twice, with two agents writing to the same conversation.

## [0.4.1] - 2026-12-29

### Added
- Screenshot in the README.

### Fixed
- After restarting VS Code, sessions came back as empty shells. Now it offers to reopen them.
- After reloading the window, its sessions could disappear from the list of open sessions.
- After restarting the computer, a closed session could look as if it was still running.
- The search message was always in Spanish.

## [0.4.0] - 2026-12-29

### Added
- The interface is now in English, and in Spanish if VS Code is in Spanish. Before, it was only in Spanish.
- Open a terminal where an agent is working, even if it has moved to a worktree, or in the folder of any
  repo, worktree or session.

### Changed
- The command that starts the agent is no longer shown in the terminal.
- Dates and times follow the language of VS Code.

## [0.3.0] - 2026-12-29

### Added
- Add a repo: choose any folder to start a session in it or just add it to the list, even if you have
  never used Claude there.
- Remove a repo from the list, if it has no sessions.
- The account of each repo is detected with direnv (`CLAUDE_CONFIG_DIR` in its `.envrc`) and your shell.

### Changed
- The extension is now called "Agent Session Manager" (it was "Agent Manager") and has a new icon.
- A new session uses the account set in the repo's `.envrc`. Before, only the history counted.

## [0.2.6] - 2026-12-28

### Added
- Open sessions view, with those of every window.
- ⭐ and 🔔 marks on the tabs of sessions that have finished or need you.

## [0.2.5] - 2026-12-28

### Added
- Warnings for the 5-hour window, the week and the spending pace.

### Changed
- The quota is read from Claude Code with `/usage`, so it counts all the use of the account.

### Removed
- Reading data from usage-guard, which is no longer needed.

## [0.2.4] - 2026-12-28

### Added
- If usage-guard is installed, its start of the day is used for the quota.

## [0.2.3] - 2026-12-28

### Changed
- The terminal ends with the agent and leaves no shell behind. If the agent fails, the error stays
  visible until you press Enter.

## [0.2.2] - 2026-12-28

### Added
- When you close the tab of a session, you can reopen it.

### Changed
- The tab closes when you exit Claude.

## [0.2.1] - 2026-12-28

### Added
- An open session can be moved to the window of its repo.

### Fixed
- The chosen account is shown in the status bar even before it has quota data.

## [0.2.0] - 2026-12-28

### Added
- Accounts: choose one to see only its projects, repos and sessions.
- Built-in quota, with a daily budget and warnings, without depending on usage-guard.

### Changed
- Sessions open in the current window. Right-click to open them in the window of their repo.

## [0.1.0] - 2026-12-28

### Added
- First version: list of repos and sessions, search, projects, pinned repos and alerts.

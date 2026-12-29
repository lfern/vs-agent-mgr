# Agent Session Manager

VS Code extension that lists coding agent sessions by repo, runs them in editor tabs, and warns about
alerts and quota. It supports Claude Code today and must be able to support other agents.

These rules are chosen, not copied from the code: older code may break them. When code and rules
disagree, follow the rules, and see "Known debt" below.

## Commands

    npm ci
    npm run check      # lint and tests: must pass before any commit
    npm run test:ui    # opens a real VS Code: only on your machine, about 1 minute
    npm run package    # creates the .vsix

One test: `npm run build && node --test --test-name-pattern='part of the name' out/test/*.test.js`

The interface tests (`test/ui/`) need Linux and a browser. The first time, run
`npx playwright-core install --with-deps chromium-headless-shell`. They also download VS Code to
`.vscode-test/` (600 MB). If one fails, see `.vscode-test/failure.png`.

## Architecture

- `src/model.ts`: the common model. The rest of the extension only knows these types.
- `src/agents/<agent>/`: everything about one agent, behind `AgentAdapter`. Its file formats, commands
  and folders are never mentioned elsewhere. Only `extension.ts` loads it.
- `extension.ts` only creates the parts and connects them. Commands go in `sessionCommands.ts`,
  `listCommands.ts` or a module of their own.
- Logic modules (`catalog`, `quota`, `store`, `git`…) do not import `vscode`, so tests run without an
  editor. Only the files in `VSCODE_FILES` (`eslint.config.mjs`) may. Before adding one to that list,
  move its decisions to a logic module.

## Rules

1. **Never write to the user's agent data.** The history and settings of the agents are read-only.
   Our own data goes in the extension's storage folder.
2. **Do not trust data from outside**: transcripts, hook events, command output and files may be
   damaged, incomplete or from another version. Check the fields; one bad file must not break the rest.
3. **Quote everything that goes into a shell** with `quote()` (`src/shell.ts`).
4. **No new `any`**, `@ts-ignore` or disabled lint rules without a comment saying why.
5. **No runtime dependencies** unless agreed first. The extension ships only its own code.
6. **Keep it small.** Functions that do one thing, no code for needs that do not exist yet, and no
   unrelated changes in the same commit.
7. **Comments say why**, not what. Prefer a better name to a comment.

## Tests

Logic and bug fixes follow TDD:

1. Write a test that fails, and check that it fails for the expected reason.
2. Write the least code that makes it pass.
3. Clean up with the tests passing.

- Test what the user or caller can see, not private details.
- Use temporary folders and invented data. Never read the real home folder, history or accounts, and
  never call the network or a real agent.
- Pass the time and the environment as arguments instead of depending on the machine.
- Run `npm run test:ui` before a release and when a change touches terminals, tabs or the lists. It is
  slow and depends on how VS Code looks, so it is not in GitHub Actions: say in the PR if you ran it.
- Keep the interface tests few, for what only a real VS Code can show. The rest goes in logic tests.
- Say in the PR what you checked by hand, and never claim that something was tested if it was not.

## Language and privacy

- Code, comments, commits, pull requests and the changelog are in English.
- Interface text is written in English with `t()` (`src/l10n.ts`), or in `package.nls.json` for the
  manifest. Add its Spanish translation in the same change: `l10n/bundle.l10n.es.json` or
  `package.nls.es.json`. A test fails if one is missing. `README.md` (English) and `README.es.md` (Spanish) must say
  the same.
- No personal data, client names or real paths anywhere, including tests and screenshots.

## Way of working

- Problems and improvements are GitHub issues. Small things, such as a typo, do not need one.
- One branch and one pull request per issue, with `Closes #N` in the description.
- Do not merge: the maintainer does it, with the checks passing.
- Changes add up in `main` until there is enough for a release. Only serious problems are released at once.

## Commits and pull requests

- Subject in the imperative, up to 72 characters. The body explains why, if it is not obvious.
- One subject per pull request, with its tests.
- Changes that users notice go in `CHANGELOG.md`, under `## [Unreleased]`.
- Do not push, tag or publish unless asked. A `v*` tag publishes a release.

## Known debt: do not imitate

- The files that use VS Code only have the few tests of `test/ui/`.
- `test/core.test.ts` mixes the tests of many modules. Put new ones in `test/<module>.test.ts`.
- Some lines are too long. Aim for 120 characters.

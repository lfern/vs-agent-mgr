import eslint from '@eslint/js';
import tseslint from 'typescript-eslint';

/** The only files that may use VS Code. The rest is plain logic that tests can run on its own. */
const VSCODE_FILES = [
  'alerts', 'extension', 'launcher', 'listCommands', 'openSessions', 'openShell', 'quotaMonitor', 'sessionCommands', 'signals', 'tree',
].map((f) => `src/${f}.ts`);

const noVscode = { name: 'vscode', message: 'Keep logic free of VS Code. See AGENTS.md.' };
const noAgentInternals = {
  group: ['**/agents/*/**'],
  message: 'Only extension.ts may load an agent. Go through AgentAdapter.',
};

export default tseslint.config(
  { ignores: ['out/', 'node_modules/', '.vscode-test/', '.worktrees/', '*.mjs'] },
  eslint.configs.recommended,
  tseslint.configs.recommendedTypeChecked,
  { languageOptions: { parserOptions: { project: './tsconfig.json', tsconfigRootDir: import.meta.dirname } } },
  {
    files: ['src/**/*.ts'],
    rules: { 'no-restricted-imports': ['error', { paths: [noVscode], patterns: [noAgentInternals] }] },
  },
  {
    files: VSCODE_FILES,
    rules: { 'no-restricted-imports': ['error', { patterns: [noAgentInternals] }] },
  },
  { files: ['src/extension.ts'], rules: { 'no-restricted-imports': 'off' } },
  {
    // node:test handles the promises of its tests.
    files: ['test/**/*.ts'],
    rules: { '@typescript-eslint/no-floating-promises': 'off' },
  },
);

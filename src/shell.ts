import { t } from './l10n';

export function quote(text: string): string {
  return `'${text.replace(/'/g, `'\\''`)}'`;
}

/**
 * Replaces the shell of a terminal with the agent, so no prompt is left when it ends. If the
 * agent fails, its error stays on screen until the user presses Enter.
 */
export function withoutShell(command: string): string {
  // Ctrl+Z would leave the tab stuck, with no shell to go back to: resume it at once.
  // 145 to 148 are the stop signals on Linux and macOS.
  const script = [
    `${command}; s=$?`,
    'while [ $s -ge 145 ] && [ $s -le 148 ]; do fg >/dev/null; s=$?; done',
    '[ $s -eq 0 ] && exit',
    'trap "" TSTP',
    'printf "\\n\\033[31m"',
    `printf ${quote(t('The agent ended with an error (code {0}).', '%s'))} $s`,
    `printf "\\033[0m %s" ${quote(t('Press Enter to close.'))}`,
    'read -rs _',
  ].join('; ');
  return `exec bash -mc ${quote(script)}`;
}

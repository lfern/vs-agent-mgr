import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import * as path from 'node:path';

/** Titles of the invented sessions, by repo. */
const SESSIONS = {
  'web-shop': ['Add filters to the list', 'Speed up the home page'],
  'payments-api': ['Retry failed refunds'],
};

/** Without the chat panel of VS Code, which takes half of the window. */
const SETTINGS = { 'chat.disableAIFeatures': true };

/** Stands in for the real agent: notes that it started, names its tab and waits. */
const FAKE_AGENT = `
const { appendFileSync, readFileSync } = require('node:fs');
const args = process.argv.slice(2);
const resumed = args.indexOf('--resume');
if (resumed < 0) process.exit(1);
const id = args[resumed + 1];
appendFileSync(process.env.HOME + '/started.log', id + '\\n');
const title = JSON.parse(readFileSync(process.env.HOME + '/titles.json', 'utf8'))[id];
process.stdout.write('demo session: ' + title + '\\r\\n');
// Again and again, like a real agent: VS Code ignores it until it knows what is running.
setInterval(() => process.stdout.write('\\x1b]0;' + title + '\\x07'), 500);
`;

/** An invented home folder, with repos, sessions and a fake agent. */
export class DemoHome {
  readonly firstRepo: string;

  constructor(readonly dir: string) {
    const titles: Record<string, string> = {};
    for (const [repo, names] of Object.entries(SESSIONS)) {
      const cwd = path.join(dir, 'code', repo);
      mkdirSync(cwd, { recursive: true });
      execFileSync('git', ['init', '--quiet', '-b', 'main', cwd]);
      for (const title of names) {
        const id = `00000000-0000-4000-8000-${String(Object.keys(titles).length).padStart(12, '0')}`;
        titles[id] = title;
        this.writeSession(cwd, id, title);
      }
    }
    this.firstRepo = path.join(dir, 'code', 'web-shop');
    this.write('server/data/Machine/settings.json', JSON.stringify(SETTINGS));
    this.write('titles.json', JSON.stringify(titles));
    this.write('.bashrc', `export PATH="${dir}/bin:$PATH"\n`);
    this.write('bin/agent.js', FAKE_AGENT);
    // VS Code decides how to name a tab by the name of its process.
    this.write('bin/claude', `#!/bin/bash\nexec -a claude "${process.execPath}" "${dir}/bin/agent.js" "$@"\n`);
    chmodSync(path.join(dir, 'bin/claude'), 0o755);
  }

  /** How many times an agent has been started. */
  get started(): number {
    const log = path.join(this.dir, 'started.log');
    return existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n').length : 0;
  }

  private writeSession(cwd: string, id: string, title: string): void {
    const lines = [
      { type: 'user', cwd, gitBranch: 'main', entrypoint: 'cli', timestamp: new Date().toISOString(), message: { role: 'user', content: title } },
      { type: 'ai-title', aiTitle: title },
    ];
    const text = lines.map((line) => JSON.stringify(line)).join('\n');
    this.write(`.claude/projects/${cwd.replace(/[/.]/g, '-')}/${id}.jsonl`, `${text}\n`);
  }

  private write(name: string, text: string): void {
    const file = path.join(this.dir, name);
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, text);
  }
}

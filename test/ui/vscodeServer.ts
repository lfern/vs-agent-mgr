import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync } from 'node:fs';
import { createServer, type AddressInfo } from 'node:net';
import * as path from 'node:path';
import { until } from './until';

/** Fixed, so the tests only change when we decide it. */
const VERSION = '1.150.0';
const ROOT = path.resolve(__dirname, '../../..');
const PROGRAM = path.join(ROOT, '.vscode-test', VERSION);
const EXTENSION_FILES = ['package.json', 'package.nls.json', 'package.nls.es.json', 'l10n', 'media', 'out/src'];

/** Where VS Code for the web looks for its own texts in other languages. */
export const TRANSLATIONS_URL = 'https://www.vscode-unpkg.net/nls/**';

/**
 * Stands in for them, so the tests do not need the network: the texts of VS Code stay in English,
 * but it says that it is in that language, and that is what extensions look at.
 */
export function translationsFor(language: string): string {
  const english = readFileSync(path.join(PROGRAM, 'out/nls.messages.js'), 'utf8');
  return `${english}\nglobalThis._VSCODE_NLS_LANGUAGE=${JSON.stringify(language)};`;
}

/** Downloads VS Code the first time. */
export function installVscode(): void {
  if (existsSync(PROGRAM)) return;
  if (process.platform !== 'linux') throw new Error('The interface tests only run on Linux.');
  const partial = `${PROGRAM}.partial`;
  rmSync(partial, { recursive: true, force: true });
  mkdirSync(partial, { recursive: true });
  const url = `https://update.code.visualstudio.com/${VERSION}/server-linux-${process.arch}-web/stable`;
  console.log(`Downloading VS Code ${VERSION}, only this time…`);
  execFileSync('bash', ['-c', 'set -o pipefail; curl -fsSL "$1" | tar xz -C "$2" --strip-components=1', '-', url, partial]);
  renameSync(partial, PROGRAM);
}

/** A VS Code of its own, with only this extension, that a browser can open. */
export class VscodeServer {
  private process?: ChildProcess;
  private port = 0;

  constructor(private readonly home: string) {
    for (const file of EXTENSION_FILES) {
      cpSync(path.join(ROOT, file), path.join(home, 'extensions/agent-mgr', file), { recursive: true });
    }
  }

  get address(): string {
    return `http://127.0.0.1:${this.port}`;
  }

  url(folder: string): string {
    return `${this.address}/?folder=${encodeURIComponent(folder)}`;
  }

  async start(): Promise<void> {
    // The same port after a restart: the browser keeps the open tabs by address.
    this.port ||= await freePort();
    const { home } = this;
    this.process = spawn(path.join(PROGRAM, 'bin/code-server'), [
      '--host', '127.0.0.1', '--port', String(this.port), '--without-connection-token',
      '--accept-server-license-terms', '--disable-workspace-trust', '--telemetry-level', 'off',
      '--server-data-dir', path.join(home, 'server'), '--extensions-dir', path.join(home, 'extensions'),
    ], {
      detached: true, // Its own process group, so it can be stopped with its children.
      stdio: 'ignore',
      // Nothing from the real environment, such as accounts or tokens.
      env: { HOME: home, SHELL: '/bin/bash', LANG: 'C.UTF-8', PATH: `${home}/bin:/usr/bin:/bin` },
    });
    await until('VS Code starts', async () => (await fetch(`${this.address}/version`)).ok);
  }

  /** Stops it at once, with its terminals, as when the system restarts. */
  async kill(): Promise<void> {
    const child = this.process;
    if (!child?.pid) return;
    this.process = undefined;
    const ended = new Promise((done) => child.once('exit', done));
    process.kill(-child.pid, 'SIGKILL');
    await ended;
  }
}

async function freePort(): Promise<number> {
  const server = createServer().listen(0, '127.0.0.1');
  await new Promise((done) => server.once('listening', done));
  const { port } = server.address() as AddressInfo;
  await new Promise((done) => server.close(done));
  return port;
}

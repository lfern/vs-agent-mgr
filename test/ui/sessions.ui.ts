import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import * as path from 'node:path';
import { after, afterEach, before, beforeEach, test } from 'node:test';
import { chromium, type Browser } from 'playwright-core';
import { DemoHome } from './demoHome';
import { until } from './until';
import { installVscode, VscodeServer } from './vscodeServer';
import { VscodeWindow } from './vscodeWindow';

const SCREENSHOT = path.resolve(__dirname, '../../../.vscode-test/failure.png');

let browser: Browser;
let home: DemoHome;
let server: VscodeServer;
let window: VscodeWindow;

before(async () => {
  installVscode();
  browser = await chromium.launch();
});
after(() => browser?.close());

beforeEach(async () => {
  home = new DemoHome(mkdtempSync(path.join(tmpdir(), 'agent-mgr-ui-')));
  server = new VscodeServer(home.dir);
  await server.start();
  const context = await browser.newContext({ viewport: { width: 1360, height: 800 }, locale: 'en-US' });
  context.setDefaultTimeout(20_000);
  window = new VscodeWindow(await context.newPage());
  await window.open(server.url(home.firstRepo));
});

afterEach(async (t) => {
  if ('passed' in t && !t.passed) await window.page.screenshot({ path: SCREENSHOT }).catch(() => undefined);
  await window?.page.context().close();
  await server.kill();
  rmSync(home.dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
});

async function openTwoSessions(): Promise<void> {
  await window.expand('web-shop');
  await window.session('Add filters').click();
  await window.expectOpen(1);
  await window.expand('payments-api');
  await window.session('Retry failed').click();
  await window.expectOpen(2);
  await until('both agents start', () => home.started === 2);
}

test('a session can be opened, closed and opened again', async () => {
  await window.expand('web-shop');
  await window.session('Add filters').click();
  await window.expectOpen(1);
  await until('the agent names its tab', async () => (await window.tabs())[0] === 'Add filters to the list');

  const row = window.openSession('Add filters');
  await row.hover();
  await row.getByLabel('Close session').click();
  await window.expectOpen(0);

  await window.answer('Session closed', 'Reopen');
  await window.expectOpen(1);
  await until('the agent starts again', () => home.started === 2);
});

test('a double click opens a session only once', async () => {
  await window.expand('web-shop');
  await window.session('Speed up').click({ clickCount: 4, delay: 5 });
  await window.expectOpen(1);
  // Time for a second agent to start, if it was going to.
  await new Promise((done) => setTimeout(done, 2000));
  await window.expectOpen(1);
  assert.equal(home.started, 1);
});

test('sessions survive a reload of the window', async () => {
  await openTwoSessions();
  await window.reload();
  await window.expectOpen(2);
  assert.equal(home.started, 2);
});

test('sessions can be reopened after a restart, with no empty shells left', async () => {
  await openTwoSessions();
  // VS Code saves the open tabs a moment later.
  await new Promise((done) => setTimeout(done, 2000));
  await server.kill();
  await server.start();
  await window.open(server.url(home.firstRepo));

  await window.answer('Sessions that were open', 'Reopen');
  await window.expectOpen(2);
  await until('both agents start again', () => home.started === 4);
});

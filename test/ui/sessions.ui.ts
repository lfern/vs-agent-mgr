import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import * as path from 'node:path';
import { after, afterEach, before, beforeEach, test } from 'node:test';
import { chromium, type Browser } from 'playwright-core';
import { DemoHome } from './demoHome';
import { until } from './until';
import { installVscode, TRANSLATIONS_URL, translationsFor, VscodeServer } from './vscodeServer';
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
  window = await openVscode('en-US');
});

afterEach(async (t) => {
  if ('passed' in t && !t.passed) await window.page.screenshot({ path: SCREENSHOT }).catch(() => undefined);
  await window?.page.context().close();
  await server.kill();
  rmSync(home.dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
});

async function openVscode(language: string): Promise<VscodeWindow> {
  const context = await browser.newContext({ viewport: { width: 1360, height: 800 }, locale: language });
  context.setDefaultTimeout(20_000);
  await context.addCookies([{ name: 'vscode.nls.locale', value: language, url: server.address }]);
  await context.route(TRANSLATIONS_URL, (route) =>
    route.fulfill({ contentType: 'text/javascript', body: translationsFor(language) }));
  const opened = new VscodeWindow(await context.newPage());
  await opened.open(server.url(home.firstRepo));
  return opened;
}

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

test('the session of the active tab is selected in the list', async () => {
  await openTwoSessions();
  await window.expectSelected('Retry failed');
  await window.tab('Add filters').click();
  await window.expectSelected('Add filters');
  await until('the terminal keeps the focus', () => window.isTypingInTerminal());
  await window.tab('Retry failed').click();
  await window.expectSelected('Retry failed');

  await window.reload();
  await window.expectSelected('Retry failed');
});

test('a terminal can be opened from the tab of a session', async () => {
  const button = window.tabsButton('Open a terminal here');
  assert.equal(await button.count(), 0);
  await openTwoSessions();
  await button.click();
  await until('it opens in the folder of the session', async () => (await window.panel()).includes('payments-api'));
  // The focus is now in the panel, but the tab in front is the same.
  await window.expectSelected('Retry failed');
  assert.equal(await button.count(), 1);

  await window.reload();
  await button.waitFor();
  await window.page.locator('.tabs-container .tab', { hasText: 'Welcome' }).click();
  await button.waitFor({ state: 'detached' });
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

test('a session can be opened in the window of its repo', async () => {
  await window.expand('payments-api');
  const other = await window.nextWindow(() => window.choose('Retry failed', 'Open in a new window'));
  await other.expectOpen(1);
  await window.expectOpen(0, 1);
  assert.match(await window.openSession('Retry failed').innerText(), /another window/);
  await until('the agent starts', () => home.started === 1);
});

test('an open session can be moved to the window of its repo', async () => {
  await openTwoSessions();
  const other = await window.nextWindow(async () => {
    await window.choose('Retry failed', 'Open in a new window');
    await window.confirm('Move');
  });
  await other.expectOpen(1, 1);
  await window.expectOpen(1, 1);
  await until('the agent starts again', () => home.started === 3);
});

test('the interface is in Spanish when VS Code is', async () => {
  await window.page.context().close();
  window = await openVscode('es');
  await until('the side bar is in Spanish', async () => (await window.sidebar()).includes('No hay sesiones abiertas'));

  await window.expand('payments-api');
  await window.session('Retry failed').click();
  await window.expectOpen(1);
  const other = await window.nextWindow(async () => {
    await window.choose('Retry failed', 'Abrir en ventana nueva');
    await window.confirm('Mover');
  });
  await other.expectOpen(1);
  await window.expectOpen(0, 1);
  assert.match(await window.openSession('Retry failed').innerText(), /otra ventana/);
});

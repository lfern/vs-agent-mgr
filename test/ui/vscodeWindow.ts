import type { Locator, Page } from 'playwright-core';
import { until } from './until';

/** What a user sees and does in a window of VS Code. All the selectors are here. */
export class VscodeWindow {
  constructor(readonly page: Page) {}

  async open(url: string): Promise<void> {
    await this.page.goto(url);
    await this.showSessions();
  }

  async reload(): Promise<void> {
    await this.page.keyboard.press('F1');
    const input = this.page.locator('.quick-input-widget input').first();
    await input.waitFor();
    await input.fill('>Developer: Reload Window');
    const loaded = this.page.waitForEvent('load');
    await this.page.locator('.quick-input-widget .monaco-list-row', { hasText: 'Reload Window' }).first().click();
    await loaded;
    await this.showSessions();
  }

  /** Opens a repo in the list, to see its sessions. */
  async expand(repo: string): Promise<void> {
    await this.repos.filter({ hasText: repo }).first().click();
    // Otherwise the tooltip of the repo may cover its sessions.
    await this.page.mouse.move(700, 600);
  }

  /** All the text of the side bar. */
  sidebar(): Promise<string> {
    return this.page.locator('.sidebar').innerText();
  }

  session(title: string): Locator {
    return this.repos.filter({ hasText: title }).first();
  }

  openSession(title: string): Locator {
    return this.openSessions.filter({ hasText: title }).first();
  }

  /** Chooses in the menu of a session. */
  async choose(title: string, option: string): Promise<void> {
    await this.session(title).click({ button: 'right' });
    const item = this.page.locator('.monaco-menu .action-item', { hasText: option }).first();
    await item.waitFor();
    // VS Code ignores the clicks in a menu that has just opened.
    await until(`the menu closes after choosing "${option}"`, async () => {
      if (await item.isVisible()) await item.click({ timeout: 1000 });
      return !(await item.isVisible());
    });
  }

  /** The window that opens after doing something in this one. */
  async nextWindow(action: () => Promise<void>): Promise<VscodeWindow> {
    const [page] = await Promise.all([this.page.waitForEvent('popup'), action()]);
    const next = new VscodeWindow(page);
    await next.showSessions();
    return next;
  }

  /** Titles of the terminal tabs: VS Code also opens one to greet. */
  tabs(): Promise<string[]> {
    return this.page.locator('.tabs-container .terminal-tab .label-name').allInnerTexts();
  }

  tab(title: string): Locator {
    return this.page.locator('.tabs-container .terminal-tab', { hasText: title });
  }

  /** A button at the right of the tabs. */
  tabsButton(name: string): Locator {
    return this.page.locator('.editor-actions').getByLabel(name);
  }

  /** All the text of the panel, where normal terminals open. */
  panel(): Promise<string> {
    return this.page.locator('.part.panel').innerText();
  }

  /** Waits for this session to be the only one selected in the list of the open ones. */
  async expectSelected(title: string): Promise<void> {
    const selected = this.page.locator('.sidebar .pane').nth(0).locator('.monaco-list-row.selected');
    await until(`"${title}" is selected`, async () => {
      const rows = await selected.allInnerTexts();
      return rows.length === 1 && rows[0].includes(title);
    });
  }

  /** Whether what is typed goes to a terminal. */
  isTypingInTerminal(): Promise<boolean> {
    return this.page.locator('.xterm-helper-textarea:focus').count().then((count) => count === 1);
  }

  /** Waits for this number of tabs, and to see them in the list of open sessions with those of other windows. */
  async expectOpen(count: number, elsewhere = 0): Promise<void> {
    let seen = '';
    const check = async () => {
      const [tabs, sessions] = [await this.tabs(), await this.openSessions.allInnerTexts()];
      seen = `tabs: ${tabs.join(', ')}; sessions: ${sessions.join(', ').replace(/\s+/g, ' ')}`;
      return tabs.length === count && sessions.length === count + elsewhere;
    };
    await until(`${count} open sessions`, check).catch((error: Error) => {
      throw new Error(`${error.message}. Seen: ${seen}`);
    });
  }

  /** Presses a button of a notification. */
  async answer(message: string, button: string): Promise<void> {
    const toast = this.page.locator('.notifications-toasts .notification-list-item', { hasText: message });
    await toast.locator('.monaco-button', { hasText: button }).click();
  }

  /** Presses a button of a dialog. */
  async confirm(button: string): Promise<void> {
    await this.page.locator('.monaco-dialog-box .monaco-button', { hasText: button }).click();
  }

  private get repos(): Locator {
    return this.page.locator('.sidebar .pane').nth(1).locator('.monaco-list-row');
  }

  private get openSessions(): Locator {
    return this.page.locator('.sidebar .pane').nth(0).locator('.monaco-list-row');
  }

  /** The icon also hides the view, so it is only pressed if the view is not there. */
  private async showSessions(): Promise<void> {
    const icon = this.page.locator('.activitybar .action-item', {
      has: this.page.locator('a[aria-label*="Agent Session Manager"]'),
    });
    await icon.waitFor();
    if (!(await icon.getAttribute('class'))?.includes('checked')) await icon.click();
    await this.repos.first().waitFor();
  }
}

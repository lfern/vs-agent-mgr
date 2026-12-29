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

  session(title: string): Locator {
    return this.repos.filter({ hasText: title }).first();
  }

  openSession(title: string): Locator {
    return this.openSessions.filter({ hasText: title }).first();
  }

  /** Titles of the tabs, without the one that VS Code opens to greet. */
  async tabs(): Promise<string[]> {
    const titles = await this.page.locator('.tabs-container .tab .label-name').allInnerTexts();
    return titles.filter((title) => title !== 'Welcome');
  }

  /** Waits for this number of tabs and of sessions in the list of the open ones. */
  async expectOpen(count: number): Promise<void> {
    let seen = '';
    const check = async () => {
      const [tabs, sessions] = [await this.tabs(), await this.openSessions.allInnerTexts()];
      seen = `tabs: ${tabs.join(', ')}; sessions: ${sessions.join(', ').replace(/\s+/g, ' ')}`;
      return tabs.length === count && sessions.length === count;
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

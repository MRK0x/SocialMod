import { ParsedTabContext, parseTabContext } from './copy';

export interface ActiveTabSnapshot {
  tabId?: number;
  url?: string;
  context: ParsedTabContext;
}

const EMPTY_SNAPSHOT: ActiveTabSnapshot = {
  context: { kind: 'unsupported', supported: false, isInstagram: false },
};

/**
 * Tracks the active tab in the browser window hosting this Side Panel instance.
 * Listens to tab activation, URL/load updates, and window focus changes so the
 * header context chip, diagnostics polling, and page actions stay bound to the
 * right tab without re-querying blindly only on click.
 */
export class ActiveTabTracker {
  private windowId: number | undefined;
  private snapshot: ActiveTabSnapshot = EMPTY_SNAPSHOT;
  private listeners: Array<(snap: ActiveTabSnapshot) => void> = [];

  public async init(): Promise<ActiveTabSnapshot> {
    try {
      const win = await chrome.windows.getCurrent();
      this.windowId = win?.id;
    } catch {
      this.windowId = undefined;
    }

    await this.refresh();

    chrome.tabs.onActivated.addListener((activeInfo) => {
      if (this.windowId !== undefined && activeInfo.windowId !== this.windowId) return;
      void this.refresh();
    });

    chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
      if (this.windowId !== undefined && tab.windowId !== this.windowId) return;
      if (!tab.active) return;
      if (tabId === this.snapshot.tabId || changeInfo.status || changeInfo.url) {
        this.applyTab(tab);
      }
    });

    chrome.windows.onFocusChanged.addListener((focusedWindowId) => {
      if (focusedWindowId === chrome.windows.WINDOW_ID_NONE) return;
      if (this.windowId === undefined || focusedWindowId === this.windowId) {
        void this.refresh();
      }
    });

    return this.snapshot;
  }

  public get(): ActiveTabSnapshot {
    return this.snapshot;
  }

  public onChange(cb: (snap: ActiveTabSnapshot) => void): () => void {
    this.listeners.push(cb);
    return () => {
      this.listeners = this.listeners.filter((fn) => fn !== cb);
    };
  }

  public async refresh(): Promise<ActiveTabSnapshot> {
    try {
      const query: chrome.tabs.QueryInfo =
        this.windowId !== undefined ? { active: true, windowId: this.windowId } : { active: true, currentWindow: true };
      const [tab] = await chrome.tabs.query(query);
      this.applyTab(tab);
    } catch {
      this.applyTab(undefined);
    }
    return this.snapshot;
  }

  private applyTab(tab: chrome.tabs.Tab | undefined): void {
    const nextUrl = tab?.url || tab?.pendingUrl;
    const next: ActiveTabSnapshot = {
      tabId: tab?.id,
      url: nextUrl,
      context: parseTabContext(nextUrl),
    };
    const changed =
      next.tabId !== this.snapshot.tabId ||
      next.url !== this.snapshot.url ||
      next.context.kind !== this.snapshot.context.kind ||
      next.context.username !== this.snapshot.context.username;
    this.snapshot = next;
    if (changed) {
      for (const cb of this.listeners) {
        try {
          cb(this.snapshot);
        } catch {
          // Ignore listener error
        }
      }
    }
  }
}

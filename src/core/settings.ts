import { UserSettings, DEFAULT_SETTINGS } from '../types';

/**
 * chrome.storage.sync allows ~120 writes/minute. Hot values (volume while
 * dragging, speed) are written through a debounce so they never hit the quota;
 * the in-memory cache and listeners still update instantly.
 */
export class SettingsManager {
  private static cachedSettings: UserSettings = { ...DEFAULT_SETTINGS };
  private static listeners: Array<(settings: UserSettings) => void> = [];
  private static initialized = false;
  private static pendingWrite: Partial<UserSettings> = {};
  private static writeTimer: ReturnType<typeof setTimeout> | null = null;

  private static hasStorage(): boolean {
    return typeof chrome !== 'undefined' && !!chrome.storage && !!chrome.storage.sync;
  }

  public static async init(): Promise<UserSettings> {
    if (this.initialized) return this.cachedSettings;

    if (this.hasStorage()) {
      return new Promise((resolve) => {
        chrome.storage.sync.get(DEFAULT_SETTINGS as any, (items) => {
          const loaded = items as unknown as UserSettings;
          this.cachedSettings = {
            ...DEFAULT_SETTINGS,
            ...loaded,
            ai: { ...DEFAULT_SETTINGS.ai, ...(loaded.ai || {}) },
          };
          this.initialized = true;

          chrome.storage.onChanged.addListener((changes, area) => {
            if (area !== 'sync') return;
            for (const [key, change] of Object.entries(changes)) {
              // A key we are still about to write locally wins over an older echo
              if (key in this.pendingWrite) continue;
              const fallback = (DEFAULT_SETTINGS as any)[key];
              (this.cachedSettings as any)[key] = 'newValue' in change ? change.newValue : fallback;
            }
            this.notifyListeners();
          });

          resolve(this.cachedSettings);
        });
      });
    }

    this.initialized = true;
    return this.cachedSettings;
  }

  public static get(): UserSettings {
    return this.cachedSettings;
  }

  public static async set(newSettings: Partial<UserSettings>, opts: { debounceMs?: number } = {}): Promise<void> {
    this.cachedSettings = { ...this.cachedSettings, ...newSettings };
    this.notifyListeners();
    if (!this.hasStorage()) return;

    if (opts.debounceMs && opts.debounceMs > 0) {
      Object.assign(this.pendingWrite, newSettings);
      if (this.writeTimer) clearTimeout(this.writeTimer);
      this.writeTimer = setTimeout(() => this.flush(), opts.debounceMs);
      return;
    }

    try {
      await chrome.storage.sync.set(newSettings);
    } catch (err) {
      console.warn('[SocialMod] settings write failed:', err);
    }
  }

  private static async flush(): Promise<void> {
    this.writeTimer = null;
    const batch = this.pendingWrite;
    this.pendingWrite = {};
    if (Object.keys(batch).length === 0) return;
    try {
      await chrome.storage.sync.set(batch);
    } catch (err) {
      console.warn('[SocialMod] settings write failed:', err);
    }
  }

  public static onChange(callback: (settings: UserSettings) => void): () => void {
    this.listeners.push(callback);
    return () => {
      this.listeners = this.listeners.filter((cb) => cb !== callback);
    };
  }

  private static notifyListeners(): void {
    for (const listener of this.listeners) {
      try {
        listener(this.cachedSettings);
      } catch (err) {
        console.error('[SocialMod] Settings listener error:', err);
      }
    }
  }
}

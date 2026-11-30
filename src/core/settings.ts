import { UserSettings, DEFAULT_SETTINGS } from '../types';

function mergeSettings(raw?: Partial<UserSettings> | null): UserSettings {
  const s = (raw && typeof raw === 'object' ? raw : {}) as Partial<UserSettings>;
  const dp = DEFAULT_SETTINGS.policy;
  const sp = (s.policy && typeof s.policy === 'object' ? s.policy : {}) as Partial<UserSettings['policy']>;
  const de = DEFAULT_SETTINGS.extras;
  const se = (s.extras && typeof s.extras === 'object' ? s.extras : {}) as Partial<UserSettings['extras']>;
  const dr = DEFAULT_SETTINGS.radar;
  const sr = (s.radar && typeof s.radar === 'object' ? s.radar : {}) as Partial<UserSettings['radar']>;
  const dts = DEFAULT_SETTINGS.themeSchedule;
  const sts = (s.themeSchedule && typeof s.themeSchedule === 'object' ? s.themeSchedule : {}) as Partial<UserSettings['themeSchedule']>;
  const dte = DEFAULT_SETTINGS.themeExtras;
  const ste = (s.themeExtras && typeof s.themeExtras === 'object' ? s.themeExtras : {}) as Partial<UserSettings['themeExtras']>;

  return {
    ...DEFAULT_SETTINGS,
    ...s,
    themeSchedule: { ...dts, ...sts },
    themeExtras: { ...dte, ...ste },
    ai: { ...DEFAULT_SETTINGS.ai, ...(s.ai && typeof s.ai === 'object' ? s.ai : {}) },
    platforms: { ...DEFAULT_SETTINGS.platforms, ...(s.platforms && typeof s.platforms === 'object' ? s.platforms : {}) },
    policy: {
      music: { ...dp.music, ...(sp.music && typeof sp.music === 'object' ? sp.music : {}) },
      shield: { ...dp.shield, ...(sp.shield && typeof sp.shield === 'object' ? sp.shield : {}) },
      feed: { ...dp.feed, ...(sp.feed && typeof sp.feed === 'object' ? sp.feed : {}) },
    },
    extras: {
      ...de,
      ...se,
      reelsLock: { ...de.reelsLock, ...(se.reelsLock && typeof se.reelsLock === 'object' ? se.reelsLock : {}) },
      quietHours: { ...de.quietHours, ...(se.quietHours && typeof se.quietHours === 'object' ? se.quietHours : {}) },
    },
    radar: { ...dr, ...sr },
  };
}

/**
 * chrome.storage.sync allows ~120 writes/minute. Hot values (volume while
 * dragging, speed) are written through a debounce so they never hit the quota;
 * the in-memory cache and listeners still update instantly.
 */
export class SettingsManager {
  private static cachedSettings: UserSettings = mergeSettings(null);
  private static listeners: Array<(settings: UserSettings) => void> = [];
  private static initialized = false;
  private static initPromise: Promise<UserSettings> | null = null;
  private static pendingWrite: Partial<UserSettings> = {};
  private static writeTimer: ReturnType<typeof setTimeout> | null = null;

  private static hasStorage(): boolean {
    return typeof chrome !== 'undefined' && !!chrome.storage && !!chrome.storage.sync;
  }

  public static async init(): Promise<UserSettings> {
    if (this.initialized) return this.cachedSettings;
    if (this.initPromise) return this.initPromise;

    if (this.hasStorage()) {
      this.initPromise = new Promise((resolve) => {
        chrome.storage.sync.get(DEFAULT_SETTINGS as any, (items) => {
          void chrome.runtime?.lastError;
          this.cachedSettings = mergeSettings((items || {}) as Partial<UserSettings>);
          this.initialized = true;

          chrome.storage.onChanged.addListener((changes, area) => {
            if (area !== 'sync') return;
            const next: Record<string, unknown> = { ...this.cachedSettings };
            for (const [key, change] of Object.entries(changes)) {
              // A key we are still about to write locally wins over an older echo
              if (key in this.pendingWrite) continue;
              const fallback = (DEFAULT_SETTINGS as any)[key];
              next[key] = 'newValue' in change ? change.newValue : fallback;
            }
            this.cachedSettings = mergeSettings(next as Partial<UserSettings>);
            this.notifyListeners();
          });

          resolve(this.cachedSettings);
        });
      });
      return this.initPromise;
    }

    this.initialized = true;
    return this.cachedSettings;
  }

  public static get(): UserSettings {
    return this.cachedSettings;
  }

  public static async set(newSettings: Partial<UserSettings>, opts: { debounceMs?: number } = {}): Promise<void> {
    this.cachedSettings = mergeSettings({ ...this.cachedSettings, ...newSettings });
    this.notifyListeners();
    if (!this.hasStorage()) return;

    if (opts.debounceMs && opts.debounceMs > 0) {
      Object.assign(this.pendingWrite, newSettings);
      if (this.writeTimer) clearTimeout(this.writeTimer);
      this.writeTimer = setTimeout(() => this.flush(), opts.debounceMs);
      return;
    }

    // Immediate write supersedes any older debounced value for the same keys
    for (const k of Object.keys(newSettings)) delete (this.pendingWrite as any)[k];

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

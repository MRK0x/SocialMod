import { DEFAULT_SETTINGS, PolicySettings } from '../types';
import { SettingsManager } from '../core/settings';

/** Deep-merges stored policy with defaults so older synced data never yields undefined fields. */
export function mergePolicy(raw: Partial<PolicySettings> | undefined): PolicySettings {
  const d = DEFAULT_SETTINGS.policy;
  const r = (raw || {}) as Partial<PolicySettings>;
  const list = (v: unknown, fallback: string[]) => (Array.isArray(v) ? v.filter((x) => typeof x === 'string') : fallback);
  const feed = { ...d.feed, ...(r.feed || {}) };
  return {
    music: { ...d.music, ...(r.music || {}) },
    shield: {
      ...d.shield,
      ...(r.shield || {}),
      disabledSites: list((r.shield as any)?.disabledSites, []),
    },
    feed: {
      ...feed,
      blockedTopics: list(feed.blockedTopics, []),
      allowedTopics: list(feed.allowedTopics, []),
      blockedKeywords: list(feed.blockedKeywords, []),
      blockedAccounts: list(feed.blockedAccounts, []),
      trustedAccounts: list(feed.trustedAccounts, []),
    },
  };
}

export function currentPolicy(): PolicySettings {
  return mergePolicy(SettingsManager.get().policy);
}

/** True when any content rule (accounts/keywords/topics/scope) can change what is shown. */
export function hasContentRules(p: PolicySettings): boolean {
  const f = p.feed;
  return (
    f.exploreFilter &&
    (f.scope === 'whitelist' ||
      f.blockedTopics.length > 0 ||
      f.blockedKeywords.length > 0 ||
      f.blockedAccounts.length > 0 ||
      f.onlyFollowedReels)
  );
}

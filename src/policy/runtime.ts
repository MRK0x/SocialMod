import { SettingsManager } from '../core/settings';
import { Platform } from '../core/platform';
import { Diagnostics } from '../core/diagnostics';
import { PolicySettings } from '../types';
import { FeedControl } from '../modules/feed-control';
import { MusicFilter } from '../modules/music-filter';
import { ContentShield } from '../modules/content-shield';
import { ItemIndex } from './item-index';
import { currentPolicy, hasContentRules } from './settings';

/**
 * Starts/stops the policy modules for the current platform and keeps them in
 * sync with settings. Instagram gets everything; other platforms get the
 * content shield and in-video music detection (no API metadata there).
 */
export class PolicyRuntime {
  private static lastJson = '';

  public static init(): void {
    const isIG = Platform.isInstagram();
    if (isIG) ItemIndex.init();
    this.apply(true);
    SettingsManager.onChange(() => this.apply(false));
  }

  private static apply(force: boolean): void {
    const p = currentPolicy();
    const json = JSON.stringify(p);
    // onChange fires for every setting (volume, speed...): only react to policy edits
    if (!force && json === this.lastJson) return;
    this.lastJson = json;

    try {
      this.applyModules(p);
    } catch (err) {
      Diagnostics.error('PolicyRuntime', err);
    }
  }

  private static applyModules(p: PolicySettings): void {
    const isIG = Platform.isInstagram();

    if (isIG) {
      const needFeed =
        p.feed.followingOnly ||
        hasContentRules(p) ||
        p.feed.blockedAccounts.length > 0 ||
        (p.music.enabled && p.music.action !== 'mute');
      if (needFeed) {
        FeedControl.start();
        FeedControl.refresh();
      } else {
        FeedControl.stop();
      }
    }

    if (p.music.enabled && (isIG || p.music.inVideo)) MusicFilter.start();
    else MusicFilter.stop();

    if (p.shield.mode !== 'off') {
      ContentShield.start();
      ContentShield.refresh();
    } else {
      ContentShield.stop();
    }
  }
}

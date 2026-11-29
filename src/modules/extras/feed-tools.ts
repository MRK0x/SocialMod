import { SettingsManager } from '../../core/settings';
import { Platform } from '../../core/platform';
import { extras } from './feed/common';
import { DataHub } from './feed/data-hub';
import { ConfirmGuard } from './feed/confirm-guard';
import { HoldSpeed } from './feed/hold-speed';
import { InlineInsights } from './feed/inline-insights';
import { StoryExpiry } from './feed/story-expiry';
import { ProfileTools } from './feed/profile-tools';
import { CommentTools } from './feed/comment-tools';

interface Tool {
  start(): void;
  stop(): void;
}

/**
 * Feed & profile tools ported from Beegram (Instagram only). Each tool runs
 * behind its own settings.extras flag and fully cleans up when switched off.
 */
export class FeedTools {
  private static started = false;

  public static init(): void {
    if (this.started || !Platform.isInstagram()) return;
    this.started = true;
    DataHub.init();

    const tools: Array<[Tool, () => boolean]> = [
      [ConfirmGuard, () => { const x = extras(); return x.confirmLike || x.confirmFollow || x.confirmCall; }],
      [HoldSpeed, () => extras().holdToSpeed],
      [InlineInsights, () => extras().inlineInsights],
      [StoryExpiry, () => extras().storyExpiryBadge],
      [ProfileTools, () => extras().profileTools],
      [CommentTools, () => extras().commentTools],
    ];

    const apply = () => {
      for (const [tool, enabled] of tools) {
        try {
          if (enabled()) tool.start();
          else tool.stop();
        } catch (err) {
          console.warn('[SocialMod] feed tool error:', err);
        }
      }
    };
    apply();
    SettingsManager.onChange(apply);
  }
}

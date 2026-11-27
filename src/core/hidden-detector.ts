import { TaggedUser } from '../types';

export class HiddenDetector {
  /**
   * Assesses whether a sticker / mention is visually obscured or placed off-canvas
   */
  public static evaluateMention(raw: {
    user: any;
    x?: number;
    y?: number;
    width?: number;
    height?: number;
    rotation?: number;
  }): TaggedUser {
    const user = raw.user || {};
    const x = typeof raw.x === 'number' ? raw.x : undefined;
    const y = typeof raw.y === 'number' ? raw.y : undefined;
    const width = typeof raw.width === 'number' ? raw.width : undefined;
    const height = typeof raw.height === 'number' ? raw.height : undefined;

    let isHidden = false;
    let hiddenReason: string | undefined = undefined;

    // Check if coordinate is off-canvas (Instagram normalized 0..1 scale)
    if (x !== undefined && y !== undefined) {
      if (x < 0.03 || x > 0.97 || y < 0.03 || y > 0.97) {
        isHidden = true;
        hiddenReason = 'خارج إطار الشاشة (Off-screen)';
      }
    }

    // Check if scaled down to microscopic size (invisible to human eye)
    if (!isHidden && width !== undefined && height !== undefined) {
      if (width < 0.04 || height < 0.02) {
        isHidden = true;
        hiddenReason = 'حجم مجهري مصغّر (Microscopic size)';
      }
    }

    return {
      pk: String(user.pk || user.id || ''),
      username: user.username || 'unknown',
      fullName: user.full_name || '',
      profilePicUrl: user.profile_pic_url,
      x,
      y,
      width,
      height,
      isHidden,
      hiddenReason,
    };
  }

  public static evaluatePostUsertag(rawTag: any): TaggedUser {
    const user = rawTag.user || {};
    const pos = rawTag.position || [];
    const x = Array.isArray(pos) ? pos[0] : undefined;
    const y = Array.isArray(pos) ? pos[1] : undefined;

    let isHidden = false;
    let hiddenReason: string | undefined = undefined;

    if (x !== undefined && y !== undefined) {
      if (x < 0.02 || x > 0.98 || y < 0.02 || y > 0.98) {
        isHidden = true;
        hiddenReason = 'تاق خارج حدود الصورة';
      }
    }

    return {
      pk: String(user.pk || user.id || ''),
      username: user.username || 'unknown',
      fullName: user.full_name || '',
      profilePicUrl: user.profile_pic_url,
      x,
      y,
      isHidden,
      hiddenReason,
    };
  }
}

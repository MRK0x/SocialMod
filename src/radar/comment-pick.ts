import type { RadarCommentStyle } from '../types';
import type { RadarReport } from './types';

/**
 * Pure comment selector shared between the content-script runtime and the Side Panel.
 */
export function pickCommentForStyle(report: RadarReport, style: RadarCommentStyle): string {
  switch (style) {
    case 'info':
      return report.comments.info || report.comments.auto;
    case 'funny':
      return report.comments.funny || report.comments.auto;
    case 'question':
      return report.comments.question || report.comments.auto;
    case 'auto':
    default:
      return report.comments.auto;
  }
}

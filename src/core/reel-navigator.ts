/**
 * Moves from the current Reel to the next one.
 *
 * Instagram's /reels/ feed scrolls inside an inner snap container, not the
 * window, so window.scrollBy() does nothing there. We find the real scroll
 * container of the video and scroll it to the next item. When a single Reel is
 * open (/reel/{code}, usually a modal from a profile grid), we click "Next".
 */
export class ReelNavigator {
  private static lastAdvanceAt = 0;

  /** Auto-advance only makes sense on Reels surfaces, never in the home feed or stories. */
  public static isReelsContext(): boolean {
    return /^\/reels?(\/|$)/.test(location.pathname);
  }

  public static goToNext(video: HTMLVideoElement): boolean {
    const now = Date.now();
    if (now - this.lastAdvanceAt < 1200) return false; // ended + timeupdate may both fire
    this.lastAdvanceAt = now;

    const inModal = !!video.closest('[role="dialog"]') || !/^\/reels(\/|$)/.test(location.pathname);

    if (inModal) {
      return this.clickNextButton(video) || this.scrollContainerToNext(video) || this.scrollWindow();
    }
    return this.scrollContainerToNext(video) || this.clickNextButton(video) || this.scrollWindow();
  }

  private static findScrollContainer(el: HTMLElement): HTMLElement | null {
    let curr: HTMLElement | null = el.parentElement;
    while (curr && curr !== document.body && curr !== document.documentElement) {
      const style = getComputedStyle(curr);
      if (/(auto|scroll)/.test(style.overflowY) && curr.scrollHeight > curr.clientHeight + 10) {
        return curr;
      }
      curr = curr.parentElement;
    }
    return null;
  }

  private static scrollContainerToNext(video: HTMLVideoElement): boolean {
    const container = this.findScrollContainer(video);
    if (!container) return false;

    const containerRect = container.getBoundingClientRect();
    const videoRect = video.getBoundingClientRect();

    // Walk up to the item whose next sibling sits fully below the current Reel
    let item: HTMLElement | null = video;
    while (item && item !== container) {
      const next = item.nextElementSibling as HTMLElement | null;
      if (next) {
        const nextRect = next.getBoundingClientRect();
        if (nextRect.height >= videoRect.height * 0.5 && nextRect.top >= videoRect.bottom - 4) {
          container.scrollTo({
            top: container.scrollTop + (nextRect.top - containerRect.top),
            behavior: 'smooth',
          });
          return true;
        }
      }
      item = item.parentElement;
    }

    // No sibling found: scroll one page, scroll-snap settles on the next Reel
    const roomLeft = container.scrollHeight - container.scrollTop - container.clientHeight;
    if (roomLeft <= 4) return false;
    container.scrollBy({ top: container.clientHeight, behavior: 'smooth' });
    return true;
  }

  private static clickNextButton(video: HTMLVideoElement): boolean {
    const scope: ParentNode = video.closest('[role="dialog"]') || document;
    const labelRe = /^(next|التالي|navigate to next|go to next)/i;
    const candidates = scope.querySelectorAll<HTMLElement>('button, [role="button"], svg[aria-label]');

    for (const el of candidates) {
      const label = el.getAttribute('aria-label') || el.querySelector('svg[aria-label]')?.getAttribute('aria-label') || '';
      if (!labelRe.test(label.trim())) continue;
      const target = (el.closest('button, [role="button"]') as HTMLElement | null) || el;
      const rect = target.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) continue;
      target.click();
      return true;
    }
    return false;
  }

  private static scrollWindow(): boolean {
    const roomLeft = document.documentElement.scrollHeight - window.scrollY - window.innerHeight;
    if (roomLeft <= 4) return false;
    window.scrollBy({ top: window.innerHeight * 0.85, behavior: 'smooth' });
    return true;
  }
}

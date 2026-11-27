/** Small pure helpers for Focus tools (no DOM). */

/** "HH:MM" -> minutes since midnight, or null when malformed. */
export function parseHM(value: string): number | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(value || '').trim());
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h > 23 || min > 59) return null;
  return h * 60 + min;
}

/** True when `now` is inside [from, to). Windows crossing midnight (23:00-07:00) are handled. */
export function inWindow(now: Date, from: string, to: string): boolean {
  const a = parseHM(from);
  const b = parseHM(to);
  if (a === null || b === null || a === b) return false;
  const t = now.getHours() * 60 + now.getMinutes();
  return a < b ? t >= a && t < b : t >= a || t < b;
}

/** SHA-256 hex of a string (used for the Reels passcode; never stored in clear). */
export async function sha256Hex(text: string): Promise<string> {
  const data = new TextEncoder().encode(text);
  const digest = await crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

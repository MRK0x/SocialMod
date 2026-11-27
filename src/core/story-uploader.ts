import { STORY_UPLOAD_MARKER } from '../types';
import type { StoryMention } from '../ui/story-editor/model';

/**
 * Posts a Story to the signed-in user's own account through the same upload
 * endpoints Instagram's mobile web uses. Every request carries
 * STORY_UPLOAD_MARKER so the background gives it (and only it) a mobile UA.
 */

export type FitMode = 'fill' | 'fit';

export type UploadStage = 'preparing' | 'uploading' | 'processing' | 'publishing' | 'done';

export interface UploadProgress {
  stage: UploadStage;
  /** 0-100, only meaningful while uploading */
  percent?: number;
}

export interface StoryUploadOptions {
  closeFriends: boolean;
  fitMode?: FitMode;
  /** Clickable @mentions (experimental on web) */
  mentions?: StoryMention[];
  /** Tappable sticker metadata (polls, questions, hashtags, locations, links...), from the editor */
  stickerFields?: Record<string, string>;
  /** Extra configure fields (music metadata) */
  extraFields?: Record<string, string>;
  onProgress?: (p: UploadProgress) => void;
}

export interface PlaceResult {
  /** Id used by location stickers (Facebook place id when known, else Instagram pk) */
  id: string;
  name: string;
  address: string;
}

export interface MusicTrack {
  audioAssetId: string;
  audioClusterId: string;
  canonicalId?: string;
  title: string;
  artist: string;
  coverUrl?: string;
  /** Progressive download URL of the track audio */
  audioUrl: string;
  durationMs: number;
  highlightMs: number;
}

export interface VideoInfo {
  width: number;
  height: number;
  duration: number;
}

const STORY_W = 1080;
const STORY_H = 1920;
const MAX_VIDEO_SECONDS = 60;
const MOBILE_WEB_APP_ID = '1217981644879628';

interface MusicProbe { path: string; method: 'GET' | 'POST'; fields: Record<string, string>; }

export class StoryUploadError extends Error {
  /** True when the request carried clickable mentions, so the UI can offer a retry without them */
  public withMentions = false;
  /** True when the request carried any tappable-sticker metadata */
  public withStickers = false;
}

export class StoryUploader {
  public static readonly MAX_VIDEO_SECONDS = MAX_VIDEO_SECONDS;

  public static isImage(file: File): boolean {
    return /^image\/(jpeg|png|webp|gif|bmp)$/i.test(file.type);
  }

  public static isVideo(file: File): boolean {
    return /^video\/(mp4|quicktime)$/i.test(file.type);
  }

  // ───────────────────────── request plumbing ─────────────────────────

  private static withMarker(path: string): string {
    return path + (path.includes('?') ? '&' : '?') + STORY_UPLOAD_MARKER;
  }

  private static readCookie(name: string): string {
    const m = document.cookie.match(new RegExp(`(?:^|;\\s*)${name}=([^;]+)`));
    return m ? decodeURIComponent(m[1]) : '';
  }

  private static baseHeaders(): Record<string, string> {
    let claim = '0';
    try {
      claim = sessionStorage.getItem('www-claim-v2') || '0';
    } catch {
      // Ignored
    }
    const csrf = this.readCookie('csrftoken');
    if (!csrf) throw new StoryUploadError('Not signed in to Instagram (missing csrftoken).');
    return {
      'X-CSRFToken': csrf,
      'X-IG-App-ID': MOBILE_WEB_APP_ID,
      'X-IG-WWW-Claim': claim,
      'X-Requested-With': 'XMLHttpRequest',
      'X-ASBD-ID': '129477',
    };
  }

  private static parseJson(text: string): any {
    try {
      return JSON.parse(text);
    } catch {
      return null;
    }
  }

  private static serverMessage(json: any, status: number, raw: string): string {
    const msg = json?.message || json?.feedback_message || json?.error_type;
    if (msg) return String(msg);
    return `HTTP ${status}${raw ? `: ${raw.slice(0, 200)}` : ''}`;
  }

  /** Raw binary upload via XHR so progress can be reported. */
  private static uploadBinary(
    path: string,
    body: Blob,
    headers: Record<string, string>,
    onPercent?: (pct: number) => void
  ): Promise<any> {
    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open('POST', this.withMarker(path), true);
      xhr.withCredentials = true;
      for (const [k, v] of Object.entries(headers)) xhr.setRequestHeader(k, v);
      xhr.upload.onprogress = (e) => {
        if (e.lengthComputable && onPercent) onPercent(Math.round((e.loaded / e.total) * 100));
      };
      xhr.onerror = () => reject(new StoryUploadError('Network error during upload.'));
      xhr.onload = () => {
        const json = this.parseJson(xhr.responseText);
        if (xhr.status >= 200 && xhr.status < 300 && json?.status === 'ok') {
          resolve(json);
        } else {
          reject(new StoryUploadError(this.serverMessage(json, xhr.status, xhr.responseText)));
        }
      };
      xhr.send(body);
    });
  }

  private static async postForm(path: string, fields: Record<string, string>): Promise<{ status: number; json: any; raw: string }> {
    const res = await fetch(this.withMarker(path), {
      method: 'POST',
      credentials: 'include',
      headers: { ...this.baseHeaders(), 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams(fields).toString(),
    });
    const raw = await res.text();
    return { status: res.status, json: this.parseJson(raw), raw };
  }

  /** configure_to_story with a one-time fallback to the legacy /create/ path on 404. */
  private static async configure(query: string, fields: Record<string, string>): Promise<{ status: number; json: any; raw: string }> {
    let r = await this.postForm(`/api/v1/media/configure_to_story/${query}`, fields);
    if (r.status === 404) {
      r = await this.postForm(`/create/configure_to_story/${query}`, fields);
    }
    return r;
  }

  private static assertOk(r: { status: number; json: any; raw: string }): any {
    if (r.status >= 200 && r.status < 300 && r.json?.status === 'ok') return r.json;
    throw new StoryUploadError(this.serverMessage(r.json, r.status, r.raw));
  }

  /**
   * reel_mentions follows the private-API convention: centre x/y and width/height
   * as fractions of the frame, rotation in degrees. Unverified on mobile web.
   */
  private static mentionFields(mentions?: StoryMention[]): Record<string, string> {
    if (!mentions || mentions.length === 0) return {};
    return {
      reel_mentions: JSON.stringify(
        mentions.map((m) => ({
          x: m.x,
          y: m.y,
          z: 0,
          width: m.width,
          height: m.height,
          rotation: m.rotation,
          type: 'mention',
          user_id: m.user_id,
          is_sticker: true,
          display_type: 'mention_username',
        }))
      ),
    };
  }

  private static tagError(err: unknown, opts: StoryUploadOptions): never {
    const e = err instanceof StoryUploadError ? err : new StoryUploadError(err instanceof Error ? err.message : String(err));
    e.withMentions = !!opts.mentions && opts.mentions.length > 0;
    e.withStickers = e.withMentions || Object.keys(opts.stickerFields || {}).length > 0;
    throw e;
  }

  /** All metadata fields that ride on configure_to_story for this post. */
  private static metadataFields(opts: StoryUploadOptions): Record<string, string> {
    return { ...this.mentionFields(opts.mentions), ...(opts.stickerFields || {}), ...(opts.extraFields || {}) };
  }

  // ───────────────────────── lookups for stickers ─────────────────────────

  private static webHeaders(appId = '936619743392459'): Record<string, string> {
    return { 'X-IG-App-ID': appId, 'X-Requested-With': 'XMLHttpRequest', 'X-ASBD-ID': '129477' };
  }

  /** Place search for the location sticker. Tries the web topsearch, then fbsearch. */
  public static async searchLocations(query: string): Promise<PlaceResult[]> {
    const q = query.trim();
    if (!q) return [];
    const parse = (places: any[]): PlaceResult[] =>
      places
        .map((p) => p?.place || p)
        .map((p) => {
          const loc = p?.location || p;
          const id = loc?.facebook_places_id || loc?.external_id || loc?.pk || loc?.id;
          return id
            ? {
                id: String(id),
                name: String(loc.name || p.title || ''),
                address: String(p.subtitle || loc.address || loc.city || ''),
              }
            : null;
        })
        .filter((x: PlaceResult | null): x is PlaceResult => !!x && !!x.name)
        .slice(0, 12);

    try {
      const res = await fetch(`/web/search/topsearch/?context=place&query=${encodeURIComponent(q)}`, {
        credentials: 'include',
        headers: this.webHeaders(),
      });
      const json = this.parseJson(await res.text());
      const out = parse(json?.places || []);
      if (out.length) return out;
    } catch {
      // try the next endpoint
    }
    const res = await fetch(`/api/v1/fbsearch/places/?query=${encodeURIComponent(q)}&count=12`, {
      credentials: 'include',
      headers: this.webHeaders(),
    });
    const raw = await res.text();
    const json = this.parseJson(raw);
    if (!res.ok) throw new StoryUploadError(this.serverMessage(json, res.status, raw));
    return parse(json?.items || json?.places || []);
  }

  /** Best-effort check the app does before attaching a link sticker; failures are not fatal. */
  public static async validateLink(url: string): Promise<void> {
    try {
      await this.postForm('/api/v1/media/validate_reel_url/', { url });
    } catch {
      // the configure call will report a real problem
    }
  }

  /** Stable, app-style device identity for private-API GET endpoints (persisted). */
  private static deviceCtx(): { uuid: string; androidId: string } {
    const KEY = '__instamod_devctx__';
    try {
      const cached = localStorage.getItem(KEY);
      if (cached) return JSON.parse(cached);
    } catch {
      // ignored
    }
    const uuid = this.uuid();
    const androidId = 'android-' + Array.from(crypto.getRandomValues(new Uint8Array(8))).map((b) => ('0' + b.toString(16)).slice(-2)).join('');
    const ctx = { uuid, androidId };
    try {
      localStorage.setItem(KEY, JSON.stringify(ctx));
    } catch {
      // ignored
    }
    return ctx;
  }

  private static uuid(): string {
    return crypto.randomUUID();
  }

  /**
   * EXPERIMENTAL: Instagram's music catalogue through the app endpoint
   * music/search_v2/, called with the web session. If Instagram refuses it from
   * the web, the server's own message is thrown so the UI can show it as-is.
   */
  // Shared probe shape so GET/POST literals widen to Record<string,string>
  // (declared as a static-adjacent type via satisfies below)
  /** Instagram app id (Android) + mobile-web ids tried in order. */
  private static readonly MUSIC_APP_IDS = ['567067343352427', '936619743392459', MOBILE_WEB_APP_ID, '124024574287414'];
  private static readonly MUSIC_HOSTS = ['https://i.instagram.com', 'https://www.instagram.com', 'https://b.i.instagram.com'];
  private static musicWinner = '';
  private static lastGqlSample = '';

  /** Route an Instagram API call through the background (host_permissions bypass CORS). */
  private static async igApi(
    url: string,
    opts: { method?: 'GET' | 'POST'; body?: string; appId: string }
  ): Promise<{ ok: boolean; status: number; json: any; text: string }> {
    const dev = this.deviceCtx();
    const headers: Record<string, string> = {
      ...this.baseHeaders(),
      'X-IG-App-ID': opts.appId,
      'X-IG-Device-ID': dev.uuid,
      'X-IG-Android-ID': dev.androidId,
      'X-IG-Capabilities': '3brTv10=',
      'X-IG-Connection-Type': 'WIFI',
    };
    if (opts.method === 'POST') headers['Content-Type'] = 'application/x-www-form-urlencoded';
    const res = await chrome.runtime.sendMessage({ action: 'IG_API', url, method: opts.method || 'GET', headers, body: opts.body });
    const text: string = res?.text || '';
    return { ok: !!res?.ok, status: res?.status || 0, json: this.parseJson(text), text };
  }

  /** App-style identity params most private-API GET endpoints require. */
  private static deviceParams(): Record<string, string> {
    const dev = this.deviceCtx();
    return { _uuid: dev.uuid, _uid: this.readCookie('ds_user_id'), _csrftoken: this.readCookie('csrftoken') };
  }

  // GraphQL operations recovered from the Instagram app schema (static analysis).
  private static readonly GQL_NULLSTATE = '34553912718130829071253560939';
  private static readonly GQL_SUGGEST = '233829328915418418000660232882';
  private static readonly GQL_PRODUCTS = ['story_camera_music_overlay_post_capture', 'story', 'clips_v2', 'reels'];

  /** Try the app's GraphQL audio queries from the web session (doc_id + cookies). */
  private static async graphqlMusic(docId: string, friendly: string, extraVars: Record<string, unknown>): Promise<MusicTrack[]> {
    const browse = this.uuid();
    for (const product of this.GQL_PRODUCTS) {
      const variables = JSON.stringify({ browse_session_id: browse, product, ...extraVars });
      const body = new URLSearchParams({ doc_id: docId, variables, server_timestamps: 'true' }).toString();
      for (const host of ['https://www.instagram.com', 'https://i.instagram.com']) {
        try {
          const headers: Record<string, string> = {
            ...this.baseHeaders(),
            'X-IG-App-ID': '936619743392459',
            'X-FB-Friendly-Name': friendly,
            'Content-Type': 'application/x-www-form-urlencoded',
          };
          const res = await chrome.runtime.sendMessage({ action: 'IG_API', url: `${host}/graphql/query`, method: 'POST', headers, body });
          const json = this.parseJson(res?.text || '');
          if (res?.ok && json) {
            if (json.errors) {
              this.lastGqlSample = `[gql ${friendly} err] ` + JSON.stringify(json.errors).slice(0, 200);
            } else {
              const tracks = this.extractTracks(json);
              if (tracks.length) {
                console.info(`[InstaMod] music via GraphQL ${friendly} @ ${host}`);
                return tracks;
              }
              this.lastGqlSample = `[gql ${friendly} ${host.replace('https://', '')}] ` + (res.text || '').replace(/\s+/g, ' ').slice(0, 300);
            }
          } else if (res) {
            this.lastGqlSample = `[gql ${friendly} ${res.status}] ` + (res.text || '').replace(/\s+/g, ' ').slice(0, 200);
          }
        } catch {
          // try next
        }
        await new Promise((r) => setTimeout(r, 200));
      }
    }
    return [];
  }

  /** Default music list (no query), like the phone's music browser null-state. */
  public static async browseMusic(): Promise<MusicTrack[]> {
    // eslint-disable-next-line @typescript-eslint/no-use-before-define
    const browse = this.uuid();
    const paths = ['/api/v1/music/stories_audio_browser/', '/api/v1/music/trending/', '/api/v1/music/browse/'];
    const probes: MusicProbe[] = paths.flatMap((path) => [
        { path, method: 'GET' as const, fields: { browse_session_id: browse, product: 'story_camera_music_overlay_post_capture' } },
        { path, method: 'POST' as const, fields: { browse_session_id: browse, product: 'story_camera_music_overlay_post_capture' } },
    ]);
    return this.runMusicProbes(probes);
  }

  public static async searchMusic(query: string): Promise<MusicTrack[]> {
    const q = query.trim();
    if (!q) return this.browseMusic();
    const viaGql = await this.graphqlMusic(this.GQL_SUGGEST, 'IGAudioSearchSuggestionsQuery', { query: q, keyword: q });
    if (viaGql.length) return viaGql;
    const browse = this.uuid();
    const search = this.uuid();
    const probes: MusicProbe[] = [
      { path: '/api/v1/music/audio_global_search/', method: 'GET' as const, fields: { query: q, browse_session_id: browse, search_session_id: search } },
      { path: '/api/v1/music/audio_global_search/', method: 'POST' as const, fields: { query: q, browse_session_id: browse, search_session_id: search } },
      { path: '/api/v1/music/search/', method: 'POST' as const, fields: { q, product: 'story_camera_music_overlay_post_capture', browse_session_id: browse, search_session_id: search } },
      { path: '/api/v1/music/search_v2/', method: 'POST' as const, fields: { q, product: 'story_camera_music_overlay_post_capture', browse_session_id: browse, search_session_id: search, from_typeahead: 'false' } },
    ];
    return this.runMusicProbes(probes);
  }

  /** Tries host x appId x endpoint combinations, remembers the first that returns tracks. */
  private static async runMusicProbes(
    probes: Array<{ path: string; method: 'GET' | 'POST'; fields: Record<string, string> }>
  ): Promise<MusicTrack[]> {
    const combos: Array<{ host: string; appId: string; probe: (typeof probes)[number]; id: string }> = [];
    for (const probe of probes)
      for (const host of this.MUSIC_HOSTS)
        for (const appId of this.MUSIC_APP_IDS)
          combos.push({ host, appId, probe, id: `${host}|${appId}|${probe.path}|${probe.method}` });
    // The remembered winner first
    combos.sort((a, b) => Number(b.id === this.musicWinner) - Number(a.id === this.musicWinner));

    const attempts: string[] = [];
    const samples: string[] = [];
    const dead = new Set<string>();
    for (const { host, appId, probe, id } of combos) {
      const deadKey = `${host}|${probe.path}`;
      if (dead.has(deadKey)) continue; // 404 for one app id on a host+path: skip its other app ids
      try {
        const qs = new URLSearchParams({ ...this.deviceParams(), ...probe.fields }).toString();
        const marked = this.withMarker(`${probe.path}${probe.method === 'GET' ? `?${qs}` : ''}`);
        const url = `${host}${marked}`;
        const r = await this.igApi(url, { method: probe.method, body: probe.method === 'POST' ? qs : undefined, appId });
        if (r.ok && r.json) {
          const tracks = this.extractTracks(r.json);
          if (tracks.length) {
            this.musicWinner = id;
            console.info(`[InstaMod] music works: ${id}`);
            return tracks;
          }
          samples.push(`[${host.replace('https://www.', '').replace('https://', '')} ${appId.slice(0, 4)} ${probe.method}] ` + r.text.replace(/\s+/g, ' ').slice(0, 320));
          attempts.push(`${host.replace('https://', '')}${probe.path} ${appId.slice(0, 4)}: 200 no-tracks`);
        } else {
          attempts.push(`${host.replace('https://', '')}${probe.path} ${appId.slice(0, 4)}: ${r.status}`);
          if (r.status === 404) dead.add(deadKey);
        }
      } catch (err: any) {
        attempts.push(`${probe.path}: ${String(err?.message || err).slice(0, 30)}`);
      }
      await new Promise((res) => setTimeout(res, 250));
    }
    if (StoryUploader.lastGqlSample || samples.length) {
      throw new StoryUploadError(`No tracks parsed. GraphQL: ${StoryUploader.lastGqlSample || 'n/a'} || REST: ${samples[0] || 'n/a'}`);
    }
    throw new StoryUploadError(`Instagram music is not reachable from the browser. Tried: ${attempts.slice(0, 10).join(' | ')}`);
  }

  private static extractTracks(json: any): MusicTrack[] {
    const out: MusicTrack[] = [];
    const seen = new Set<string>();
    const visit = (node: any, depth: number) => {
      if (!node || typeof node !== 'object' || depth > 8 || out.length >= 30) return;
      if (Array.isArray(node)) return node.forEach((n) => visit(n, depth + 1));
      const audioUrl = node.progressive_download_url || node.fast_start_progressive_download_url;
      const assetId = node.audio_asset_id || node.id;
      if (audioUrl && assetId && node.audio_cluster_id && node.title) {
        const key = String(assetId);
        if (!seen.has(key)) {
          seen.add(key);
          out.push({
            audioAssetId: key,
            audioClusterId: String(node.audio_cluster_id),
            canonicalId: node.music_canonical_id ? String(node.music_canonical_id) : undefined,
            title: String(node.title),
            artist: String(node.display_artist || node.artist?.name || ''),
            coverUrl: node.cover_artwork_thumbnail_uri || node.cover_artwork_uri,
            audioUrl: String(audioUrl),
            durationMs: Number(node.duration_in_ms) || 30000,
            highlightMs: Number((node.highlight_start_times_in_ms || [])[0]) || 0,
          });
        }
        return;
      }
      for (const v of Object.values(node)) visit(v, depth + 1);
    };
    visit(json, 0);
    return out;
  }

  /**
   * Music metadata for configure_to_story (instagrapi story_music_extra_data):
   * the track itself is burned into the uploaded video by the recorder.
   */
  public static musicFields(
    track: MusicTrack,
    startMs: number,
    overlapMs: number,
    originalVolume: number,
    musicVolume: number
  ): Record<string, string> {
    const overlayUuid = this.uuid();
    const musicParams: Record<string, unknown> = {
      audio_asset_id: track.audioAssetId,
      audio_cluster_id: track.audioClusterId,
      audio_asset_start_time_in_ms: Math.round(startMs),
      overlap_duration_in_ms: Math.round(overlapMs),
      product: 'story_camera_music_overlay_post_capture',
      song_name: track.title,
      artist_name: track.artist,
      alacorn_session_id: 'null',
    };
    if (track.canonicalId) musicParams.music_canonical_id = track.canonicalId;
    return {
      music_params: JSON.stringify(musicParams),
      music_burnin_params: JSON.stringify({ asset_fbid: track.audioAssetId, offset_ms: Math.round(startMs) }),
      audio_muted: 'false',
      has_original_sound: originalVolume === 0 ? '0' : '1',
      edits: JSON.stringify({
        audio_state_edits: {
          has_music_sticker: true,
          is_music_burned_into_video: true,
          is_video_muted: false,
          did_user_mute_audio: false,
          force_play_video_audio: true,
        },
        media_audio_overlay_info: {
          audio_mix_burned_in: true,
          video_volume: originalVolume,
          media_audio_overlays: [
            {
              audio_asset_id: track.audioAssetId,
              audio_overlay_uuid: overlayUuid,
              audio_volume: musicVolume,
              seek_time_ms: Math.round(startMs),
              start_at_time_ms: 0,
              audio_duration_ms: Math.round(overlapMs),
              media_audio_overlay_type: 'audio_track',
            },
          ],
        },
      }),
    };
  }

  private static baseConfigureFields(uploadId: string, closeFriends: boolean): Record<string, string> {
    const fields: Record<string, string> = {
      source_type: '4',
      upload_id: uploadId,
      caption: '',
      configure_mode: '1',
      share_to_facebook: '',
      share_to_fb_destination_id: '',
      share_to_fb_destination_type: 'USER',
    };
    if (closeFriends) fields.audience = 'besties';
    return fields;
  }

  /** Resolves @username to an Instagram user id (desktop web app id, same-origin). */
  public static async resolveUserId(username: string): Promise<{ id: string; username: string; picUrl?: string }> {
    const name = username.trim().replace(/^@/, '');
    if (!/^[A-Za-z0-9._]{1,30}$/.test(name)) throw new StoryUploadError('Invalid username.');
    const res = await fetch(`/api/v1/users/web_profile_info/?username=${encodeURIComponent(name)}`, {
      credentials: 'include',
      headers: { 'X-IG-App-ID': '936619743392459', 'X-Requested-With': 'XMLHttpRequest' },
    });
    const json = this.parseJson(await res.text());
    const user = json?.data?.user;
    if (!res.ok || !user?.id) throw new StoryUploadError('User not found.');
    return { id: String(user.id), username: user.username || name, picUrl: user.profile_pic_url };
  }

  /** The signed-in user's avatar for the preview header, best effort. */
  public static async currentUserAvatar(): Promise<{ username: string; picUrl?: string } | null> {
    const ds = this.readCookie('ds_user_id');
    if (!ds) return null;
    try {
      const res = await fetch(`/api/v1/users/${encodeURIComponent(ds)}/info/`, {
        credentials: 'include',
        headers: { 'X-IG-App-ID': '936619743392459', 'X-Requested-With': 'XMLHttpRequest' },
      });
      const user = this.parseJson(await res.text())?.user;
      return user ? { username: user.username, picUrl: user.profile_pic_url } : null;
    } catch {
      return null;
    }
  }

  // ───────────────────────── media preparation ─────────────────────────

  /** Draws an image into a 1080x1920 story frame. Used for both preview and upload. */
  public static drawStoryFrame(
    ctx: CanvasRenderingContext2D,
    source: CanvasImageSource,
    srcW: number,
    srcH: number,
    mode: FitMode,
    outW = STORY_W,
    outH = STORY_H
  ): void {
    ctx.save();
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, outW, outH);

    const cover = Math.max(outW / srcW, outH / srcH);
    const cw = srcW * cover;
    const ch = srcH * cover;

    if (mode === 'fill') {
      ctx.drawImage(source, (outW - cw) / 2, (outH - ch) / 2, cw, ch);
    } else {
      // Blurred, darkened cover background, then the full image contained on top
      const blur = Math.round(Math.max(outW, outH) * 0.03);
      ctx.filter = `blur(${blur}px) brightness(0.55)`;
      const bleed = blur * 2;
      ctx.drawImage(source, (outW - cw) / 2 - bleed, (outH - ch) / 2 - bleed, cw + bleed * 2, ch + bleed * 2);
      ctx.filter = 'none';
      const contain = Math.min(outW / srcW, outH / srcH);
      const w = srcW * contain;
      const h = srcH * contain;
      ctx.drawImage(source, (outW - w) / 2, (outH - h) / 2, w, h);
    }
    ctx.restore();
  }

  public static async loadImage(file: File): Promise<ImageBitmap> {
    try {
      return await createImageBitmap(file);
    } catch {
      throw new StoryUploadError('This image format cannot be read by the browser.');
    }
  }

  private static canvasToJpeg(canvas: HTMLCanvasElement, quality: number): Promise<Blob> {
    return new Promise((resolve, reject) => {
      canvas.toBlob(
        (b) => (b ? resolve(b) : reject(new StoryUploadError('Could not encode the image.'))),
        'image/jpeg',
        quality
      );
    });
  }

  public static async renderStoryJpeg(bitmap: ImageBitmap, mode: FitMode): Promise<Blob> {
    const canvas = document.createElement('canvas');
    canvas.width = STORY_W;
    canvas.height = STORY_H;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new StoryUploadError('Canvas is not available.');
    this.drawStoryFrame(ctx, bitmap, bitmap.width, bitmap.height, mode);
    return this.canvasToJpeg(canvas, 0.92);
  }

  /** Reads dimensions/duration of a video file and grabs a JPEG cover at ~0.1 s. */
  public static async probeVideo(file: Blob): Promise<{ info: VideoInfo; cover: Blob }> {
    const url = URL.createObjectURL(file);
    const video = document.createElement('video');
    video.muted = true;
    video.playsInline = true;
    video.preload = 'auto';
    video.src = url;

    try {
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => reject(new StoryUploadError('Timed out reading the video.')), 15000);
        video.onloadeddata = () => {
          clearTimeout(timer);
          resolve();
        };
        video.onerror = () => {
          clearTimeout(timer);
          reject(new StoryUploadError('This video cannot be decoded by the browser (use H.264 MP4).'));
        };
      });

      const info: VideoInfo = {
        width: video.videoWidth,
        height: video.videoHeight,
        duration: video.duration,
      };
      if (!info.width || !info.height || !Number.isFinite(info.duration)) {
        throw new StoryUploadError('Could not read the video dimensions.');
      }

      await new Promise<void>((resolve) => {
        const done = () => resolve();
        video.onseeked = done;
        setTimeout(done, 3000);
        video.currentTime = Math.min(0.1, info.duration / 2);
      });

      const canvas = document.createElement('canvas');
      canvas.width = info.width;
      canvas.height = info.height;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new StoryUploadError('Canvas is not available.');
      ctx.drawImage(video, 0, 0, info.width, info.height);
      const cover = await this.canvasToJpeg(canvas, 0.9);
      return { info, cover };
    } finally {
      video.removeAttribute('src');
      video.load();
      URL.revokeObjectURL(url);
    }
  }

  // ───────────────────────── publishing ─────────────────────────

  public static async postImage(bitmap: ImageBitmap, opts: StoryUploadOptions): Promise<void> {
    (opts.onProgress || (() => {}))({ stage: 'preparing' });
    const jpeg = await this.renderStoryJpeg(bitmap, opts.fitMode || 'fit');
    return this.postImageJpeg(jpeg, opts);
  }

  /** Posts an already composited 1080x1920 JPEG (the editor's export). */
  public static async postImageJpeg(jpeg: Blob, opts: StoryUploadOptions): Promise<void> {
    const report = opts.onProgress || (() => {});
    report({ stage: 'preparing' });

    const uploadId = String(Date.now());
    const entity = `fb_uploader_${uploadId}`;
    report({ stage: 'uploading', percent: 0 });
    await this.uploadBinary(
      `/rupload_igphoto/${entity}`,
      jpeg,
      {
        ...this.baseHeaders(),
        'X-Entity-Name': entity,
        'X-Entity-Length': String(jpeg.size),
        'X-Entity-Type': 'image/jpeg',
        Offset: '0',
        'X-Instagram-Rupload-Params': JSON.stringify({
          media_type: 1,
          upload_id: uploadId,
          upload_media_height: STORY_H,
          upload_media_width: STORY_W,
        }),
        'Content-Type': 'image/jpeg',
      },
      (pct) => report({ stage: 'uploading', percent: pct })
    );

    report({ stage: 'publishing' });
    try {
      this.assertOk(await this.configure('', { ...this.baseConfigureFields(uploadId, opts.closeFriends), ...this.metadataFields(opts) }));
    } catch (err) {
      this.tagError(err, opts);
    }
    report({ stage: 'done' });
  }

  /** Posts a video file, or a recorder output (H.264 MP4 with overlays/music burned in). */
  public static async postVideo(file: Blob, opts: StoryUploadOptions): Promise<void> {
    const report = opts.onProgress || (() => {});
    report({ stage: 'preparing' });
    const { info, cover } = await this.probeVideo(file);
    if (info.duration > MAX_VIDEO_SECONDS + 0.5) {
      throw new StoryUploadError(`Video is longer than ${MAX_VIDEO_SECONDS} seconds.`);
    }

    const uploadId = String(Date.now());
    const entity = `fb_uploader_${uploadId}`;
    const durationMs = Math.round(info.duration * 1000);

    report({ stage: 'uploading', percent: 0 });
    await this.uploadBinary(
      `/rupload_igvideo/${entity}`,
      file,
      {
        ...this.baseHeaders(),
        'X-Entity-Name': entity,
        'X-Entity-Length': String(file.size),
        'X-Entity-Type': 'video/mp4',
        Offset: '0',
        'X-Instagram-Rupload-Params': JSON.stringify({
          media_type: 2,
          upload_id: uploadId,
          upload_media_duration_ms: durationMs,
          upload_media_width: info.width,
          upload_media_height: info.height,
          for_album: false,
        }),
        'Content-Type': 'application/octet-stream',
      },
      (pct) => report({ stage: 'uploading', percent: Math.round(pct * 0.95) })
    );

    await this.uploadBinary(`/rupload_igphoto/${entity}`, cover, {
      ...this.baseHeaders(),
      'X-Entity-Name': entity,
      'X-Entity-Length': String(cover.size),
      'X-Entity-Type': 'image/jpeg',
      Offset: '0',
      'X-Instagram-Rupload-Params': JSON.stringify({
        media_type: 2,
        upload_id: uploadId,
        upload_media_height: info.height,
        upload_media_width: info.width,
      }),
      'Content-Type': 'image/jpeg',
    });
    report({ stage: 'uploading', percent: 100 });

    const length = info.duration.toFixed(3);
    const fields: Record<string, string> = {
      ...this.baseConfigureFields(uploadId, opts.closeFriends),
      length,
      poster_frame_index: '0',
      audio_muted: 'false',
      clips: JSON.stringify([{ length: Number(length), source_type: '4' }]),
      extra: JSON.stringify({ source_width: info.width, source_height: info.height }),
      ...this.metadataFields(opts),
    };

    // Instagram transcodes asynchronously; configure answers 202 / "Transcode not finished" until ready
    report({ stage: 'processing' });
    for (let attempt = 0; attempt < 12; attempt++) {
      const r = await this.configure('?video=1', fields);
      const msg = String(r.json?.message || '');
      const transcoding = r.status === 202 || /transcode/i.test(msg);
      if (!transcoding) {
        report({ stage: 'publishing' });
        try {
          this.assertOk(r);
        } catch (err) {
          this.tagError(err, opts);
        }
        report({ stage: 'done' });
        return;
      }
      await new Promise((res) => setTimeout(res, 3000));
    }
    throw new StoryUploadError('Instagram is still processing the video. Try again in a minute.');
  }
}

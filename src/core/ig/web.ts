/**
 * Instagram web client used by the creator tools (stories, posts, carousels,
 * reels, music, scheduling, viewers). Runs in the content script on
 * www.instagram.com, so every call is same-origin: the browser attaches the
 * session cookies, Origin and Referer exactly like Instagram's own web app.
 *
 * Auth is what the web app itself sends: the csrftoken cookie, the web app id,
 * and fb_dtsg (+ jazoest) read from the signed-in home page.
 */

export const WEB_APP_ID = '936619743392459';

export class IgError extends Error {
  constructor(message: string, public status = 0, public raw = '') {
    super(message);
  }
}

export class IgRateLimitError extends IgError {
  public readonly rateLimited = true;
}

export type MediaKind = 'photo' | 'video';

export interface UploadedMedia {
  uploadId: string;
  kind: MediaKind;
  width: number;
  height: number;
  durationSec?: number;
}

export interface UserRef {
  id: string;
  username: string;
  fullName?: string;
  picUrl?: string;
  verified?: boolean;
}

export interface IgCommentItem {
  id: string;
  text: string;
  likeCount: number;
  createdAt: number;
  /** True when the signed-in account already liked this comment */
  hasLiked?: boolean;
  user: {
    id: string;
    username: string;
    fullName?: string;
    picUrl?: string;
    isPrivate?: boolean;
    isVerified?: boolean;
    latestReelMedia?: number;
  };
}

export interface IgLikerItem {
  id: string;
  username: string;
  fullName?: string;
  picUrl?: string;
  isPrivate?: boolean;
  latestReelMedia?: number;
}

export interface IgStorySlide {
  /** Composite id e.g. "34567_12345" */
  id: string;
  /** Numeric media pk */
  pk: string;
  /** Unix seconds */
  takenAt: number;
  mediaType: number;
  isSeen: boolean;
}

export interface IgUserStoryReel {
  ownerId: string;
  reelId: string;
  username: string;
  fullName?: string;
  picUrl?: string;
  seenWatermark: number;
  /** True when Instagram's response actually carried the `seen` field (0 can then mean "never seen") */
  seenKnown: boolean;
  slides: IgStorySlide[];
}

export type SeenMethod = 'graphql' | 'v2' | 'v2host' | 'webroot';
export type SeenReader = 'graphql' | 'rest' | 'userStory' | 'host';
export interface SeenReading {
  ok: boolean;
  status: number;
  known: boolean;
  seen?: number;
  /** Why no `seen` was read: response shape summary for the diagnostic report (no tokens) */
  detail?: string;
}

/** Instagram's own answer to "did this account's story get my view?" */
export type StorySeenVerdict = 'confirmed' | 'unconfirmed' | 'unknown';

export interface StorySeenMeta {
  docId: string;
  friendly: string;
  varKeys?: string[];
  /** Relay provided variables (`__relay_internal__pv__*`) the operation requires */
  providedVars?: string[];
  capturedAt?: number;
}

export interface PlaceRef {
  /** Facebook place id: what story stickers and post locations expect */
  id: string;
  name: string;
  address: string;
  lat?: number;
  lng?: number;
}

export interface TrackRef {
  /** Track id from search (audio asset id) */
  id: string;
  clusterId: string;
  title: string;
  artist: string;
  coverUrl?: string;
  durationMs: number;
  /** 30 s preview, CORS-readable */
  previewUrl?: string;
  explicit?: boolean;
}

export interface TrackAudio {
  assetId: string;
  clusterId: string;
  /** Full track, CORS-readable progressive MP4/AAC */
  url: string;
  durationMs: number;
  highlightsMs: number[];
}

/** One tagged person on a feed photo (position as fractions of the frame). */
export interface PostTag {
  userId: string;
  username: string;
  x: number;
  y: number;
}

export interface PostOptions {
  caption: string;
  hideLikes?: boolean;
  disableComments?: boolean;
  location?: PlaceRef | null;
  collaborators?: UserRef[];
  /** Unix seconds; when set Instagram itself publishes the post at that time */
  scheduleAt?: number | null;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export class IgWeb {
  private static dtsg: { token: string; at: number; lsd?: string; actor?: string } | null = null;
  private static readonly DTSG_TTL = 30 * 60 * 1000;

  // ───────────────────────── tokens ─────────────────────────

  public static cookie(name: string): string {
    const m = document.cookie.match(new RegExp(`(?:^|;\\s*)${name}=([^;]+)`));
    return m ? decodeURIComponent(m[1]) : '';
  }

  public static myId(): string {
    return this.cookie('ds_user_id');
  }

  public static csrf(): string {
    const t = this.cookie('csrftoken');
    if (!t) throw new IgError('Not signed in to Instagram.');
    return t;
  }

  public static async fbDtsg(force = false): Promise<string> {
    if (!force && this.dtsg && Date.now() - this.dtsg.at < this.DTSG_TTL) return this.dtsg.token;
    const html = await (await fetch('/', { credentials: 'include' })).text();
    const token =
      html.match(/"DTSGInitialData",\[\],\{"token":"([^"]+)"/)?.[1] ||
      html.match(/"dtsg":\{"token":"([^"]+)"/)?.[1] ||
      html.match(/name="fb_dtsg" value="([^"]+)"/)?.[1];
    if (!token) throw new IgError('Could not read the Instagram session token (fb_dtsg). Reload Instagram and try again.');
    // The same page config carries the LSD token and the actor id (`av`) the web app sends
    // with every GraphQL call; without `av` Instagram accepts story mutations but drops them.
    const lsd = html.match(/"LSD",\[\],\{"token":"([^"]+)"/)?.[1];
    const actor = html.match(/"actorID":"(\d+)"/)?.[1] || html.match(/"NON_FACEBOOK_USER_ID":"(\d+)"/)?.[1];
    this.dtsg = { token, at: Date.now(), lsd, actor };
    return token;
  }

  /** Actor id (`av`) of the signed-in account, as the web app sends it. */
  public static async actorId(): Promise<string> {
    await this.fbDtsg();
    return this.dtsg?.actor || '';
  }

  public static jazoest(dtsg: string): string {
    let sum = 0;
    for (let i = 0; i < dtsg.length; i++) sum += dtsg.charCodeAt(i);
    return `2${sum}`;
  }

  public static headers(extra: Record<string, string> = {}): Record<string, string> {
    let claim = '0';
    try {
      claim = sessionStorage.getItem('www-claim-v2') || '0';
    } catch {
      // ignored
    }
    return {
      'X-CSRFToken': this.csrf(),
      'X-IG-App-ID': WEB_APP_ID,
      'X-IG-WWW-Claim': claim,
      'X-Requested-With': 'XMLHttpRequest',
      'X-ASBD-ID': '359341',
      ...extra,
    };
  }

  // ───────────────────────── plumbing ─────────────────────────

  /** JSON.parse that keeps 16+ digit ids (media pks, user ids) exact by reading them as strings. */
  public static parse(text: string): any {
    try {
      const safe = text
        .replace(/^for \(;;\);/, '')
        .replace(/"(?:[^"\\]|\\.)*"|(?<![\d.])(-?\d{16,})(?![.eE\d])/g, (m, big) => (big ? `"${big}"` : m));
      return JSON.parse(safe);
    } catch {
      return null;
    }
  }

  public static message(json: any, status: number, raw: string): string {
    const m =
      json?.message ||
      json?.feedback_message ||
      json?.error?.message ||
      json?.errors?.[0]?.message ||
      json?.errorSummary ||
      json?.error_type;
    if (m) return String(m);
    return `HTTP ${status}${raw ? `: ${raw.replace(/\s+/g, ' ').slice(0, 160)}` : ''}`;
  }

  public static async get(path: string, params: Record<string, string> = {}): Promise<any> {
    const qs = new URLSearchParams(params).toString();
    const res = await fetch(qs ? `${path}?${qs}` : path, { credentials: 'include', headers: this.headers() });
    const raw = await res.text();
    const json = this.parse(raw);
    if (!res.ok || json?.status === 'fail') throw new IgError(this.message(json, res.status, raw), res.status, raw);
    return json;
  }

  /** Form POST with fb_dtsg + jazoest, the way the web app posts. */
  public static async post(path: string, fields: Record<string, string>, opts: { dtsg?: boolean } = {}): Promise<{ status: number; json: any; raw: string }> {
    const body = new URLSearchParams(fields);
    const extra: Record<string, string> = { 'Content-Type': 'application/x-www-form-urlencoded' };
    if (opts.dtsg !== false) {
      const dtsg = await this.fbDtsg();
      body.set('fb_dtsg', dtsg);
      body.set('jazoest', this.jazoest(dtsg));
      if (path === '/api/graphql') {
        // Mirror the web app's GraphQL envelope (captured live 2026-12-03)
        const { lsd, actor } = this.dtsg || {};
        if (actor && !body.has('av')) body.set('av', actor);
        if (!body.has('__user')) body.set('__user', '0');
        if (!body.has('__a')) body.set('__a', '1');
        if (!body.has('__comet_req')) body.set('__comet_req', '7');
        if (lsd) {
          body.set('lsd', lsd);
          extra['X-FB-LSD'] = lsd;
        }
        const friendly = body.get('fb_api_req_friendly_name');
        if (friendly) extra['X-FB-Friendly-Name'] = friendly;
      }
    }
    const res = await fetch(path, {
      method: 'POST',
      credentials: 'include',
      headers: this.headers(extra),
      body: body.toString(),
    });
    const raw = await res.text();
    return { status: res.status, json: this.parse(raw), raw };
  }

  public static async postJson(path: string, payload: Record<string, unknown>): Promise<{ status: number; json: any; raw: string }> {
    const dtsg = await this.fbDtsg();
    const res = await fetch(path, {
      method: 'POST',
      credentials: 'include',
      headers: this.headers({ 'Content-Type': 'application/json; charset=utf-8' }),
      body: JSON.stringify({ ...payload, fb_dtsg: dtsg }),
    });
    const raw = await res.text();
    return { status: res.status, json: this.parse(raw), raw };
  }

  /** Relay GraphQL query by persisted doc id. */
  public static async gql(docId: string, friendly: string, variables: Record<string, unknown>): Promise<any> {
    const r = await this.post('/api/graphql', {
      fb_api_caller_class: 'RelayModern',
      fb_api_req_friendly_name: friendly,
      doc_id: docId,
      variables: JSON.stringify(variables),
      server_timestamps: 'true',
    });
    if (r.status === 200 && r.json?.data) return r.json.data;
    if (r.json?.errors?.length) throw new IgError(`${friendly}: ${r.json.errors[0]?.message || 'GraphQL error'}`, r.status, r.raw);
    throw new IgError(this.message(r.json, r.status, r.raw), r.status, r.raw);
  }

  // ───────────────────────── uploads ─────────────────────────

  public static newUploadId(): string {
    // Unique even when several items are uploaded in the same millisecond
    const now = Date.now();
    this.lastId = now <= this.lastId ? this.lastId + 1 : now;
    return String(this.lastId);
  }
  private static lastId = 0;

  /** Raw upload to /rupload_igphoto|igvideo/ (same-origin) with progress. */
  public static rupload(
    kind: 'photo' | 'video',
    entity: string,
    blob: Blob,
    params: Record<string, unknown>,
    onPercent?: (p: number) => void
  ): Promise<any> {
    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open('POST', `/rupload_ig${kind}/${entity}`, true);
      xhr.withCredentials = true;
      const h: Record<string, string> = {
        ...this.headers(),
        Offset: '0',
        'X-Entity-Name': entity,
        'X-Entity-Length': String(blob.size),
        'X-Entity-Type': blob.type || (kind === 'photo' ? 'image/jpeg' : 'video/mp4'),
        'X-Instagram-Rupload-Params': JSON.stringify(params),
        'Content-Type': kind === 'photo' ? 'image/jpeg' : 'application/octet-stream',
      };
      for (const [k, v] of Object.entries(h)) xhr.setRequestHeader(k, v);
      xhr.upload.onprogress = (e) => {
        if (e.lengthComputable && onPercent) onPercent(Math.round((e.loaded / e.total) * 100));
      };
      xhr.onerror = () => reject(new IgError('Network error during upload.'));
      xhr.onload = () => {
        const json = this.parse(xhr.responseText);
        if (xhr.status >= 200 && xhr.status < 300 && json?.status === 'ok') resolve(json);
        else reject(new IgError(this.message(json, xhr.status, xhr.responseText), xhr.status, xhr.responseText));
      };
      xhr.send(blob);
    });
  }

  public static async uploadPhoto(
    jpeg: Blob,
    size: { width: number; height: number },
    opts: { uploadId?: string; videoCover?: boolean; onPercent?: (p: number) => void } = {}
  ): Promise<UploadedMedia> {
    const uploadId = opts.uploadId || this.newUploadId();
    await this.rupload(
      'photo',
      `fb_uploader_${uploadId}`,
      jpeg,
      {
        upload_id: uploadId,
        media_type: opts.videoCover ? 2 : 1,
        upload_media_width: size.width,
        upload_media_height: size.height,
        image_compression: JSON.stringify({ lib_name: 'moz', lib_version: '3.1.m', quality: '88' }),
      },
      opts.onPercent
    );
    return { uploadId, kind: 'photo', ...size };
  }

  /**
   * Uploads a video and its cover frame. `target` decides the rupload flags
   * Instagram expects for stories, reels and carousel children.
   */
  public static async uploadVideo(
    video: Blob,
    cover: Blob,
    info: { width: number; height: number; duration: number },
    target: 'story' | 'reel' | 'carousel',
    onPercent?: (p: number) => void
  ): Promise<UploadedMedia> {
    const uploadId = this.newUploadId();
    const params: Record<string, unknown> = {
      'client-passthrough': '1',
      is_sidecar: target === 'carousel' ? '1' : '0',
      media_type: 2,
      upload_id: uploadId,
      upload_media_width: info.width,
      upload_media_height: info.height,
      upload_media_duration_ms: Math.round(info.duration * 1000),
    };
    if (target === 'story') params.for_album = true;
    if (target === 'reel') Object.assign(params, { for_album: false, is_clips_video: '1' });
    if (target === 'carousel') Object.assign(params, { for_album: false, video_format: '' });
    await this.rupload('video', `fb_uploader_${uploadId}`, video, params, (p) => onPercent?.(Math.round(p * 0.95)));
    await this.uploadPhoto(cover, info, { uploadId, videoCover: true });
    onPercent?.(100);
    return { uploadId, kind: 'video', width: info.width, height: info.height, durationSec: info.duration };
  }

  // ───────────────────────── configure ─────────────────────────

  private static transcoding(r: { status: number; json: any; raw: string }): boolean {
    return r.status === 202 || /transcode not finished|"statusCode":202/i.test(r.raw);
  }

  private static ok(r: { status: number; json: any; raw: string }): any {
    if (r.status >= 200 && r.status < 300 && (r.json?.status === 'ok' || r.json?.media)) return r.json;
    throw new IgError(this.message(r.json, r.status, r.raw), r.status, r.raw);
  }

  /** Retries while Instagram is still transcoding the uploaded video. */
  public static async configureWithRetry(
    run: () => Promise<{ status: number; json: any; raw: string }>,
    onWait?: () => void,
    timeoutMs = 10 * 60 * 1000
  ): Promise<any> {
    const until = Date.now() + timeoutMs;
    for (;;) {
      const r = await run();
      if (!this.transcoding(r)) return this.ok(r);
      if (Date.now() > until) throw new IgError('Instagram did not finish processing the video in time. Try again in a minute.');
      onWait?.();
      await sleep(3000);
    }
  }

  public static scheduleFields(at?: number | null): Record<string, string> {
    if (!at) return {};
    return {
      content_scheduling_metadata: JSON.stringify({ scheduled_publish_time: Math.floor(at) }),
      publish_mode: 'scheduled',
      async_publish: '1',
    };
  }

  private static commonPostFields(o: PostOptions, tags: PostTag[] = []): Record<string, string> {
    const f: Record<string, string> = {
      caption: o.caption || '',
      source_type: 'library',
      disable_comments: o.disableComments ? '1' : '0',
      like_and_view_counts_disabled: o.hideLikes ? '1' : '0',
    };
    if (tags.length) f.usertags = JSON.stringify({ in: tags.map((t) => ({ user_id: t.userId, position: [round(t.x), round(t.y)] })) });
    if (o.collaborators?.length) f.invite_coauthor_user_ids_string = JSON.stringify(o.collaborators.map((u) => u.id));
    if (o.location) {
      f.geotag_enabled = 'true';
      f.location = JSON.stringify({ facebook_places_id: o.location.id, lat: o.location.lat ?? 0, lng: o.location.lng ?? 0 });
    }
    return { ...f, ...this.scheduleFields(o.scheduleAt) };
  }

  public static async configurePhoto(media: UploadedMedia, o: PostOptions, tags: PostTag[] = []): Promise<any> {
    return this.ok(await this.post('/api/v1/media/configure/', { upload_id: media.uploadId, ...this.commonPostFields(o, tags) }));
  }

  public static async configureCarousel(children: Array<{ media: UploadedMedia; tags?: PostTag[] }>, o: PostOptions, onWait?: () => void): Promise<any> {
    const common = this.commonPostFields(o);
    const payload: Record<string, unknown> = {
      ...common,
      client_sidecar_id: this.newUploadId(),
      children_metadata: children.map((c) => ({
        upload_id: c.media.uploadId,
        ...(c.tags?.length ? { usertags: JSON.stringify({ in: c.tags.map((t) => ({ user_id: t.userId, position: [round(t.x), round(t.y)] })) }) } : {}),
      })),
    };
    return this.configureWithRetry(() => this.postJson('/api/v1/media/configure_sidecar/', payload), onWait);
  }

  public static async configureReel(
    media: UploadedMedia,
    o: PostOptions & { shareToFeed: boolean; track?: TrackAudio | null; tags?: PostTag[] },
    onWait?: () => void
  ): Promise<any> {
    const fields: Record<string, string> = {
      upload_id: media.uploadId,
      disable_oa_reuse: 'false',
      video_subtitles_enabled: '0',
      clips_share_preview_to_feed: o.shareToFeed ? '1' : '0',
      ...this.commonPostFields(o, o.tags || []),
    };
    if (o.track) fields.music_params = JSON.stringify({ audio_asset_id: o.track.assetId, audio_cluster_id: o.track.clusterId });
    // The web app sends the same params again as an (unsigned) signed_body
    const signed = { ...fields };
    const body = { ...fields, signed_body: `SIGNATURE.${JSON.stringify(signed)}` };
    return this.configureWithRetry(() => this.post('/api/v1/media/configure_to_clips/?__a=1', { ...body, __a: '1' }), onWait);
  }

  public static async configureStory(uploadId: string, fields: Record<string, string>, onWait?: () => void): Promise<any> {
    return this.configureWithRetry(
      () => this.post('/api/v1/media/configure_to_story/', { upload_id: uploadId, configure_mode: '1', source_type: '4', ...fields }),
      onWait
    );
  }

  // ───────────────────────── lookups ─────────────────────────

  public static async searchUsers(query: string): Promise<UserRef[]> {
    const q = query.trim().replace(/^@/, '');
    if (!q) return [];
    try {
      const data = await this.gql('40560838120170065', 'PolarisAPITopsearchQuery', {
        data: { context: 'user', include_reel: 'true', query: q, rank_token: '', search_session_id: '', search_surface: 'web_top_search' },
      });
      const users = data?.xdt_api__v1__fbsearch__topsearch_connection?.users || [];
      const out = users
        .map((x: any) => x.user)
        .filter((u: any) => u?.pk && u?.username)
        .map((u: any) => ({ id: String(u.pk), username: u.username, fullName: u.full_name, picUrl: u.profile_pic_url, verified: !!u.is_verified }));
      if (out.length) return out.slice(0, 12);
    } catch {
      // fall back to the exact-username lookup
    }
    try {
      return [await this.userByName(q)];
    } catch {
      return [];
    }
  }

  private static nameCache = new Map<string, UserRef>();

  /** Exact username → account, via the web top search (web_profile_info is gone from www). */
  public static async userByName(username: string): Promise<UserRef> {
    const name = username.trim().replace(/^@/, '').toLowerCase();
    if (!/^[a-z0-9._]{1,30}$/.test(name)) throw new IgError('Invalid username.');
    const hit = this.nameCache.get(name);
    if (hit) return hit;
    const data = await this.gql('40560838120170065', 'PolarisAPITopsearchQuery', {
      data: { context: 'blended', include_reel: 'true', query: name, rank_token: '', search_session_id: '', search_surface: 'web_top_search' },
    });
    const users = (data?.xdt_api__v1__fbsearch__topsearch_connection?.users || []).map((x: any) => x.user).filter(Boolean);
    const u = users.find((x: any) => String(x.username).toLowerCase() === name);
    if (!u) throw new IgError(`User @${name} not found.`);
    const ref = { id: String(u.pk || u.id), username: u.username, fullName: u.full_name, picUrl: u.profile_pic_url, verified: !!u.is_verified };
    this.nameCache.set(name, ref);
    return ref;
  }

  // Relay provider flags the web app sends with these persisted queries
  private static readonly PROFILE_PV = {
    __relay_internal__pv__PolarisCannesGuardianExperienceEnabledrelayprovider: true,
    __relay_internal__pv__PolarisCASB976ProfileEnabledrelayprovider: false,
    __relay_internal__pv__PolarisProfileInformTreatmentBannerEnabledrelayprovider: false,
    __relay_internal__pv__PolarisWebSchoolsEnabledrelayprovider: false,
    __relay_internal__pv__PolarisProfileRingsGradientEnabledrelayprovider: true,
    __relay_internal__pv__PolarisDSA16EntrypointEnabledrelayprovider: false,
    __relay_internal__pv__PolarisRepostsConsumptionEnabledrelayprovider: true,
    __relay_internal__pv__PolarisShortDramaEnabledrelayprovider: true,
  };
  private static readonly POSTS_PV = {
    include_multi_captions: true,
    __relay_internal__pv__PolarisMultiCaptionCarouselEnabledrelayprovider: true,
    __relay_internal__pv__PolarisShortDramaEnabledrelayprovider: true,
    __relay_internal__pv__PolarisSEOIsCrawlerrelayprovider: false,
    __relay_internal__pv__PolarisProductTagIndicatorEnabledrelayprovider: false,
    __relay_internal__pv__PolarisThreadsStyleCommentsEnabledrelayprovider: false,
    __relay_internal__pv__PolarisReelsRecoDebugOverlayEnabledrelayprovider: false,
  };
  private static readonly DM_PV = {
    __relay_internal__pv__IGDIsProfessionalAccountGKrelayprovider: true,
    __relay_internal__pv__IGDPinnedThreadsRenderEnabledGKrelayprovider: true,
    __relay_internal__pv__IGDMaxUnreadMessagesCountrelayprovider: 5,
    __relay_internal__pv__IGDThreadListActionsEnabledGKrelayprovider: true,
  };
  private static readonly THREAD_PV = {
    __relay_internal__pv__IGDEnableOffMsysChatThemesQErelayprovider: false,
    __relay_internal__pv__IGDInitialMessagePageCountrelayprovider: 20,
    __relay_internal__pv__IGDHideSeenWhenReadReceiptsOffGKrelayprovider: false,
    __relay_internal__pv__IGDSafetyNoticesWebEnabledrelayprovider: false,
  };

  /** Full profile (counts, bio, links) by user id. */
  public static async profileById(id: string): Promise<any> {
    const data = await this.gql('29609640381972919', 'PolarisProfilePageContentQuery', { enable_integrity_filters: true, id, ...this.PROFILE_PV });
    const u = data?.user;
    if (!u) throw new IgError('Profile not found.');
    return u;
  }

  public static async posts(username: string, count = 12, cursor?: string): Promise<{ items: any[]; cursor?: string; hasMore: boolean }> {
    const data = await this.gql('39818828461098125', 'PolarisProfilePostsTabContentQuery_connection', {
      username,
      after: cursor || null,
      before: null,
      first: count,
      last: null,
      data: { count, include_reel_media_seen_timestamp: true, include_relationship_info: true, latest_besties_reel_media: true, latest_reel_media: true },
      ...this.POSTS_PV,
    });
    const conn = data?.xdt_api__v1__feed__user_timeline_graphql_connection;
    return { items: (conn?.edges || []).map((e: any) => e.node), cursor: conn?.page_info?.end_cursor || undefined, hasMore: !!conn?.page_info?.has_next_page };
  }

  public static async mediaInfo(pk: string): Promise<any> {
    const json = await this.get(`/api/v1/media/${encodeURIComponent(pk)}/info/`);
    const it = json?.items?.[0];
    if (!it) throw new IgError('Post not found.');
    return it;
  }

  /** Shortcode (from /p/<code>/) → numeric media pk. */
  public static shortcodeToPk(code: string): string {
    const abc = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
    let n = 0n;
    for (const ch of code.slice(0, 11)) {
      const i = abc.indexOf(ch);
      if (i < 0) throw new IgError('Invalid shortcode.');
      n = n * 64n + BigInt(i);
    }
    return n.toString();
  }

  public static async saved(cursor?: string): Promise<{ items: any[]; cursor?: string }> {
    const json = await this.get('/api/v1/feed/saved/posts/', cursor ? { max_id: cursor } : {});
    return { items: (json?.items || []).map((i: any) => i.media).filter(Boolean), cursor: json?.more_available ? json?.next_max_id : undefined };
  }

  public static async hashtagInfo(tag: string): Promise<{ tag: string; posts: number; restricted: boolean }> {
    const t = tag.replace(/^#/, '').trim();
    const json = await this.get(`/api/v1/tags/${encodeURIComponent(t)}/info/`);
    return { tag: t, posts: Number(json?.media_count) || 0, restricted: !!json?.hide_use_hashtag_button };
  }

  public static async hashtagPosts(tag: string, cursor?: string): Promise<{ items: any[]; cursor?: string }> {
    const data = await this.gql('30002314729354907', 'PolarisKeywordSearchExplorePageRelayQuery', {
      after: cursor || null,
      first: 24,
      query: `#${tag.replace(/^#/, '')}`,
      search_session_id: '',
      serp_session_id: '',
    });
    const conn = data?.xdt_fbsearch__top_serp_graphql;
    const items: any[] = [];
    for (const e of conn?.edges || []) {
      const grid = e?.node?.items || [e?.node?.media].filter(Boolean);
      for (const m of grid) if (m?.code) items.push(m);
    }
    return { items, cursor: conn?.page_info?.has_next_page ? conn.page_info.end_cursor : undefined };
  }

  public static async notifications(): Promise<any> {
    return this.get('/api/v1/news/inbox/');
  }

  public static async followRequests(): Promise<UserRef[]> {
    const json = await this.get('/api/v1/friendships/pending/');
    return (json?.users || []).map((u: any) => ({ id: String(u.pk), username: u.username, fullName: u.full_name, picUrl: u.profile_pic_url }));
  }

  /** One page (≤50) of followers/following. */
  public static async followPage(userId: string, type: 'followers' | 'following', cursor?: string): Promise<{ users: UserRef[]; cursor?: string }> {
    const params: Record<string, string> = { count: '50', search_surface: 'follow_list_page' };
    if (cursor) params.max_id = cursor;
    const json = await this.get(`/api/v1/friendships/${encodeURIComponent(userId)}/${type}/`, params);
    const users = (json?.users || []).map((u: any) => ({ id: String(u.pk || u.id), username: u.username, fullName: u.full_name, picUrl: u.profile_pic_url, verified: !!u.is_verified }));
    return { users, cursor: json?.next_max_id ? String(json.next_max_id) : undefined };
  }

  public static async friendshipStatus(ids: string[]): Promise<Record<string, any>> {
    const r = await this.post('/api/v1/friendships/show_many/', { user_ids: ids.join(',') });
    return this.ok(r)?.friendship_statuses || {};
  }

  public static async dmInbox(): Promise<any[]> {
    const data = await this.gql('28881837051457834', 'PolarisDirectInboxQuery', { device_id_for_iris_subscription: crypto.randomUUID(), ...this.DM_PV });
    return (data?.get_slide_mailbox_for_iris_subscription?.threads_by_folder?.edges || []).map((e: any) => e?.node?.as_ig_direct_thread).filter(Boolean);
  }

  public static async dmThread(threadKey: string): Promise<any> {
    const data = await this.gql('40139187875726817', 'IGDThreadDetailQuery', { min_uq_seq_id: null, thread_fbid: threadKey, ...this.THREAD_PV });
    const t = data?.get_slide_thread_nullable?.as_ig_direct_thread;
    if (!t) throw new IgError('Conversation not found.');
    return t;
  }

  public static async me(): Promise<UserRef | null> {
    const id = this.myId();
    if (!id) return null;
    try {
      const u = await this.profileById(id);
      return { id, username: u.username, fullName: u.full_name, picUrl: u.profile_pic_url };
    } catch {
      return null;
    }
  }

  public static async searchPlaces(query: string): Promise<PlaceRef[]> {
    const q = query.trim();
    if (!q) return [];
    const json = await this.get('/api/v1/fbsearch/places/', { search_surface: 'places_search_page', timezone_offset: String(-new Date().getTimezoneOffset() * 60), count: '20', query: q });
    const items: any[] = json?.items || [];
    return items
      .map((it) => it?.location || it)
      .filter((l) => l && (l.facebook_places_id || l.pk) && l.name)
      .map((l) => ({
        id: String(l.facebook_places_id || l.pk),
        name: String(l.name),
        address: [l.address, l.city].filter(Boolean).join(', '),
        lat: typeof l.lat === 'number' ? l.lat : undefined,
        lng: typeof l.lng === 'number' ? l.lng : undefined,
      }))
      .slice(0, 15);
  }

  // ───────────────────────── music ─────────────────────────

  private static readonly MUSIC_PRODUCT = 'IG_DIRECT_MUSIC_STICKER';
  private static readonly FOR_YOU_PLAYLIST = '2282005535164995';

  private static toTrack(t: any, meta?: any): TrackRef | null {
    if (!t?.id || !t?.title) return null;
    if (meta && meta.allow_media_creation_with_music === false) return null;
    return {
      id: String(t.id),
      clusterId: String(t.audio_cluster_id || t.id),
      title: String(t.title),
      artist: String(t.display_artist || ''),
      coverUrl: t.cover_artwork_uri || t.cover_artwork_thumbnail_uri,
      durationMs: Number(t.duration_in_ms) || 0,
      previewUrl: t.web_30s_preview_download_url,
      explicit: !!t.is_explicit,
    };
  }

  public static async searchMusic(query: string, cursor?: string): Promise<{ tracks: TrackRef[]; cursor?: string }> {
    const params: Record<string, string> = { product: this.MUSIC_PRODUCT, q: query.trim() };
    if (cursor) params.cursor = cursor;
    const data = await this.gql('27152225807728809', 'IGDComposerRichContentMusicSearchQuery', { params });
    const conn = data?.xfb_ig_audio_search;
    const tracks = (conn?.items || []).map((i: any) => this.toTrack(i.track, i.metadata)).filter(Boolean) as TrackRef[];
    return { tracks, cursor: conn?.page_info?.end_cursor || conn?.next_cursor || undefined };
  }

  public static async forYouMusic(cursor?: string): Promise<{ tracks: TrackRef[]; cursor?: string; hasMore: boolean }> {
    const params = { playlist_id: this.FOR_YOU_PLAYLIST, product: this.MUSIC_PRODUCT };
    const data = cursor
      ? await this.gql('27812422605032626', 'playlistMusicRefetchQuery', { count: 20, cursor, params })
      : await this.gql('26579160175071841', 'IGDComposerRichContentMusicQuery', { params });
    const items = data?.xfb_ig_audio_playlist_connection?.items;
    const tracks = (items?.edges || []).map((e: any) => this.toTrack(e?.node?.track, e?.node?.metadata)).filter(Boolean) as TrackRef[];
    return { tracks, cursor: items?.page_info?.end_cursor, hasMore: !!items?.page_info?.has_next_page };
  }

  private static audioCache = new Map<string, TrackAudio>();

  /** Full-length audio + highlight points for a track. */
  public static async trackAudio(track: TrackRef): Promise<TrackAudio> {
    const hit = this.audioCache.get(track.id);
    if (hit) return hit;
    let lastErr: unknown = null;
    for (const id of [track.clusterId, track.id]) {
      try {
        const r = await this.post('/api/v1/clips/music/', { __a: '1', original_sound_audio_asset_id: id });
        const info = r.json?.payload?.metadata?.music_info?.music_asset_info;
        const url = info?.progressive_download_url || info?.fast_start_progressive_download_url;
        if (url) {
          const out: TrackAudio = {
            assetId: String(info.audio_asset_id || info.id || track.id),
            clusterId: String(info.audio_cluster_id || track.clusterId),
            url,
            durationMs: Number(info.duration_in_ms) || track.durationMs,
            highlightsMs: (info.highlight_start_times_in_ms || []).map(Number).filter((n: number) => Number.isFinite(n)),
          };
          this.audioCache.set(track.id, out);
          return out;
        }
        lastErr = new IgError(this.message(r.json, r.status, r.raw), r.status);
      } catch (e) {
        lastErr = e;
      }
    }
    if (track.previewUrl) {
      // Licensed tracks without a full stream still have the 30 s preview
      return { assetId: track.id, clusterId: track.clusterId, url: track.previewUrl, durationMs: 30000, highlightsMs: [] };
    }
    throw lastErr instanceof Error ? lastErr : new IgError('Could not load this track.');
  }

  // ───────────────────────── stories: mine + viewers ─────────────────────────

  public static async myStories(): Promise<Array<{ id: string; pk: string; takenAt: number; thumb?: string; isVideo: boolean; viewers?: number }>> {
    const me = this.myId();
    if (!me) return [];
    let json: any;
    try {
      json = await this.get('/api/v1/feed/reels_media/', { reel_ids: me });
    } catch (e) {
      if (e instanceof IgError && e.status === 500) return []; // no active story
      throw e;
    }
    const items: any[] = json?.reels?.[me]?.items || json?.reels_media?.[0]?.items || [];
    return items.map((it) => ({
      id: String(it.id),
      pk: String(it.pk),
      takenAt: Number(it.taken_at) * 1000,
      thumb: it.image_versions2?.candidates?.slice(-1)[0]?.url || it.image_versions2?.candidates?.[0]?.url,
      isVideo: it.media_type === 2,
      viewers: it.viewer_count ?? it.total_viewer_count,
    }));
  }

  public static async storyViewers(pk: string, maxId?: string): Promise<{ users: UserRef[]; count: number; next?: string }> {
    const json = await this.get(`/api/v1/media/${encodeURIComponent(pk)}/list_reel_media_viewer/`, maxId ? { max_id: maxId } : {});
    const users = (json?.users || []).map((u: any) => ({
      id: String(u.pk || u.id),
      username: u.username,
      fullName: u.full_name,
      picUrl: u.profile_pic_url,
      verified: !!u.is_verified,
    }));
    return { users, count: Number(json?.user_count ?? json?.total_viewer_count ?? users.length), next: json?.next_max_id || undefined };
  }

  // ───────────────────────── comments ─────────────────────────

  /** Normalizes a media id ("12345_6789" or "12345") or shortcode ("C8x...") into numeric pk. */
  public static resolvePk(idOrCode: string): string {
    const clean = String(idOrCode || '').trim();
    if (!clean) throw new IgError('Missing post identifier.');
    const head = clean.split('_')[0];
    if (/^\d{8,}$/.test(head)) return head;
    if (/^[A-Za-z0-9_-]{5,16}$/.test(clean) && !clean.startsWith('dom_') && !clean.startsWith('page_')) {
      return this.shortcodeToPk(clean);
    }
    throw new IgError('Could not resolve numeric post ID for commenting.');
  }

  /** Posts a comment on a feed post, carousel, or Reel using Instagram's native web endpoint. */
  public static async addComment(
    idOrCode: string,
    text: string
  ): Promise<{ id: string; text: string; createdAt: number }> {
    const trimmed = String(text || '').trim();
    if (!trimmed) throw new IgError('Comment text cannot be empty.');
    if (trimmed.length > 2200) throw new IgError('Comment exceeds 2,200 characters.');
    const pk = this.resolvePk(idOrCode);
    const r = await this.post(`/api/v1/web/comments/${encodeURIComponent(pk)}/add/`, {
      comment_text: trimmed,
    });
    if (this.isRateLimitPayload(r.status, r.json, r.raw)) {
      throw new IgRateLimitError(
        this.message(r.json, r.status, r.raw) || 'Instagram temporarily restricted commenting.',
        r.status,
        r.raw
      );
    }
    const ok = this.ok(r);
    return {
      id: String(ok?.id || ok?.comment?.pk || Date.now()),
      text: String(ok?.text || ok?.comment?.text || trimmed),
      createdAt: Number(ok?.created_time || ok?.comment?.created_at || Math.floor(Date.now() / 1000)),
    };
  }

  /**
   * Fetches the accounts that liked a post or Reel (web `likers` endpoint, same-origin).
   * Follows `next_max_id` when Instagram pages the list; stops at `max` (0 = everything returned).
   */
  public static async getLikers(
    idOrCode: string,
    opts: {
      max?: number;
      pageDelayMs?: number;
      shouldCancel?: () => boolean;
      onPage?: (count: number, page: number) => void;
    } = {}
  ): Promise<IgLikerItem[]> {
    const pk = this.resolvePk(idOrCode);
    const max = opts.max && opts.max > 0 ? opts.max : 100_000;
    const pageDelayMs = Math.max(0, opts.pageDelayMs ?? 250);
    const out: IgLikerItem[] = [];
    const seen = new Set<string>();
    const seenCursors = new Set<string>();
    let cursor = '';

    for (let page = 0; page < 60 && out.length < max; page++) {
      if (opts.shouldCancel?.()) break;
      const qs = cursor ? `?max_id=${encodeURIComponent(cursor)}` : '';
      const res = await fetch(`/api/v1/media/${encodeURIComponent(pk)}/likers/${qs}`, {
        credentials: 'include',
        headers: this.headers(),
      });
      const raw = await res.text();
      const json = this.parse(raw);
      if (this.isRateLimitPayload(res.status, json, raw)) {
        throw new IgRateLimitError(
          this.message(json, res.status, raw) || 'Instagram temporarily rate-limited the likers list.',
          res.status,
          raw
        );
      }
      if (!res.ok || json?.status === 'fail') {
        throw new IgError(this.message(json, res.status, raw), res.status, raw);
      }
      const users: any[] = Array.isArray(json?.users) ? json.users : [];
      for (const u of users) {
        const id = String(u?.pk || u?.id || '');
        if (!/^\d+$/.test(id) || seen.has(id) || !u?.username) continue;
        seen.add(id);
        out.push({
          id,
          username: String(u.username),
          fullName: u.full_name ? String(u.full_name) : undefined,
          picUrl: u.profile_pic_url ? String(u.profile_pic_url) : undefined,
          isPrivate: Boolean(u.is_private),
          latestReelMedia: Number(u.latest_reel_media) || undefined,
        });
        if (out.length >= max) break;
      }
      opts.onPage?.(out.length, page + 1);

      const rawNext = json?.next_max_id;
      const next = typeof rawNext === 'string' ? rawNext : rawNext ? JSON.stringify(rawNext) : '';
      if (!next || seenCursors.has(next) || !users.length) break;
      seenCursors.add(next);
      cursor = next;
      if (pageDelayMs > 0 && out.length < max) await sleep(pageDelayMs);
    }

    // The ranked list stops near 1,000. The chronological list (what the app pages through)
    // goes further: merge it in until the limit, www first, then the app host.
    let chronoCursor = '';
    let useHost = false;
    const chronoSeen = new Set<string>();
    for (let page = 0; page < 80 && out.length < max; page++) {
      if (opts.shouldCancel?.()) break;
      const qs = chronoCursor ? `?max_id=${encodeURIComponent(chronoCursor)}` : '';
      const path = `/api/v1/media/${encodeURIComponent(pk)}/likers_chrono/${qs}`;
      let status = 0;
      let json: any = null;
      let raw = '';
      if (!useHost) {
        const res = await fetch(path, { credentials: 'include', headers: this.headers() });
        status = res.status;
        raw = await res.text();
        json = this.parse(raw);
        if ((status === 404 || !json) && page === 0) {
          useHost = true;
        }
      }
      if (useHost) {
        const h = await this.hostRequest('GET', path);
        status = h.status;
        raw = h.body;
        json = h.json;
      }
      if (this.isRateLimitPayload(status, json, raw)) {
        throw new IgRateLimitError(this.message(json, status, raw) || 'Instagram temporarily rate-limited the likers list.', status, raw);
      }
      const users: any[] = Array.isArray(json?.users) ? json.users : [];
      if (status !== 200 || !users.length) break;
      const before = out.length;
      for (const u of users) {
        const id = String(u?.pk || u?.id || '');
        if (!/^\d+$/.test(id) || seen.has(id) || !u?.username) continue;
        seen.add(id);
        out.push({
          id,
          username: String(u.username),
          fullName: u.full_name ? String(u.full_name) : undefined,
          picUrl: u.profile_pic_url ? String(u.profile_pic_url) : undefined,
          isPrivate: Boolean(u.is_private),
          latestReelMedia: Number(u.latest_reel_media) || undefined,
        });
        if (out.length >= max) break;
      }
      opts.onPage?.(out.length, page + 1);
      const rawNext = json?.next_max_id;
      const next = typeof rawNext === 'string' ? rawNext : rawNext ? JSON.stringify(rawNext) : '';
      if (!next || chronoSeen.has(next) || (out.length === before && page > 0)) break;
      chronoSeen.add(next);
      chronoCursor = next;
      if (pageDelayMs > 0 && out.length < max) await sleep(pageDelayMs);
    }
    return out;
  }

  /** Likes a single comment through Instagram's web endpoint. */
  public static async likeComment(commentId: string): Promise<void> {
    const id = String(commentId || '').trim();
    if (!/^\d+$/.test(id)) throw new IgError('Invalid comment ID.');
    const r = await this.post(`/api/v1/web/comments/like/${encodeURIComponent(id)}/`, {});
    if (this.isRateLimitPayload(r.status, r.json, r.raw)) {
      throw new IgRateLimitError(
        this.message(r.json, r.status, r.raw) || 'Instagram temporarily restricted likes.',
        r.status,
        r.raw
      );
    }
    if (r.status >= 200 && r.status < 300 && (!r.json || r.json.status === 'ok' || r.json.status === undefined)) return;
    throw new IgError(this.message(r.json, r.status, r.raw), r.status, r.raw);
  }

  /**
   * Detects real Instagram rate-limits / challenges without false-matching normal
   * HTTP 200 payload fields such as `"is_restricted": false` or `"age_restriction"`.
   */
  private static isRateLimitPayload(status: number, json: any, raw: string): boolean {
    if (status === 429) return true;
    if (json?.spam === true || json?.require_login === true) return true;
    if (json?.checkpoint_url || json?.challenge_url || json?.feedback_required === true) return true;

    const failed =
      status >= 400 ||
      json?.status === 'fail' ||
      (Array.isArray(json?.errors) && json.errors.length > 0);
    if (!failed) return false;

    const errText = [
      json?.message,
      json?.feedback_message,
      json?.feedback_title,
      json?.error_type,
      json?.error?.message,
      json?.errors?.[0]?.message,
      status >= 400 && !json ? raw : '',
    ]
      .filter(Boolean)
      .join(' ');

    return /feedback_required|challenge_required|checkpoint_required|rate[ _-]?limit|please wait a few minutes|try again later|action was blocked|we restrict certain activity/i.test(
      errText
    );
  }

  private static pushRawComment(
    c: any,
    out: IgCommentItem[],
    seen: Set<string>,
    maxComments: number
  ): void {
    if (!c || typeof c !== 'object' || out.length >= maxComments) return;
    const cid = String(c.pk || c.id || '');
    const text = typeof c.text === 'string' ? c.text.trim() : '';
    const u = c.user;
    if (cid && !seen.has(cid) && u?.username) {
      seen.add(cid);
      out.push({
        id: cid,
        text,
        likeCount: Number(c.comment_like_count) || 0,
        createdAt: Number(c.created_at_utc || c.created_at || 0),
        hasLiked: Boolean(c.has_liked_comment),
        user: {
          id: String(u.pk || u.id || ''),
          username: String(u.username),
          fullName: u.full_name ? String(u.full_name) : undefined,
          picUrl: u.profile_pic_url ? String(u.profile_pic_url) : undefined,
          isPrivate: Boolean(u.is_private),
          isVerified: Boolean(u.is_verified),
          latestReelMedia: Number(u.latest_reel_media) || undefined,
        },
      });
    }
    // Always capture inline reply commenters too (zero extra requests)
    const previews: any[] = Array.isArray(c.preview_child_comments)
      ? c.preview_child_comments
      : Array.isArray(c.child_comments)
        ? c.child_comments
        : [];
    for (const child of previews) {
      if (out.length >= maxComments) break;
      this.pushRawComment(child, out, seen, maxComments);
    }
  }

  /**
   * Fetches paginated real comments for a post or Reel.
   * Handles BOTH `next_min_id` (with `has_more_headload_comments`) and `next_max_id`
   * pagination cursors, plus optional threaded replies (`includeReplies: true`).
   * Pass `maxPages: 0` or `maxComments: 0` to pull ALL available comments.
   */
  public static async getComments(
    idOrCode: string,
    opts: {
      maxPages?: number;
      maxComments?: number;
      pageDelayMs?: number;
      includeReplies?: boolean;
      onPage?: (count: number, page: number) => void;
      shouldCancel?: () => boolean;
      /** Stops paging early once the caller has enough (e.g. enough unique commenters) */
      stopWhen?: (items: IgCommentItem[]) => boolean;
    } = {}
  ): Promise<IgCommentItem[]> {
    const pk = this.resolvePk(idOrCode);
    const unlimitedPages = opts.maxPages === 0 || opts.maxPages === Infinity;
    const unlimitedComments = opts.maxComments === 0 || opts.maxComments === Infinity;
    const maxPages = unlimitedPages ? 500 : Math.max(1, opts.maxPages ?? 2);
    const maxComments = unlimitedComments ? 100_000 : Math.max(10, opts.maxComments ?? 60);
    const pageDelayMs = Math.max(0, opts.pageDelayMs ?? 180);

    const out: IgCommentItem[] = [];
    const seen = new Set<string>();
    const seenCursors = new Set<string>();
    const parentsWithMoreReplies: string[] = [];
    let cursorParam: 'min_id' | 'max_id' | null = null;
    let cursorVal = '';

    for (let page = 0; page < maxPages && out.length < maxComments; page++) {
      if (opts.shouldCancel?.()) break;
      const params: Record<string, string> = {
        can_support_threading: 'true',
        permalink_enabled: 'false',
      };
      if (cursorParam && cursorVal) {
        params[cursorParam] = cursorVal;
      }

      const qs = new URLSearchParams(params).toString();
      const res = await fetch(`/api/v1/media/${encodeURIComponent(pk)}/comments/?${qs}`, {
        credentials: 'include',
        headers: this.headers(),
      });
      const raw = await res.text();
      const json = this.parse(raw);

      if (this.isRateLimitPayload(res.status, json, raw)) {
        throw new IgRateLimitError(
          this.message(json, res.status, raw) || 'Instagram temporarily rate-limited comments loading.',
          res.status,
          raw
        );
      }
      if (!res.ok || json?.status === 'fail') {
        throw new IgError(this.message(json, res.status, raw), res.status, raw);
      }

      const rawComments: any[] = Array.isArray(json?.comments) ? json.comments : [];
      const prevLen = out.length;
      for (const c of rawComments) {
        this.pushRawComment(c, out, seen, maxComments);
        if (opts.includeReplies) {
          const childCount = Number(c?.child_comment_count) || 0;
          const previewCount = Array.isArray(c?.preview_child_comments) ? c.preview_child_comments.length : 0;
          const cid = String(c?.pk || c?.id || '');
          if (cid && childCount > previewCount && !parentsWithMoreReplies.includes(cid)) {
            parentsWithMoreReplies.push(cid);
          }
        }
        if (out.length >= maxComments) break;
      }

      opts.onPage?.(out.length, page + 1);
      if (opts.stopWhen?.(out)) return out;

      // Instagram web frequently returns next_min_id + has_more_headload_comments:true
      // while setting has_more_comments:false. Always trust the returned cursor token!
      const rawMin = json?.next_min_id;
      const rawMax = json?.next_max_id;
      const nextMin = typeof rawMin === 'string' ? rawMin : rawMin ? JSON.stringify(rawMin) : '';
      const nextMax = typeof rawMax === 'string' ? rawMax : rawMax ? JSON.stringify(rawMax) : '';
      let nextParam: 'min_id' | 'max_id' | null = null;
      let nextVal = '';
      if (nextMin && !seenCursors.has(`min:${nextMin}`)) {
        nextParam = 'min_id';
        nextVal = nextMin;
        seenCursors.add(`min:${nextMin}`);
      } else if (nextMax && !seenCursors.has(`max:${nextMax}`)) {
        nextParam = 'max_id';
        nextVal = nextMax;
        seenCursors.add(`max:${nextMax}`);
      }

      if (!nextParam || !nextVal || (rawComments.length === 0 && out.length === prevLen)) break;
      cursorParam = nextParam;
      cursorVal = nextVal;

      if (page + 1 < maxPages && out.length < maxComments && pageDelayMs > 0) {
        if (opts.shouldCancel?.()) break;
        await sleep(pageDelayMs);
      }
    }

    // Fetch threaded reply commenters when requested so ALL commenters (including replies) are captured
    if (opts.includeReplies && parentsWithMoreReplies.length > 0 && out.length < maxComments) {
      let replyPageIdx = 0;
      for (const parentId of parentsWithMoreReplies) {
        if (opts.shouldCancel?.() || out.length >= maxComments) break;
        let childCursor = '';
        const seenChildCursors = new Set<string>();
        for (let cp = 0; cp < 12 && out.length < maxComments; cp++) {
          if (opts.shouldCancel?.()) break;
          const qs = childCursor ? `?max_id=${encodeURIComponent(childCursor)}` : '';
          try {
            const res = await fetch(
              `/api/v1/media/${encodeURIComponent(pk)}/comments/${encodeURIComponent(parentId)}/child_comments/${qs}`,
              { credentials: 'include', headers: this.headers() }
            );
            const raw = await res.text();
            const json = this.parse(raw);
            if (!res.ok || !json) break;
            const kids: any[] = Array.isArray(json.child_comments) ? json.child_comments : [];
            for (const kid of kids) {
              this.pushRawComment(kid, out, seen, maxComments);
              if (out.length >= maxComments) break;
            }
            replyPageIdx++;
            opts.onPage?.(out.length, replyPageIdx);
            if (opts.stopWhen?.(out)) return out;
            const nextChild = String(json.next_max_child_cursor || json.next_min_child_cursor || '');
            if (!nextChild || seenChildCursors.has(nextChild) || kids.length === 0) break;
            seenChildCursors.add(nextChild);
            childCursor = nextChild;
            if (pageDelayMs > 0) await sleep(Math.min(160, pageDelayMs));
          } catch {
            break;
          }
        }
      }
    }

    return out;
  }

  // ───────────────────────── commenter story discovery & seen ─────────────────────────

  private static storySeenMeta: StorySeenMeta | null = null;
  private static storySeenMetaLoaded = false;
  private static readonly SEEN_META_KEY = 'socialmodStorySeenMeta';

  private static storyQueryMeta: StorySeenMeta | null = null;
  private static storyQueryMetaLoaded = false;
  private static readonly QUERY_META_KEY = 'socialmodStoryQueryMeta';
  private static deadQueryDocIds = new Set<string>();
  private static bundleDiscoveryAttempted = false;

  public static async loadStorySeenMeta(): Promise<StorySeenMeta | null> {
    if (this.storySeenMetaLoaded) return this.storySeenMeta;
    this.storySeenMetaLoaded = true;
    try {
      const stored = await chrome.storage.local.get(this.SEEN_META_KEY);
      const m = stored?.[this.SEEN_META_KEY] as StorySeenMeta | undefined;
      if (m && typeof m.docId === 'string' && /^\d{6,}$/.test(m.docId)) {
        this.storySeenMeta = m;
      }
    } catch {
      // Ignored
    }
    return this.storySeenMeta;
  }

  public static rememberStorySeenMeta(meta: StorySeenMeta): void {
    if (!meta || !/^\d{6,}$/.test(String(meta.docId || ''))) return;
    const clean: StorySeenMeta = {
      docId: String(meta.docId),
      friendly: String(meta.friendly || 'PolarisStoriesV3SeenMutation'),
      varKeys: Array.isArray(meta.varKeys) ? meta.varKeys.slice(0, 20) : undefined,
      capturedAt: Date.now(),
    };
    this.storySeenMeta = clean;
    this.storySeenMetaLoaded = true;
    try {
      void chrome.storage.local.set({ [this.SEEN_META_KEY]: clean });
    } catch {
      // Ignored
    }
  }

  public static async loadStoryQueryMeta(): Promise<StorySeenMeta | null> {
    if (this.storyQueryMetaLoaded) return this.storyQueryMeta;
    this.storyQueryMetaLoaded = true;
    try {
      const stored = await chrome.storage.local.get(this.QUERY_META_KEY);
      const m = stored?.[this.QUERY_META_KEY] as StorySeenMeta | undefined;
      if (m && typeof m.docId === 'string' && /^\d{6,}$/.test(m.docId)) {
        this.storyQueryMeta = m;
      }
    } catch {
      // Ignored
    }
    return this.storyQueryMeta;
  }

  public static rememberStoryQueryMeta(meta: StorySeenMeta): void {
    if (!meta || !/^\d{6,}$/.test(String(meta.docId || ''))) return;
    const clean: StorySeenMeta = {
      docId: String(meta.docId),
      friendly: String(meta.friendly || 'PolarisStoriesV3ReelPageStandaloneQuery'),
      varKeys: Array.isArray(meta.varKeys) ? meta.varKeys.slice(0, 20) : undefined,
      providedVars: Array.isArray(meta.providedVars)
        ? meta.providedVars.filter((k) => typeof k === 'string' && k.startsWith('__relay_internal__pv__')).slice(0, 10)
        : undefined,
      capturedAt: Date.now(),
    };
    // The Gallery query takes a different variable contract; never cache it as the batch query
    if (!this.isStandaloneStoryQuery(clean)) return;
    this.storyQueryMeta = clean;
    this.storyQueryMetaLoaded = true;
    this.deadQueryDocIds.delete(clean.docId);
    try {
      void chrome.storage.local.set({ [this.QUERY_META_KEY]: clean });
    } catch {
      // Ignored
    }
  }

  public static hasCapturedStorySeenMeta(): boolean {
    return Boolean(this.storySeenMeta?.docId);
  }

  /** Asks the MAIN-world interceptor to probe window.require / requireLazy for live Relay doc_ids. */
  private static async probeLiveStoryOps(): Promise<void> {
    await Promise.all([this.loadStoryQueryMeta(), this.loadStorySeenMeta()]);
    if (this.storyQueryMeta?.docId && this.storySeenMeta?.docId) return;
    try {
      window.postMessage({ source: 'INSTAMOD_ISOLATED', action: 'PROBE_STORY_OPS' }, '*');
      await sleep(320);
    } catch {
      // Ignored
    }
  }

  /** Collects loaded Instagram static JS bundle URLs and asks background.ts to extract live Relay doc_ids. */
  private static async discoverOpsFromScripts(extraUrls: string[] = []): Promise<void> {
    if (this.bundleDiscoveryAttempted && this.storyQueryMeta?.docId && this.storySeenMeta?.docId) return;
    this.bundleDiscoveryAttempted = true;
    const urls: string[] = [...extraUrls];
    try {
      document.querySelectorAll<HTMLScriptElement>('script[src*="cdninstagram.com"]').forEach((s) => {
        if (s.src) urls.push(s.src);
      });
      document.querySelectorAll<HTMLLinkElement>('link[href*="cdninstagram.com"][as="script"]').forEach((l) => {
        if (l.href) urls.push(l.href);
      });
      // Lazily loaded chunks (where the stories query lives) only show up as resource entries
      for (const e of performance.getEntriesByType('resource')) {
        if (/\.cdninstagram\.com\/.+\.js/.test(e.name)) urls.push(e.name);
      }
    } catch {
      // Ignored
    }
    if (!urls.length) return;
    try {
      const res = await chrome.runtime.sendMessage({ action: 'DISCOVER_IG_STORY_OPS', scriptUrls: urls });
      if (res?.ok && res.ops) {
        if (res.ops.query?.docId) this.rememberStoryQueryMeta(res.ops.query);
        if (res.ops.seen?.docId) this.rememberStorySeenMeta(res.ops.seen);
      }
    } catch {
      // Ignored
    }
  }

  private static parseReelNode(raw: any): IgUserStoryReel | null {
    if (!raw || typeof raw !== 'object') return null;
    const node = raw.reel && typeof raw.reel === 'object' ? raw.reel : raw;
    const items: any[] = Array.isArray(node.items) ? node.items : [];
    if (!items.length) return null;
    const user = node.user || items[0]?.user;
    const ownerId = String(user?.pk || user?.id || node.id || '').split(':')[0];
    if (!/^\d+$/.test(ownerId)) return null;
    const seenWatermark = Number(node.seen) || 0;
    const slides: IgStorySlide[] = [];
    for (const it of items) {
      const pk = String(it?.pk || String(it?.id || '').split('_')[0] || '');
      if (!/^\d+$/.test(pk)) continue;
      const takenAt = Number(it?.taken_at) || 0;
      slides.push({
        id: String(it?.id || `${pk}_${ownerId}`),
        pk,
        takenAt,
        mediaType: Number(it?.media_type) || 1,
        isSeen: seenWatermark > 0 && takenAt > 0 && takenAt <= seenWatermark,
      });
    }
    if (!slides.length) return null;
    return {
      ownerId,
      reelId: String(node.id || ownerId),
      username: String(user?.username || ''),
      fullName: user?.full_name ? String(user.full_name) : undefined,
      picUrl: user?.profile_pic_url ? String(user.profile_pic_url) : undefined,
      seenWatermark,
      seenKnown: node.seen !== undefined && node.seen !== null && Number.isFinite(Number(node.seen)),
      slides,
    };
  }

  /** Deeply extracts story reels from REST, GraphQL (xdt_api__v1__feed__reels_media), or SSR JSON. */
  private static extractReelsFromPayload(json: any, maxDepth = 10): IgUserStoryReel[] {
    if (!json || typeof json !== 'object') return [];
    const out: IgUserStoryReel[] = [];
    const seenOwners = new Set<string>();
    const visited = new WeakSet<object>();

    const walk = (obj: any, depth: number) => {
      if (!obj || typeof obj !== 'object' || depth > maxDepth || visited.has(obj)) return;
      visited.add(obj);

      if (Array.isArray(obj)) {
        for (const el of obj) walk(el, depth + 1);
        return;
      }

      if (Array.isArray(obj.items) && (obj.user || obj.id || obj.latest_reel_media !== undefined || obj.expiring_at !== undefined)) {
        const parsed = this.parseReelNode(obj);
        if (parsed && !seenOwners.has(parsed.ownerId)) {
          seenOwners.add(parsed.ownerId);
          out.push(parsed);
          return;
        }
      }

      for (const key of Object.keys(obj)) {
        if (key === 'extensions' || key === 'captions') continue;
        walk(obj[key], depth + 1);
      }
    };

    walk(json, 0);
    return out;
  }

  /**
   * Last known-good persisted ids (verified live on 2026-11-30). Used only when the
   * live module probe / bundle scan cannot resolve the current ones.
   * Note: `PolarisStoriesV3ReelPageGalleryQuery` takes different variables
   * (initial_reel_id, reel_ids, first, last), so it is never used here.
   */
  private static readonly STORY_QUERY_FALLBACK: StorySeenMeta = {
    docId: '39989351314045574',
    friendly: 'PolarisStoriesV3ReelPageStandaloneQuery',
    varKeys: ['reel_ids_arr', 'is_highlight', 'media_id'],
    providedVars: ['__relay_internal__pv__PolarisCommunityNoteStoriesLabelEnabledrelayprovider'],
  };
  /** The web app's own story seen mutation (captured live 2026-12-03). */
  private static readonly STORY_SEEN_FALLBACK: StorySeenMeta = {
    docId: '26234228992942885',
    friendly: 'PolarisStoriesV3SeenMutation',
    varKeys: ['reelId', 'reelMediaId', 'reelMediaOwnerId', 'reelMediaTakenAt', 'viewSeenAt'],
  };
  private static readonly STORY_QUERY_BATCH = 10;

  private static isStandaloneStoryQuery(meta: StorySeenMeta | null | undefined): meta is StorySeenMeta {
    return Boolean(meta?.docId && /StandaloneQuery|ReelsMediaQuery/i.test(meta.friendly || '') && !/Gallery/i.test(meta.friendly || ''));
  }

  /**
   * Builds the full variable set the Standalone stories query requires. Relay "provided
   * variables" (`__relay_internal__pv__*`) are mandatory: omitting them makes the server
   * answer `missing_required_variable_value` for every reel.
   */
  private static buildStoryQueryVars(meta: StorySeenMeta, ids: string[]): Record<string, unknown> {
    const vars: Record<string, unknown> = { reel_ids_arr: ids, is_highlight: false, media_id: null };
    const pvs = new Set<string>([
      ...(this.STORY_QUERY_FALLBACK.providedVars || []),
      ...(meta.providedVars || []),
      ...(meta.varKeys || []).filter((k) => k.startsWith('__relay_internal__pv__')),
    ]);
    for (const k of pvs) vars[k] = true;
    return vars;
  }

  /** Runs one Standalone stories query for up to 10 user ids. */
  private static async queryStoriesBatch(
    meta: StorySeenMeta,
    ids: string[]
  ): Promise<{ ok: boolean; reels: IgUserStoryReel[]; deadDocId: boolean; error?: string }> {
    const r = await this.post('/api/graphql', {
      fb_api_caller_class: 'RelayModern',
      fb_api_req_friendly_name: meta.friendly || 'PolarisStoriesV3ReelPageStandaloneQuery',
      doc_id: meta.docId,
      variables: JSON.stringify(this.buildStoryQueryVars(meta, ids)),
      server_timestamps: 'true',
    });
    if (this.isRateLimitPayload(r.status, r.json, r.raw)) {
      throw new IgRateLimitError(this.message(r.json, r.status, r.raw) || 'Instagram rate-limited story checks.', r.status, r.raw);
    }
    const root = r.json?.data?.xdt_api__v1__feed__reels_media;
    const errors: any[] = Array.isArray(r.json?.errors) ? r.json.errors : [];
    if (r.status === 200 && root && typeof root === 'object' && !errors.length) {
      return { ok: true, reels: this.extractReelsFromPayload(root), deadDocId: false };
    }
    const errText = errors.map((e) => String(e?.message || '')).join(' | ') || `HTTP ${r.status}`;
    // A rotated/unknown doc_id or a changed variable contract: never retry this id again
    const deadDocId =
      r.status === 400 ||
      /missing_required|persisted|unknown (?:query|doc)|not found|invalid (?:doc|query)/i.test(errText) ||
      (r.status === 200 && !root);
    return { ok: false, reels: [], deadDocId, error: errText.slice(0, 200) };
  }

  /** Tries the live (captured or discovered) Standalone query first, then the verified fallback. */
  private static async tryGraphqlReelsBatch(
    ids: string[]
  ): Promise<{ ok: boolean; reels: IgUserStoryReel[]; error?: string }> {
    const candidates: StorySeenMeta[] = [];
    if (this.isStandaloneStoryQuery(this.storyQueryMeta) && !this.deadQueryDocIds.has(this.storyQueryMeta.docId)) {
      candidates.push(this.storyQueryMeta);
    }
    const fb = this.STORY_QUERY_FALLBACK;
    if (!this.deadQueryDocIds.has(fb.docId) && !candidates.some((c) => c.docId === fb.docId)) {
      candidates.push(fb);
    }

    let lastError = candidates.length ? '' : 'no usable stories query id';
    for (const cand of candidates) {
      const res = await this.queryStoriesBatch(cand, ids);
      if (res.ok) {
        if (cand.docId !== this.storyQueryMeta?.docId) this.rememberStoryQueryMeta(cand);
        return { ok: true, reels: res.reels };
      }
      lastError = res.error || lastError;
      if (res.deadDocId) {
        this.deadQueryDocIds.add(cand.docId);
        if (this.storyQueryMeta?.docId === cand.docId) {
          this.storyQueryMeta = null;
          try {
            void chrome.storage.local.remove(this.QUERY_META_KEY);
          } catch {
            // Ignored
          }
        }
      } else {
        // Transient failure (5xx, network): don't burn the remaining candidates on it
        break;
      }
    }
    return { ok: false, reels: [], error: lastError };
  }

  /** One-shot REST batch fallback (`reel_ids` repeated). Returns null when the endpoint is unusable. */
  private static async tryRestReelsBatch(ids: string[]): Promise<IgUserStoryReel[] | null> {
    try {
      const qs = ids.map((id) => `reel_ids=${encodeURIComponent(id)}`).join('&');
      const res = await fetch(`/api/v1/feed/reels_media/?${qs}`, { credentials: 'include', headers: this.headers() });
      const raw = await res.text();
      const json = this.parse(raw);
      if (this.isRateLimitPayload(res.status, json, raw)) {
        throw new IgRateLimitError(this.message(json, res.status, raw), res.status, raw);
      }
      if (!res.ok || !json || json.status === 'fail' || (json.reels === undefined && json.reels_media === undefined)) return null;
      return this.extractReelsFromPayload(json);
    } catch (err) {
      if (err instanceof IgRateLimitError) throw err;
      return null;
    }
  }

  /**
   * Finds which of the given users have an active story, and returns their reels.
   *
   * Every user ends in exactly one bucket, so "checked, no story" is never confused with
   * "the check failed":
   *  - `reels`   — users with an active story (items + `seen` watermark included)
   *  - `checked` — users whose batch succeeded (with or without a story)
   *  - `failed`  — users whose batch failed; `error` carries the last reason
   *
   * Strategy: GraphQL Standalone query, 10 users per request. If the id is stale, the live
   * id is resolved once (MAIN-world module probe, then bundle scan) and retried; REST batch
   * is a last resort. Two consecutive failed batches stop the run instead of hammering.
   */
  public static async discoverStories(
    usersInput: Array<string | { id: string; username?: string }>,
    opts: {
      shouldCancel?: () => boolean;
      onProgress?: (p: { checked: number; failed: number; total: number; found: number }) => void;
      /** Pause between 10-user batches (default 350 ms; Turbo uses less) */
      batchDelayMs?: number;
    } = {}
  ): Promise<{ reels: IgUserStoryReel[]; checked: number; failed: number; total: number; error?: string; aborted: boolean }> {
    const users: Array<{ id: string; username: string }> = [];
    const seenInput = new Set<string>();
    for (const item of usersInput) {
      const id = String(typeof item === 'string' ? item : item?.id || '').trim();
      const username = typeof item === 'string' ? '' : String(item?.username || '').trim();
      if (!/^\d+$/.test(id) || seenInput.has(id)) continue;
      seenInput.add(id);
      users.push({ id, username });
    }
    const total = users.length;
    const reels: IgUserStoryReel[] = [];
    if (!total) return { reels, checked: 0, failed: 0, total, aborted: false };

    await this.probeLiveStoryOps();

    const usernameById = new Map(users.map((u) => [u.id, u.username]));
    const seenOwners = new Set<string>();
    let checked = 0;
    let failed = 0;
    let lastError = '';
    let consecutiveFails = 0;
    let didDiscovery = false;
    let aborted = false;
    let method: 'graphql' | 'rest' = 'graphql';
    const B = this.STORY_QUERY_BATCH;

    const report = () => opts.onProgress?.({ checked, failed, total, found: reels.length });

    for (let i = 0; i < total; i += B) {
      if (opts.shouldCancel?.()) break;
      const ids = users.slice(i, i + B).map((u) => u.id);

      let res = await this.tryGraphqlReelsBatch(ids);
      if (!res.ok && !didDiscovery && !opts.shouldCancel?.()) {
        didDiscovery = true;
        this.storyQueryMetaLoaded = true;
        window.postMessage({ source: 'INSTAMOD_ISOLATED', action: 'PROBE_STORY_OPS' }, '*');
        await sleep(400);
        if (!this.isStandaloneStoryQuery(this.storyQueryMeta) || this.deadQueryDocIds.has(this.storyQueryMeta.docId)) {
          this.bundleDiscoveryAttempted = false;
          await this.discoverOpsFromScripts();
        }
        res = await this.tryGraphqlReelsBatch(ids);
      }
      let batch: IgUserStoryReel[] | null = res.ok ? res.reels : null;
      if (!batch && !opts.shouldCancel?.()) {
        batch = await this.tryRestReelsBatch(ids);
        if (batch) method = 'rest';
      }

      if (batch) {
        consecutiveFails = 0;
        checked += ids.length;
        const wanted = new Set(ids);
        for (const reel of batch) {
          if (!wanted.has(reel.ownerId) || seenOwners.has(reel.ownerId)) continue;
          if (!reel.username) reel.username = usernameById.get(reel.ownerId) || reel.ownerId;
          seenOwners.add(reel.ownerId);
          reels.push(reel);
        }
      } else {
        failed += ids.length;
        lastError = res.error || 'stories request failed';
        if (++consecutiveFails >= 2) {
          failed += Math.max(0, total - i - ids.length);
          aborted = true;
          report();
          break;
        }
        await sleep(1500);
      }
      report();

      const gap = Math.max(0, opts.batchDelayMs ?? 350);
      if (i + B < total && gap > 0 && !opts.shouldCancel?.()) await sleep(gap);
    }

    console.info(
      `[SocialMod Stories] total=${total} checked=${checked} failed=${failed} withStory=${reels.length} via=${method}${lastError ? ` lastError="${lastError}"` : ''}`
    );
    return { reels, checked, failed, total, error: lastError || undefined, aborted };
  }

  /**
   * Asks Instagram, after viewing, whether each story is recorded as seen by this account.
   * Instagram keeps a per-viewer `seen` watermark for every reel (it is what turns the story
   * ring grey and what puts you in the author's viewers list). A view is `confirmed` only
   * when that server watermark has reached the slide's `taken_at`; `unconfirmed` when
   * Instagram answered but the watermark is behind; `unknown` when no answer carried the
   * field (story expired, request failed, or the response omitted `seen`).
   */
  public static async verifyStoriesSeen(
    items: Array<{ ownerId: string; takenAt: number }>,
    opts: { shouldCancel?: () => boolean; batchDelayMs?: number; onProgress?: (done: number, total: number) => void } = {}
  ): Promise<Map<string, StorySeenVerdict>> {
    const expected = new Map<string, number>();
    for (const it of items) {
      if (!/^\d+$/.test(it.ownerId)) continue;
      expected.set(it.ownerId, Math.max(expected.get(it.ownerId) || 0, Math.floor(it.takenAt)));
    }
    const ids = Array.from(expected.keys());
    const out = new Map<string, StorySeenVerdict>();
    const B = this.STORY_QUERY_BATCH;
    const gap = Math.max(0, opts.batchDelayMs ?? 300);

    for (let i = 0; i < ids.length; i += B) {
      if (opts.shouldCancel?.()) break;
      const batch = ids.slice(i, i + B);
      const byOwner = new Map<string, IgUserStoryReel>();
      try {
        const gql = await this.tryGraphqlReelsBatch(batch);
        if (gql.ok) for (const r of gql.reels) if (r.seenKnown) byOwner.set(r.ownerId, r);
        // REST reels_media always carries `seen`: use it for anything GraphQL left unanswered,
        // and as a second opinion when GraphQL says "not seen"
        const missing = batch.filter((id) => {
          const r = byOwner.get(id);
          return !r || r.seenWatermark < (expected.get(id) || 0);
        });
        if (missing.length && !opts.shouldCancel?.()) {
          const rest = await this.tryRestReelsBatch(missing);
          if (rest) {
            for (const r of rest) {
              if (!r.seenKnown) continue;
              const prev = byOwner.get(r.ownerId);
              if (!prev || r.seenWatermark > prev.seenWatermark) byOwner.set(r.ownerId, r);
            }
          }
          // The app host's reels_media (what the mobile app reads) as a third opinion
          const still = batch.filter((id) => {
            const r = byOwner.get(id);
            return !r || r.seenWatermark < (expected.get(id) || 0);
          });
          if (still.length && !opts.shouldCancel?.()) {
            const h = await this.hostRequest('GET', `/api/v1/feed/reels_media/?${still.map((id) => `reel_ids=${id}`).join('&')}`);
            if (h.ok && h.json) {
              for (const r of this.extractReelsFromPayload(h.json)) {
                if (!r.seenKnown) continue;
                const prev = byOwner.get(r.ownerId);
                if (!prev || r.seenWatermark > prev.seenWatermark) byOwner.set(r.ownerId, r);
              }
            }
          }
        }
      } catch {
        // Rate limit or network: leave this batch as unknown rather than guessing
      }
      for (const id of batch) {
        const reel = byOwner.get(id);
        const want = expected.get(id) || 0;
        out.set(id, !reel ? 'unknown' : reel.seenWatermark >= want && want > 0 ? 'confirmed' : 'unconfirmed');
      }
      opts.onProgress?.(Math.min(ids.length, i + B), ids.length);
      if (i + B < ids.length && gap > 0) await sleep(gap);
    }
    for (const id of ids) if (!out.has(id)) out.set(id, 'unknown');
    return out;
  }

  /** Back-compat wrapper: only the reels. Prefer `discoverStories` to see failures. */
  public static async fetchReelsMedia(
    usersInput: Array<string | { id: string; username?: string }>,
    opts: { shouldCancel?: () => boolean; onProgress?: (checked: number, total: number, found: number) => void } = {}
  ): Promise<IgUserStoryReel[]> {
    const res = await this.discoverStories(usersInput, {
      shouldCancel: opts.shouldCancel,
      onProgress: (p) => opts.onProgress?.(p.checked + p.failed, p.total, p.found),
    });
    return res.reels;
  }

  /** Raw outcome of the last seen request, for the diagnostic report (no cookies or tokens). */
  public static lastSeenDebug: { method: SeenMethod; status: number; body: string; docId?: string; friendly?: string } | null = null;

  /** Ways to tell Instagram a story was viewed, in default trial order. */
  public static readonly SEEN_METHODS: SeenMethod[] = ['graphql', 'v2host', 'v2', 'webroot'];

  /** i.instagram.com request relayed by the background (same session cookies, whitelisted paths). */
  public static async hostRequest(
    method: 'GET' | 'POST',
    path: string,
    body?: string
  ): Promise<{ ok: boolean; status: number; body: string; json: any }> {
    try {
      const res = (await chrome.runtime.sendMessage({ action: 'IG_HOST_REQUEST', method, path, body, csrf: this.csrf() })) as
        | { ok: boolean; status: number; body: string }
        | undefined;
      const text = String(res?.body || '');
      return { ok: Boolean(res?.ok), status: Number(res?.status) || 0, body: text, json: this.parse(text) };
    } catch (err: any) {
      return { ok: false, status: 0, body: String(err?.message || err), json: null };
    }
  }

  /** App-style batched seen payload (`/api/v2/media/seen/`), form-encoded as `signed_body`. */
  private static v2SeenBody(ownerId: string, pk: string, taken: number, nowSec: number): string {
    const payload = {
      reels: { [`${pk}_${ownerId}_${ownerId}`]: [`${taken}_${nowSec}`] },
      container_module: 'feed_timeline',
      reel_media_skipped: {},
      live_vods: {},
      live_vods_skipped: {},
      nuxes: {},
      nuxes_skipped: {},
      _uid: this.myId(),
      _csrftoken: this.csrf(),
    };
    return new URLSearchParams({ signed_body: `SIGNATURE.${JSON.stringify(payload)}` }).toString();
  }

  /**
   * Marks a single story slide as seen so the account appears in the author's viewers list.
   * `auto` tries GraphQL then the app endpoint. Every method counts only on an explicit
   * success reply: GraphQL needs a non-null data root without errors (Instagram answers
   * `{"data":{"...":null}}` when it ignores the mutation), REST needs `status: "ok"`.
   * Whether Instagram really recorded the view is checked separately (verifyStoriesSeen).
   */
  public static async markStorySeen(
    ownerId: string,
    storyPk: string,
    takenAtSec: number,
    reelId?: string,
    opts: { method?: 'auto' | SeenMethod } = {}
  ): Promise<{ via: SeenMethod }> {
    const cleanOwner = String(ownerId || '').trim();
    const cleanPk = String(storyPk || '').split('_')[0].trim();
    if (!/^\d+$/.test(cleanOwner) || !/^\d+$/.test(cleanPk)) {
      throw new IgError('Invalid story or owner ID.');
    }
    const nowSec = Math.floor(Date.now() / 1000);
    const taken = takenAtSec > 0 ? Math.floor(takenAtSec) : nowSec - 60;
    const rid = reelId || cleanOwner;
    const order: SeenMethod[] = !opts.method || opts.method === 'auto' ? ['graphql', 'v2host'] : [opts.method];
    let lastError = '';

    for (const m of order) {
      const r = await this.sendSeen(m, cleanOwner, cleanPk, taken, nowSec, rid);
      this.lastSeenDebug = { method: m, status: r.status, body: r.raw.slice(0, 700), docId: r.docId, friendly: r.friendly };
      if (this.isRateLimitPayload(r.status, r.json, r.raw)) {
        throw new IgRateLimitError(this.message(r.json, r.status, r.raw) || 'Instagram rate-limited story views.', r.status, r.raw);
      }
      if (r.accepted) return { via: m };
      lastError = this.message(r.json, r.status, r.raw);
    }
    throw new IgError(lastError || 'Story seen request was not accepted.');
  }

  private static async sendSeen(
    m: SeenMethod,
    owner: string,
    pk: string,
    taken: number,
    nowSec: number,
    rid: string
  ): Promise<{ status: number; json: any; raw: string; accepted: boolean; docId?: string; friendly?: string }> {
    if (m === 'graphql') {
      let meta = await this.loadStorySeenMeta();
      if (!meta?.docId) {
        await this.probeLiveStoryOps();
        if (!this.storySeenMeta?.docId && !this.bundleDiscoveryAttempted) {
          await this.discoverOpsFromScripts();
        }
        meta = this.storySeenMeta || this.STORY_SEEN_FALLBACK;
      }
      const variables: Record<string, unknown> = {
        reelId: rid,
        reelMediaId: pk,
        reelMediaOwnerId: owner,
        reelMediaTakenAt: taken,
        viewSeenAt: nowSec,
      };
      if (meta.varKeys?.includes('skippedMediaIds')) variables.skippedMediaIds = [];
      const friendly = meta.friendly || 'PolarisAPIReelSeenMutation';
      const r = await this.post('/api/graphql', {
        fb_api_caller_class: 'RelayModern',
        fb_api_req_friendly_name: friendly,
        doc_id: meta.docId,
        variables: JSON.stringify(variables),
        server_timestamps: 'true',
      });
      const data = r.json?.data;
      const roots = data && typeof data === 'object' ? Object.values(data) : [];
      const accepted =
        r.status === 200 && roots.length > 0 && roots.some((v) => v !== null && v !== undefined) && !r.json?.errors?.length;
      if (!accepted && (r.status === 400 || r.json?.errors?.length)) {
        this.storySeenMeta = null;
        try {
          void chrome.storage.local.remove(this.SEEN_META_KEY);
        } catch {
          // Ignored
        }
      }
      return { ...r, accepted, docId: meta.docId, friendly };
    }

    if (m === 'v2' || m === 'v2host') {
      const path = '/api/v2/media/seen/?reel=1&live_vod=0';
      const body = this.v2SeenBody(owner, pk, taken, nowSec);
      if (m === 'v2host') {
        const h = await this.hostRequest('POST', path, body);
        return { status: h.status, json: h.json, raw: h.body, accepted: h.status === 200 && h.json?.status === 'ok' };
      }
      const res = await fetch(path, {
        method: 'POST',
        credentials: 'include',
        headers: this.headers({ 'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8' }),
        body,
      });
      const raw = await res.text();
      const json = this.parse(raw);
      return { status: res.status, json, raw, accepted: res.status === 200 && json?.status === 'ok' };
    }

    // webroot: the older web beacon at the site root
    const r = await this.post('/stories/reel/seen', {
      reelMediaId: pk,
      reelMediaOwnerId: owner,
      reelId: rid,
      reelMediaTakenAt: String(taken),
      viewSeenAt: String(nowSec),
    });
    return { ...r, accepted: r.status >= 200 && r.status < 300 && r.json?.status === 'ok' };
  }

  /** The web app's story like mutation (captured live 2026-12-03). */
  private static readonly STORY_LIKE_DOC = { docId: '26938887309082050', friendly: 'usePolarisStoriesV4LikeMutationLikeMutation' };
  private static likeMutationSeq = 0;

  /**
   * Likes one story slide exactly the way the web app does. A like is recorded instantly and
   * lists you (with a heart) in the author's viewers list.
   */
  public static async likeStory(mediaPk: string): Promise<void> {
    const pk = String(mediaPk || '').split('_')[0].trim();
    if (!/^\d+$/.test(pk)) throw new IgError('Invalid story ID.');
    const actor = await this.actorId();
    if (!actor) throw new IgError('Could not read the Instagram session token (fb_dtsg). Reload Instagram and try again.');
    const r = await this.post('/api/graphql', {
      fb_api_caller_class: 'RelayModern',
      fb_api_req_friendly_name: this.STORY_LIKE_DOC.friendly,
      doc_id: this.STORY_LIKE_DOC.docId,
      variables: JSON.stringify({ input: { actor_id: actor, client_mutation_id: String(++this.likeMutationSeq), media_id: pk } }),
      server_timestamps: 'true',
    });
    if (this.isRateLimitPayload(r.status, r.json, r.raw)) {
      throw new IgRateLimitError(this.message(r.json, r.status, r.raw) || 'Instagram temporarily restricted likes.', r.status, r.raw);
    }
    if (r.status === 200 && r.json?.data?.xig_send_story_like && !r.json?.errors?.length) return;
    throw new IgError(r.json?.errors?.[0]?.message || this.message(r.json, r.status, r.raw), r.status, r.raw);
  }

  /** Reads one reel through the REST shapes (`reels`, `reels_media`, or `reel`). */
  private static reelFromRest(json: any, ownerId: string): IgUserStoryReel | undefined {
    if (!json) return undefined;
    if (json.reel) {
      const r = this.parseReelNode(json.reel);
      if (r?.ownerId === ownerId) return r;
    }
    return this.extractReelsFromPayload(json).find((r) => r.ownerId === ownerId);
  }

  /**
   * Reads one account's reel `seen` watermark from every source separately: web GraphQL,
   * www REST reels_media, www user story feed, and the app host's reels_media.
   */
  public static async readSeenAll(ownerId: string): Promise<Record<SeenReader, SeenReading>> {
    const blank = (): SeenReading => ({ ok: false, status: 0, known: false });
    const out: Record<SeenReader, SeenReading> = { graphql: blank(), rest: blank(), userStory: blank(), host: blank() };
    const take = (key: SeenReader, reel: IgUserStoryReel | undefined) => {
      if (reel?.seenKnown) {
        out[key].known = true;
        out[key].seen = reel.seenWatermark;
      }
    };
    /** Summarises a reply so the report shows where `seen` is (or is not) */
    const shape = (raw: string, json: any): string => {
      if (!json) return /^\s*</.test(raw) ? 'html page (not an API route)' : `unparsed: ${raw.slice(0, 160)}`;
      const top = Object.keys(json).slice(0, 12).join(',');
      const reelObj =
        json.reel ||
        (json.reels && typeof json.reels === 'object' ? Object.values(json.reels)[0] : undefined) ||
        (Array.isArray(json.reels_media) ? json.reels_media[0] : undefined);
      if (!reelObj || typeof reelObj !== 'object') return `top=[${top}] no reel object; ${raw.slice(0, 200)}`;
      const r = reelObj as Record<string, unknown>;
      const items = Array.isArray(r.items) ? r.items.length : 'none';
      return `top=[${top}] reelKeys=[${Object.keys(r).slice(0, 30).join(',')}] seen=${JSON.stringify(r.seen)} items=${items}`;
    };
    try {
      const g = await this.tryGraphqlReelsBatch([ownerId]);
      out.graphql.ok = g.ok;
      out.graphql.status = g.ok ? 200 : 0;
      const reel = g.reels.find((r) => r.ownerId === ownerId);
      take('graphql', reel);
      if (!out.graphql.known) {
        out.graphql.detail = g.ok
          ? reel
            ? 'reel returned without a seen field'
            : `no reel for this account (${g.reels.length} reels returned)`
          : `query failed: ${g.error || 'unknown'}`;
      }
    } catch {
      // Left as not ok
    }
    for (const [key, url] of [
      ['rest', `/api/v1/feed/reels_media/?reel_ids=${ownerId}`],
      ['userStory', `/api/v1/feed/user/${ownerId}/story/`],
    ] as Array<[SeenReader, string]>) {
      try {
        const res = await fetch(url, { credentials: 'include', headers: this.headers() });
        out[key].status = res.status;
        out[key].ok = res.ok;
        const raw = await res.text();
        const json = this.parse(raw);
        take(key, this.reelFromRest(json, ownerId));
        if (!out[key].known) out[key].detail = shape(raw, json);
      } catch {
        // Left as not ok
      }
    }
    const h = await this.hostRequest('GET', `/api/v1/feed/reels_media/?reel_ids=${ownerId}`);
    out.host.status = h.status;
    out.host.ok = h.ok;
    take('host', this.reelFromRest(h.json, ownerId));
    if (!out.host.known) out.host.detail = shape(h.body, h.json);
    return out;
  }
}

function round(n: number): number {
  return Math.round(Math.min(1, Math.max(0, n)) * 10000) / 10000;
}

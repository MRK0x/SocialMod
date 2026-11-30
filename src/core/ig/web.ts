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
  private static dtsg: { token: string; at: number } | null = null;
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
    this.dtsg = { token, at: Date.now() };
    return token;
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
    const m = json?.message || json?.feedback_message || json?.error?.message || json?.errorSummary || json?.error_type;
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
    if (opts.dtsg !== false) {
      const dtsg = await this.fbDtsg();
      body.set('fb_dtsg', dtsg);
      body.set('jazoest', this.jazoest(dtsg));
    }
    const res = await fetch(path, {
      method: 'POST',
      credentials: 'include',
      headers: this.headers({ 'Content-Type': 'application/x-www-form-urlencoded' }),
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
    if (
      r.status === 429 ||
      r.json?.spam === true ||
      /feedback_required|challenge_required|checkpoint_required|try again later|action was blocked|restrict/i.test(r.raw)
    ) {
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
}

function round(n: number): number {
  return Math.round(Math.min(1, Math.max(0, n)) * 10000) / 10000;
}

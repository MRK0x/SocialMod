import { IgError, IgWeb, PlaceRef, PostTag, TrackAudio, TrackRef, UploadedMedia, UserRef } from '../core/ig/web';
import { StoryUploader } from '../core/story-uploader';
import { frameAt, renderPhoto, videoMeta } from '../ui/creator-studio';

/**
 * MCP tool implementations. They run in the content script of an
 * instagram.com tab (same-origin session), called by the background bridge.
 * Files arrive as base64 assets resolved by the local MCP server.
 */

export interface Asset {
  name: string;
  mime: string;
  b64: string;
}

type Args = Record<string, any>;

const places = new Map<string, PlaceRef>();
const tracks = new Map<string, TrackRef>();

function str(v: unknown): string {
  return typeof v === 'string' ? v.trim() : v == null ? '' : String(v);
}

function need(args: Args, key: string): string {
  const v = str(args[key]);
  if (!v) throw new IgError(`\`${key}\` is required`);
  return v;
}

function toFile(a: Asset): File {
  if (!a || typeof a.b64 !== 'string') throw new IgError('Media was not received. Pass a local file path or an http(s) URL.');
  const bin = atob(a.b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new File([bytes], a.name || 'media', { type: a.mime || 'application/octet-stream' });
}

const isVideo = (f: File) => /^video\//.test(f.type) || /\.(mp4|mov|m4v|webm)$/i.test(f.name);

function scheduleAt(v: unknown): number | null {
  const s = str(v);
  if (!s) return null;
  const t = new Date(s).getTime();
  if (!Number.isFinite(t)) throw new IgError('`schedule_at` must be an ISO date-time.');
  if (t < Date.now() + 14 * 60 * 1000) throw new IgError('`schedule_at` must be at least 15 minutes from now.');
  return Math.floor(t / 1000);
}

// ───────────────────────── shapers ─────────────────────────

function img(m: any): string | undefined {
  return m?.image_versions2?.candidates?.[0]?.url || m?.display_uri;
}

function shapePost(m: any): Record<string, unknown> {
  const type = m.media_type === 8 ? 'carousel' : m.media_type === 2 ? (m.product_type === 'clips' ? 'reel' : 'video') : 'photo';
  return {
    id: String(m.pk || m.id),
    shortcode: m.code,
    url: m.code ? `https://www.instagram.com/${type === 'reel' ? 'reel' : 'p'}/${m.code}/` : undefined,
    type,
    takenAt: m.taken_at ? new Date(m.taken_at * 1000).toISOString() : undefined,
    caption: m.caption?.text || '',
    likes: m.like_count,
    comments: m.comment_count,
    views: m.play_count ?? m.view_count ?? m.ig_play_count,
    owner: m.user?.username || m.owner?.username,
    thumbnail: img(m),
    slides: m.carousel_media_count || m.carousel_media?.length || undefined,
  };
}

function shapeUser(u: UserRef | any): Record<string, unknown> {
  return { id: String(u.id ?? u.pk), username: u.username, fullName: u.fullName ?? u.full_name ?? '', verified: !!(u.verified ?? u.is_verified) };
}

function shapeProfile(u: any): Record<string, unknown> {
  return {
    id: String(u.id || u.pk),
    username: u.username,
    fullName: u.full_name,
    bio: u.biography,
    links: (u.bio_links || []).map((l: any) => l.url).filter(Boolean),
    externalUrl: u.external_url || undefined,
    followers: u.follower_count,
    following: u.following_count,
    posts: u.media_count,
    reels: u.total_clips_count,
    verified: !!u.is_verified,
    private: !!u.is_private,
    business: !!u.is_business,
    professional: !!u.is_professional_account,
    category: u.category || undefined,
    accountType: u.account_type,
    profilePic: u.hd_profile_pic_url_info?.url || u.profile_pic_url,
    youFollow: u.friendship_status?.following,
    followsYou: u.friendship_status?.followed_by,
  };
}

/** Every downloadable file of a media item, original quality. */
export function mediaFiles(m: any): Array<{ url: string; ext: string }> {
  const one = (x: any) => {
    const v = x?.video_versions?.[0]?.url;
    if (v) return { url: v, ext: 'mp4' };
    const i = x?.image_versions2?.candidates?.[0]?.url;
    return i ? { url: i, ext: 'jpg' } : null;
  };
  const list = m?.carousel_media?.length ? m.carousel_media.map(one) : [one(m)];
  return list.filter(Boolean);
}

// ───────────────────────── publishing helpers ─────────────────────────

async function resolveUsers(names: unknown, max: number): Promise<UserRef[]> {
  const list = Array.isArray(names) ? names.map(str).filter(Boolean) : [];
  const out: UserRef[] = [];
  for (const n of list.slice(0, max)) out.push(await IgWeb.userByName(n));
  return out;
}

function placeFor(id: string): PlaceRef | null {
  if (!id) return null;
  return places.get(id) || { id, name: '', address: '' };
}

const ASPECTS: Record<string, number> = { '1:1': 1, '4:5': 0.8, '16:9': 1.91 };

async function uploadItem(file: File, aspect: string, target: 'carousel' | 'reel'): Promise<UploadedMedia> {
  const url = URL.createObjectURL(file);
  try {
    if (isVideo(file)) {
      const info = await videoMeta(url);
      const cover = await frameAt(url, 0.1);
      return await IgWeb.uploadVideo(file, cover, info, target);
    }
    const bmp = await createImageBitmap(file);
    const ratio = ASPECTS[aspect] || Math.min(1.91, Math.max(0.8, bmp.width / bmp.height));
    const { blob, width, height } = await renderPhoto(bmp, ratio, 'fill');
    return await IgWeb.uploadPhoto(blob, { width, height });
  } finally {
    URL.revokeObjectURL(url);
  }
}

function published(r: any, scheduled: boolean): Record<string, unknown> {
  const m = r?.media;
  return {
    done: true,
    scheduled,
    id: m?.pk ? String(m.pk) : undefined,
    url: m?.code ? `https://www.instagram.com/p/${m.code}/` : undefined,
  };
}

// ───────────────────────── tools ─────────────────────────

const TOOLS: Record<string, (args: Args, assets: Record<string, Asset | Asset[]>) => Promise<unknown>> = {
  async account_info() {
    const id = IgWeb.myId();
    if (!id) throw new IgError('Instagram is not signed in in this browser.');
    return shapeProfile(await IgWeb.profileById(id));
  },

  async profile_get(a) {
    const u = await IgWeb.userByName(need(a, 'username'));
    return shapeProfile(await IgWeb.profileById(u.id));
  },

  async posts_list(a) {
    const count = Math.min(50, Math.max(1, Number(a.count) || 12));
    const r = await IgWeb.posts(need(a, 'username').replace(/^@/, ''), count, str(a.cursor) || undefined);
    return { posts: r.items.map(shapePost), nextCursor: r.hasMore ? r.cursor : null };
  },

  async saved_list(a) {
    const r = await IgWeb.saved(str(a.cursor) || undefined);
    return { posts: r.items.map(shapePost), nextCursor: r.cursor || null };
  },

  async search(a) {
    const q = need(a, 'query');
    const type = str(a.type) || 'users';
    if (type === 'places') {
      const found = await IgWeb.searchPlaces(q);
      found.forEach((p) => places.set(p.id, p));
      return { places: found.map((p) => ({ location_id: p.id, name: p.name, address: p.address })) };
    }
    if (type === 'hashtag') {
      const r = await IgWeb.hashtagPosts(q);
      return { posts: r.items.map(shapePost), nextCursor: r.cursor || null };
    }
    return { users: (await IgWeb.searchUsers(q)).map(shapeUser) };
  },

  async hashtag_info(a) {
    const tags: string[] = (Array.isArray(a.tags) ? a.tags : []).map(str).filter(Boolean).slice(0, 30);
    if (!tags.length) throw new IgError('`tags` is required');
    const out: Array<Record<string, unknown>> = [];
    for (const t of tags) {
      try {
        out.push(await IgWeb.hashtagInfo(t));
      } catch (e: any) {
        out.push({ tag: t, error: e?.message || String(e) });
      }
      await new Promise((r) => setTimeout(r, 400));
    }
    return { hashtags: out };
  },

  async notifications_list() {
    const j = await IgWeb.notifications();
    const stories = [...(j?.new_stories || []), ...(j?.old_stories || [])].slice(0, 40);
    return {
      counts: j?.counts,
      items: stories.map((s: any) => ({
        type: s.story_type,
        text: s.args?.rich_text || s.args?.text,
        user: s.args?.profile_name,
        at: s.args?.timestamp ? new Date(s.args.timestamp * 1000).toISOString() : undefined,
      })),
    };
  },

  async follow_requests_list() {
    return { requests: (await IgWeb.followRequests()).map(shapeUser) };
  },

  async followers_list(a) {
    const type = str(a.type) === 'following' ? 'following' : 'followers';
    const limit = Math.min(500, Math.max(1, Number(a.limit) || 100));
    const id = str(a.username) ? (await IgWeb.userByName(str(a.username))).id : IgWeb.myId();
    const out: UserRef[] = [];
    let cursor: string | undefined;
    do {
      const page = await IgWeb.followPage(id, type, cursor);
      out.push(...page.users);
      cursor = page.cursor;
      if (cursor && out.length < limit) await new Promise((r) => setTimeout(r, 6000 + Math.random() * 5000));
    } while (cursor && out.length < limit);
    return { type, count: Math.min(out.length, limit), users: out.slice(0, limit).map(shapeUser), truncated: !!cursor };
  },

  async __whoami() {
    return { me: IgWeb.myId() };
  },

  /** Internal: one page for the background audience scanner. */
  async __follow_page(a) {
    const page = await IgWeb.followPage(IgWeb.myId(), str(a.type) === 'following' ? 'following' : 'followers', str(a.cursor) || undefined);
    return { me: IgWeb.myId(), users: page.users.map((u) => ({ id: u.id, username: u.username, fullName: u.fullName || '' })), cursor: page.cursor || null };
  },

  async friendship_status(a) {
    const names: string[] = (Array.isArray(a.usernames) ? a.usernames : []).map(str).filter(Boolean).slice(0, 50);
    const users = await resolveUsers(names, 50);
    const st = await IgWeb.friendshipStatus(users.map((u) => u.id));
    return {
      statuses: users.map((u) => ({
        username: u.username,
        youFollow: !!st[u.id]?.following,
        followsYou: !!st[u.id]?.followed_by,
        requested: !!st[u.id]?.outgoing_request,
      })),
    };
  },

  async my_stories() {
    const s = await IgWeb.myStories();
    return { stories: s.map((x) => ({ story_id: x.pk, takenAt: new Date(x.takenAt).toISOString(), type: x.isVideo ? 'video' : 'photo', viewers: x.viewers })) };
  },

  async story_viewers(a) {
    let id = str(a.story_id);
    if (!id) {
      const s = await IgWeb.myStories();
      if (!s.length) return { viewers: [], note: 'You have no active story.' };
      id = s[s.length - 1].pk;
    }
    const r = await IgWeb.storyViewers(id, str(a.cursor) || undefined);
    return { story_id: id, count: r.count, viewers: r.users.map(shapeUser), nextCursor: r.next || null };
  },

  async music_search(a) {
    const q = str(a.query);
    const found = q ? (await IgWeb.searchMusic(q)).tracks : (await IgWeb.forYouMusic()).tracks;
    found.forEach((t) => tracks.set(t.id, t));
    return {
      tracks: found.map((t) => ({ track_id: t.id, title: t.title, artist: t.artist, duration: Math.round(t.durationMs / 1000), explicit: t.explicit || undefined })),
    };
  },

  async location_search(a) {
    const found = await IgWeb.searchPlaces(need(a, 'query'));
    found.forEach((p) => places.set(p.id, p));
    return { places: found.map((p) => ({ location_id: p.id, name: p.name, address: p.address })) };
  },

  async publish_post(a, assets) {
    const files = ((assets.media as Asset[]) || []).map(toFile);
    if (!files.length) throw new IgError('`media` is required');
    if (files.length > 20) throw new IgError('A carousel holds at most 20 items.');
    const at = scheduleAt(a.schedule_at);
    const opts = {
      caption: str(a.caption),
      hideLikes: !!a.hide_likes,
      disableComments: !!a.disable_comments,
      location: placeFor(str(a.location_id)),
      collaborators: await resolveUsers(a.collaborators, 5),
      scheduleAt: at,
    };
    // People tags, grouped by carousel index
    const tagsBy = new Map<number, PostTag[]>();
    for (const t of Array.isArray(a.tags) ? a.tags : []) {
      const u = await IgWeb.userByName(str(t.username));
      const i = Math.max(0, Math.min(files.length - 1, Number(t.index) || 0));
      const list = tagsBy.get(i) || [];
      list.push({ userId: u.id, username: u.username, x: Number(t.x ?? 0.5), y: Number(t.y ?? 0.5) });
      tagsBy.set(i, list);
    }
    const aspect = str(a.aspect) || 'original';
    if (files.length === 1 && isVideo(files[0])) {
      const media = await uploadItem(files[0], aspect, 'reel');
      return published(await IgWeb.configureReel(media, { ...opts, shareToFeed: true }), !!at);
    }
    if (files.length === 1) {
      const media = await uploadItem(files[0], aspect, 'carousel');
      return published(await IgWeb.configurePhoto(media, opts, tagsBy.get(0) || []), !!at);
    }
    const children: Array<{ media: UploadedMedia; tags?: PostTag[] }> = [];
    for (let i = 0; i < files.length; i++) children.push({ media: await uploadItem(files[i], aspect, 'carousel'), tags: tagsBy.get(i) });
    return published(await IgWeb.configureCarousel(children, opts), !!at);
  },

  async publish_reel(a, assets) {
    const file = toFile(assets.video as Asset);
    if (!isVideo(file)) throw new IgError('`video` must be a video file.');
    const url = URL.createObjectURL(file);
    try {
      const info = await videoMeta(url);
      if (info.duration > 15 * 60 + 0.5) throw new IgError('Reels can be at most 15 minutes.');
      const cover = await frameAt(url, Number(a.cover_time) || 0.1);
      const at = scheduleAt(a.schedule_at);
      let track: TrackAudio | null = null;
      const tid = str(a.track_id);
      if (tid) track = await IgWeb.trackAudio(tracks.get(tid) || { id: tid, clusterId: tid, title: '', artist: '', durationMs: 0 });
      const media = await IgWeb.uploadVideo(file, cover, info, 'reel');
      const r = await IgWeb.configureReel(media, {
        caption: str(a.caption),
        hideLikes: !!a.hide_likes,
        disableComments: !!a.disable_comments,
        location: placeFor(str(a.location_id)),
        collaborators: await resolveUsers(a.collaborators, 5),
        scheduleAt: at,
        shareToFeed: a.share_to_feed !== false,
        track,
      });
      const m = r?.media;
      return { done: true, scheduled: !!at, id: m?.pk ? String(m.pk) : undefined, url: m?.code ? `https://www.instagram.com/reel/${m.code}/` : undefined, music: !!track };
    } finally {
      URL.revokeObjectURL(url);
    }
  },

  async publish_story(a, assets) {
    const file = toFile(assets.media as Asset);
    const link = str(a.link_url);
    if (link && !/^https?:\/\//i.test(link)) throw new IgError('`link_url` must start with http(s)://');
    const stickerFields: Record<string, string> = link
      ? { story_link_stickers: JSON.stringify([{ x: 0.5, y: 0.82, width: 0.42, height: 0.06, rotation: 0, link_type: 'web', url: link }]) }
      : {};
    const opts = { closeFriends: !!a.close_friends, stickerFields };
    if (isVideo(file)) {
      await StoryUploader.postVideo(file, opts);
    } else {
      const bmp = await createImageBitmap(file);
      await StoryUploader.postImage(bmp, { ...opts, fitMode: str(a.fit) === 'fill' ? 'fill' : 'fit' });
    }
    return { done: true, audience: a.close_friends ? 'close_friends' : 'everyone', link: link || undefined };
  },

  async dm_inbox(a) {
    const limit = Math.min(100, Math.max(1, Number(a.limit) || 20));
    const threads = (await IgWeb.dmInbox()).slice(0, limit);
    return {
      threads: threads.map((t: any) => ({
        thread_id: t.thread_key || t.thread_fbid || t.id,
        title: t.thread_title,
        group: !!t.is_group,
        folder: t.folder,
        users: (t.users || []).map((u: any) => u.username),
        lastActivity: t.last_activity_timestamp_ms ? new Date(Number(t.last_activity_timestamp_ms)).toISOString() : undefined,
        unread: !!t.marked_as_unread,
        muted: !!t.is_muted,
      })),
    };
  },

  async dm_thread(a) {
    const t = await IgWeb.dmThread(need(a, 'thread_id'));
    const byFbid = new Map<string, string>();
    for (const u of t.users || []) byFbid.set(String(u.interop_messaging_user_fbid || u.id), u.username);
    const edges = t.slide_messages?.edges || [];
    return {
      thread_id: t.thread_key,
      title: t.thread_title,
      users: (t.users || []).map((u: any) => u.username),
      messages: edges
        .map((e: any) => e.node)
        .filter(Boolean)
        .map((m: any) => ({
          from: byFbid.get(String(m.sender_fbid)) || (String(m.sender_fbid) === String(t.viewer?.interop_messaging_user_fbid) ? 'me' : m.sender_fbid),
          type: m.content?.__typename?.replace(/^SlideMessage/, '') || m.content_type,
          text:
            m.content?.text_body ||
            m.content?.text ||
            (m.content?.text_fragments || []).map((f: any) => f.plaintext).join('') ||
            undefined,
          at: m.timestamp_ms ? new Date(Number(m.timestamp_ms)).toISOString() : undefined,
        })),
    };
  },

  /** Internal: resolve download URLs; the background saves them. */
  async __resolve_media(a) {
    const raw = need(a, 'url');
    const code = raw.match(/instagram\.com\/(?:[^/]+\/)?(?:p|reel|reels|tv)\/([A-Za-z0-9_-]+)/)?.[1] || (/^[A-Za-z0-9_-]{5,15}$/.test(raw) ? raw : '');
    if (!code) throw new IgError('Pass an instagram.com/p/… or /reel/… URL, or a shortcode.');
    const m = await IgWeb.mediaInfo(IgWeb.shortcodeToPk(code));
    return { code, owner: m.user?.username || 'instagram', files: mediaFiles(m) };
  },

  async __resolve_profile(a) {
    const username = need(a, 'username').replace(/^@/, '');
    const limit = Math.min(100, Math.max(1, Number(a.limit) || 12));
    const out: Array<{ code: string; files: Array<{ url: string; ext: string }> }> = [];
    let cursor: string | undefined;
    do {
      const r = await IgWeb.posts(username, Math.min(12, limit - out.length), cursor);
      for (const m of r.items) {
        let full = m;
        if (m.media_type === 8 && !m.carousel_media?.length) full = await IgWeb.mediaInfo(String(m.pk)).catch(() => m);
        out.push({ code: m.code, files: mediaFiles(full) });
      }
      cursor = r.hasMore ? r.cursor : undefined;
      if (cursor && out.length < limit) await new Promise((res) => setTimeout(res, 2500 + Math.random() * 2000));
    } while (cursor && out.length < limit);
    return { username, posts: out.slice(0, limit) };
  },
};

export async function runTool(tool: string, args: Args, assets: Record<string, Asset | Asset[]> = {}): Promise<unknown> {
  const fn = TOOLS[tool];
  if (!fn) throw new IgError(`Unknown tool: ${tool}`);
  if (!IgWeb.myId()) throw new IgError('Instagram is not signed in in this browser. Open instagram.com and log in.');
  return fn(args || {}, assets || {});
}

/** Content-script listener: the background forwards MCP calls here. */
export function registerMcpHandlers(): void {
  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (msg?.action === 'MCP_PING') {
      sendResponse({ ok: true, user: IgWeb.myId() });
      return false;
    }
    if (msg?.action !== 'MCP_TOOL') return false;
    runTool(String(msg.tool), msg.args || {}, msg.assets || {})
      .then((result) => sendResponse({ ok: true, result }))
      .catch((e) => sendResponse({ ok: false, error: e?.message || String(e) }));
    return true;
  });
}

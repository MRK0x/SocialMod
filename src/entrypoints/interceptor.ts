import { ExtractedMediaData, TaggedUser } from '../types';
import { HiddenDetector } from '../core/hidden-detector';

/**
 * Runs in MAIN world at document_start.
 * Intercepts all network responses (Fetch and XHR) to extract media metadata,
 * hidden tags, original video URLs, and timestamps without sending extra requests.
 */
(() => {
  if ((window as any).__INSTAMOD_INTERCEPTOR_LOADED__) return;
  (window as any).__INSTAMOD_INTERCEPTOR_LOADED__ = true;

  const emitData = (data: ExtractedMediaData) => {
    if (!data.id) return;
    window.postMessage(
      {
        source: 'INSTAMOD_MAIN',
        action: 'MEDIA_DATA_CAPTURED',
        data,
      },
      '*'
    );
  };

  /**
   * Ad markers from feed payloads. Branded content / paid partnerships
   * (is_paid_partnership, sponsor_tags) are creator posts, not ads, and are ignored.
   */
  const hasAdMarkers = (node: any): boolean => {
    if (!node || typeof node !== 'object') return false;
    return Boolean(
      node.ad_id ||
        node.ad_action ||
        node.ad_metadata ||
        node.is_ad === true ||
        (node.dr_ad_type !== undefined && node.dr_ad_type !== null) ||
        (node.injected && typeof node.injected === 'object')
    );
  };

  const parseMediaNode = (node: any, forceSponsored = false): ExtractedMediaData | null => {
    if (!node || typeof node !== 'object') return null;

    const id = String(node.pk || node.id || '');
    if (!id) return null;

    const shortcode = node.code || node.shortcode;
    const takenAt = node.taken_at || (node.taken_at_timestamp ? node.taken_at_timestamp : undefined);

    let mediaType: 'image' | 'video' | 'carousel' = 'image';
    if (node.media_type === 2 || node.is_video) {
      mediaType = 'video';
    } else if (node.media_type === 8 || node.carousel_media_count) {
      mediaType = 'carousel';
    }

    // Best video URL
    let videoUrl: string | undefined;
    if (Array.isArray(node.video_versions) && node.video_versions.length > 0) {
      // Pick highest resolution / bitrate
      videoUrl = node.video_versions[0].url;
    } else if (node.video_url) {
      videoUrl = node.video_url;
    }

    // Audio-only track from the DASH manifest (MPD XML string)
    let audioTrackUrl: string | undefined;
    const dash =
      typeof node.video_dash_manifest === 'string'
        ? node.video_dash_manifest
        : typeof node.dash_info?.video_dash_manifest === 'string'
          ? node.dash_info.video_dash_manifest
          : '';
    if (dash) {
      for (const set of dash.split(/<AdaptationSet\b/i).slice(1)) {
        if (!/contentType="audio"|mimeType="audio\//i.test(set)) continue;
        const m = set.match(/<BaseURL>([^<]+)<\/BaseURL>/i);
        if (m) {
          const url = m[1].trim().replace(/&amp;/g, '&');
          if (/^https:\/\//.test(url)) audioTrackUrl = url;
          break;
        }
      }
    }

    // Best image URL + Carousel slide image URLs
    let imageUrl: string | undefined;
    if (node.image_versions2?.candidates?.length > 0) {
      imageUrl = node.image_versions2.candidates[0].url;
    } else if (node.display_url) {
      imageUrl = node.display_url;
    }

    let carouselUrls: string[] | undefined;
    if (Array.isArray(node.carousel_media) && node.carousel_media.length > 0) {
      const slides: string[] = [];
      for (const slide of node.carousel_media.slice(0, 8)) {
        const u = slide?.image_versions2?.candidates?.[0]?.url || slide?.display_url || slide?.display_uri;
        if (typeof u === 'string' && u.startsWith('https://') && !slides.includes(u)) slides.push(u);
        if (!videoUrl && Array.isArray(slide?.video_versions) && slide.video_versions[0]?.url) {
          videoUrl = slide.video_versions[0].url;
        }
      }
      if (slides.length > 0) {
        carouselUrls = slides;
        if (!imageUrl) imageUrl = slides[0];
      }
    }

    // Caption
    let caption: string | undefined;
    if (node.caption && typeof node.caption === 'object') {
      caption = node.caption.text;
    } else if (typeof node.caption === 'string') {
      caption = node.caption;
    }

    // Owner
    let owner: any = undefined;
    const rawOwner = node.user || node.owner;
    if (rawOwner) {
      owner = {
        pk: String(rawOwner.pk || rawOwner.id || ''),
        username: rawOwner.username || '',
        fullName: rawOwner.full_name || '',
        profilePicUrl: rawOwner.profile_pic_url,
      };
    }

    // Process mentions & stickers (Stories & Reels)
    const taggedUsers: TaggedUser[] = [];

    // 1. Reel / Story mentions
    if (Array.isArray(node.reel_mentions)) {
      for (const m of node.reel_mentions) {
        taggedUsers.push(HiddenDetector.evaluateMention(m));
      }
    }

    // 2. Story Bloks stickers
    if (Array.isArray(node.story_bloks_stickers)) {
      for (const s of node.story_bloks_stickers) {
        if (s.bloks_sticker?.sticker_data?.user) {
          taggedUsers.push(
            HiddenDetector.evaluateMention({
              user: s.bloks_sticker.sticker_data.user,
              x: s.x,
              y: s.y,
              width: s.width,
              height: s.height,
            })
          );
        }
      }
    }

    // 3. Post user tags
    if (node.usertags && Array.isArray(node.usertags.in)) {
      for (const u of node.usertags.in) {
        taggedUsers.push(HiddenDetector.evaluatePostUsertag(u));
      }
    }

    // Hashtags & Locations
    const hashtagsSet = new Set<string>();
    if (Array.isArray(node.story_hashtags)) {
      for (const h of node.story_hashtags) {
        if (h.hashtag?.name) hashtagsSet.add(String(h.hashtag.name).toLowerCase());
      }
    }
    if (caption) {
      const matches = caption.match(/#[\p{L}\p{N}_]+/gu) || [];
      for (const m of matches) hashtagsSet.add(m.slice(1).toLowerCase());
    }
    const hashtags = Array.from(hashtagsSet);

    const locations: string[] = [];
    if (Array.isArray(node.story_locations)) {
      for (const l of node.story_locations) {
        if (l.location?.name) locations.push(l.location.name);
      }
    }

    // Audio Info
    let audioTitle: string | undefined;
    let audioArtist: string | undefined;
    let audioUrl: string | undefined;

    const clipsMetadata = node.clips_metadata || node.music_metadata;
    if (clipsMetadata?.music_info?.music_asset_info) {
      const asset = clipsMetadata.music_info.music_asset_info;
      audioTitle = asset.title;
      audioArtist = asset.display_artist;
      audioUrl = asset.progressive_download_url;
    } else if (clipsMetadata?.original_sound_info) {
      const sound = clipsMetadata.original_sound_info;
      audioTitle = sound.original_audio_title || 'Original Audio';
      audioArtist = sound.ig_artist?.username;
      audioUrl = sound.progressive_download_url;
    }

    // Music classification (policy engine): licensed library track vs original sound
    let audioType: 'licensed' | 'original' | 'none' = 'none';
    const rawAudioType = String(node.clips_metadata?.audio_type || '').toLowerCase();
    if (rawAudioType === 'licensed_music') audioType = 'licensed';
    else if (rawAudioType === 'original_sounds') audioType = 'original';
    else if (clipsMetadata?.music_info) audioType = 'licensed';
    else if (clipsMetadata?.original_sound_info) audioType = 'original';
    // Story music stickers also attach a library track
    if (audioType === 'none' && (node.story_music_stickers?.length || node.music_metadata?.music_info)) {
      audioType = 'licensed';
    }

    const followingFlag = rawOwner?.friendship_status?.following;
    const ownerFollowed = typeof followingFlag === 'boolean' ? followingFlag : undefined;

    // Best effort: any https string field whose key mentions "subtitle" (auto captions, WebVTT)
    let subtitlesUrl: string | undefined;
    for (const key of Object.keys(node)) {
      const v = node[key];
      if (/subtitle/i.test(key) && typeof v === 'string' && v.startsWith('https://')) {
        subtitlesUrl = v;
        break;
      }
    }

    // Engagement counts for the inline insights line (feed tools)
    const num = (...vals: any[]): number | undefined => {
      for (const v of vals) {
        if (typeof v === 'number' && Number.isFinite(v) && v >= 0) return v;
        if (v && typeof v === 'object' && typeof v.count === 'number') return v.count; // {count} edges
      }
      return undefined;
    };
    const counts = {
      likes: num(node.like_count, node.edge_media_preview_like, node.edge_liked_by),
      comments: num(node.comment_count, node.edge_media_to_comment, node.edge_media_preview_comment),
      plays: num(node.ig_play_count, node.play_count, node.view_count, node.video_view_count, node.video_play_count),
      shares: num(node.reshare_count, node.share_count),
      saves: num(node.save_count),
    };
    const hasCounts = Object.values(counts).some((v) => v !== undefined);

    return {
      ...(hasCounts ? { extraCounts: counts } : {}),
      audioType,
      ownerFollowed,
      subtitlesUrl,
      audioTrackUrl,
      id,
      shortcode,
      code: shortcode,
      takenAt,
      mediaType,
      videoUrl,
      imageUrl,
      ...(carouselUrls ? { carouselUrls } : {}),
      caption,
      owner,
      taggedUsers,
      hashtags,
      locations,
      audioTitle,
      audioArtist,
      audioUrl,
      isSponsored: forceSponsored || hasAdMarkers(node) || undefined,
    };
  };

  // Stories tray entries (username + expiry) collected per response, posted once
  let trayBatch: Array<{ username: string; expiringAt: number }> = [];

  let sponsoredSet = new WeakSet<object>();

  const deepWalkJson = (obj: any, maxDepth = 9, depth = 0) => {
    if (!obj || depth > maxDepth || typeof obj !== 'object') return;

    // A reel (story bucket) in the tray: {expiring_at, user{username}, latest_reel_media | items | reel_type}
    if (
      !Array.isArray(obj) &&
      typeof obj.expiring_at === 'number' &&
      obj.user &&
      typeof obj.user.username === 'string' &&
      (obj.latest_reel_media !== undefined || Array.isArray(obj.items) || obj.reel_type !== undefined)
    ) {
      trayBatch.push({ username: obj.user.username, expiringAt: obj.expiring_at });
    }

    // Wrapper objects (feed edges / injected items) carry the ad markers next to a media child
    if (!Array.isArray(obj) && hasAdMarkers(obj)) {
      const child = obj.media || obj.node?.media;
      if (child && typeof child === 'object') {
        sponsoredSet.add(child);
        const parsed = parseMediaNode(child, true);
        if (parsed) emitData(parsed);
      }
    }

    // Check if current node is a media item
    if (
      !sponsoredSet.has(obj) &&
      (obj.pk || obj.id) &&
      (obj.video_versions ||
        obj.image_versions2 ||
        obj.carousel_media ||
        obj.reel_mentions ||
        obj.story_bloks_stickers ||
        obj.media_type)
    ) {
      const parsed = parseMediaNode(obj);
      if (parsed) emitData(parsed);
    }

    if (Array.isArray(obj)) {
      for (const item of obj) {
        deepWalkJson(item, maxDepth, depth + 1);
      }
    } else {
      for (const key of Object.keys(obj)) {
        if (key === 'user' && depth > 2) continue; // Skip deep profile loops
        deepWalkJson(obj[key], maxDepth, depth + 1);
      }
    }
  };

  const processResponseText = (_url: string, rawText: string) => {
    const text = rawText.replace(/^\s*for\s*\(\s*;\s*;\s*\)\s*;/, '').trimStart();
    if (!text) return;
    const parseOne = (chunk: string) => {
      if (chunk.charCodeAt(0) !== 123 && chunk.charCodeAt(0) !== 91) return;
      const json = JSON.parse(chunk);
      trayBatch = [];
      sponsoredSet = new WeakSet<object>();
      deepWalkJson(json);
      if (trayBatch.length) {
        window.postMessage({ source: 'INSTAMOD_MAIN', action: 'STORY_TRAY', data: trayBatch.slice(0, 300) }, '*');
        trayBatch = [];
      }
    };
    try {
      parseOne(text);
    } catch {
      // Streaming GraphQL responses arrive as newline-delimited JSON objects
      for (const line of text.split(/\r?\n/)) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        try {
          parseOne(trimmed);
        } catch {
          // Ignore malformed chunk
        }
      }
    }
  };

  // ── Ghost Mode (Story seen receipts) ────────────────────────────────────
  // Instagram Web marks stories as seen through a GraphQL mutation posted to
  // /api/graphql. The operation name lives in the request BODY, which
  // declarativeNetRequest cannot inspect, so the block has to happen here.
  const STEALTH_KEY = '__instamod_stealth__';
  const stealth = { story: false, dm: false };
  try {
    const cached = localStorage.getItem(STEALTH_KEY);
    if (cached) Object.assign(stealth, JSON.parse(cached));
  } catch {
    // Storage may be unavailable; flags arrive via postMessage below
  }

  const postPong = () => window.postMessage({ source: 'INSTAMOD_MAIN', action: 'PONG' }, '*');

  window.addEventListener('message', (event) => {
    if (event.source !== window || !event.data || event.data.source !== 'INSTAMOD_ISOLATED') return;
    if (event.data.action === 'PING') {
      postPong();
      probeRelayOps();
      return;
    }
    if (event.data.action === 'PROBE_STORY_OPS') {
      probeRelayOps();
      return;
    }
    if (event.data.action === 'STEALTH_FLAGS' && event.data.data) {
      stealth.story = Boolean(event.data.data.story);
      stealth.dm = Boolean(event.data.data.dm);
    }
  });

  const STORY_SEEN_OP_RE = /(?:Reel|Stor(?:y|ies)).*Seen.*Mutation|Seen.*(?:Reel|Stor(?:y|ies)).*Mutation/i;
  const STORY_SEEN_REST_RE = /\/stories\/reel\/seen/;
  const GRAPHQL_RE = /\/(?:api\/graphql|graphql\/query|graphql)(?:[/?]|$)/;

  const bodyToString = (body: unknown): string => {
    if (!body) return '';
    if (typeof body === 'string') return body;
    if (body instanceof URLSearchParams) return body.toString();
    if (body instanceof FormData) {
      const parts: string[] = [];
      body.forEach((value, key) => {
        if (typeof value === 'string') parts.push(`${key}=${encodeURIComponent(value)}`);
      });
      return parts.join('&');
    }
    return '';
  };

  const readFriendlyName = (headers: unknown): string => {
    if (!headers) return '';
    try {
      if (headers instanceof Headers) return headers.get('x-fb-friendly-name') || '';
      if (Array.isArray(headers)) {
        const hit = headers.find((h) => String(h[0]).toLowerCase() === 'x-fb-friendly-name');
        return hit ? String(hit[1]) : '';
      }
      for (const [k, v] of Object.entries(headers as Record<string, string>)) {
        if (k.toLowerCase() === 'x-fb-friendly-name') return String(v);
      }
    } catch {
      // Ignored
    }
    return '';
  };

  const isStorySeenRequest = (url: string, body: string, friendlyHeader: string): boolean => {
    if (STORY_SEEN_REST_RE.test(url)) return true;
    if (!GRAPHQL_RE.test(url)) return false;
    if (friendlyHeader && STORY_SEEN_OP_RE.test(friendlyHeader)) return true;
    if (!body) return false;
    const op = body.match(/(?:^|&)fb_api_req_friendly_name=([^&]+)/);
    if (op) {
      try {
        if (STORY_SEEN_OP_RE.test(decodeURIComponent(op[1]))) return true;
      } catch {
        // Malformed encoding, fall through
      }
    }
    // Variables of the seen mutation always carry this field
    return body.includes('viewSeenAt');
  };

  const DM_SEEN_OP_RE = /(?:Direct|Thread|IGD|Message).*(?:Seen|Read).*Mutation|MarkThreadRead|MarkRead/i;

  const readFriendlyFromBody = (body: string): string => {
    const op = body.match(/(?:^|&)fb_api_req_friendly_name=([^&]+)/);
    if (!op) return '';
    try {
      return decodeURIComponent(op[1].replace(/\+/g, ' '));
    } catch {
      return '';
    }
  };

  /** DM receipts are matched by operation name only, never by body heuristics. */
  const isDmSeenRequest = (url: string, body: string, friendlyHeader: string): boolean => {
    if (!GRAPHQL_RE.test(url)) return false;
    const name = friendlyHeader || readFriendlyFromBody(body);
    return !!name && DM_SEEN_OP_RE.test(name);
  };

  const fakeSuccessBody = (url: string) =>
    GRAPHQL_RE.test(url) ? '{"data":{},"status":"ok"}' : '{"status":"ok"}';

  const notifyGhostBlocked = (url: string, kind: 'story' | 'dm') => {
    window.postMessage({ source: 'INSTAMOD_MAIN', action: 'GHOST_TRIGGERED', data: { kind, url } }, '*');
  };

  let lastSeenMetaKey = '';
  let lastQueryMetaKey = '';

  const emitStoryOpMeta = (
    kind: 'STORY_SEEN_META' | 'STORY_QUERY_META',
    docId: string,
    friendly: string,
    varKeys: string[] = [],
    providedVars: string[] = []
  ) => {
    if (!/^\d{6,}$/.test(docId)) return;
    const key = `${docId}:${friendly}`;
    if (kind === 'STORY_SEEN_META') {
      if (key === lastSeenMetaKey) return;
      lastSeenMetaKey = key;
    } else {
      if (key === lastQueryMetaKey) return;
      lastQueryMetaKey = key;
    }
    window.postMessage(
      { source: 'INSTAMOD_MAIN', action: kind, data: { docId, friendly, varKeys, providedVars } },
      '*'
    );
  };

  const extractDocIdFromModule = (mod: any): string => {
    if (!mod) return '';
    if (typeof mod === 'string' && /^\d{6,}$/.test(mod)) return mod;
    const candidates = [mod.default, mod.params?.id, mod.id, mod.queryID, mod.operation?.id];
    for (const c of candidates) {
      if (typeof c === 'string' && /^\d{6,}$/.test(c)) return c;
    }
    return '';
  };

  const STORY_QUERY_MODULES: Array<[string, string, string[]]> = [
    ['PolarisStoriesV3ReelPageStandaloneQuery_instagramRelayOperation', 'PolarisStoriesV3ReelPageStandaloneQuery', ['reel_ids_arr']],
    ['PolarisStoriesV3ReelPageStandaloneQuery.graphql', 'PolarisStoriesV3ReelPageStandaloneQuery', ['reel_ids_arr']],
    ['PolarisStoriesV3ReelPageStandaloneDirectQuery_instagramRelayOperation', 'PolarisStoriesV3ReelPageStandaloneDirectQuery', ['reel_ids_arr']],
    ['PolarisStoriesV3ReelPageStandaloneDirectQuery.graphql', 'PolarisStoriesV3ReelPageStandaloneDirectQuery', ['reel_ids_arr']],
  ];

  const STORY_SEEN_MODULES: Array<[string, string, string[]]> = [
    ['PolarisStoriesV3SeenMutation_instagramRelayOperation', 'PolarisStoriesV3SeenMutation', ['reelId', 'reelMediaId', 'reelMediaOwnerId', 'reelMediaTakenAt', 'viewSeenAt']],
    ['PolarisStoriesV3SeenMutation.graphql', 'PolarisStoriesV3SeenMutation', ['reelId', 'reelMediaId', 'reelMediaOwnerId', 'reelMediaTakenAt', 'viewSeenAt']],
    ['usePolarisStoriesV3SeenMutation_instagramRelayOperation', 'usePolarisStoriesV3SeenMutation', ['reelId', 'reelMediaId', 'reelMediaOwnerId', 'reelMediaTakenAt', 'viewSeenAt']],
    ['usePolarisStoriesV3SeenMutation.graphql', 'usePolarisStoriesV3SeenMutation', ['reelId', 'reelMediaId', 'reelMediaOwnerId', 'reelMediaTakenAt', 'viewSeenAt']],
    ['PolarisAPIReelSeenMutation_instagramRelayOperation', 'PolarisAPIReelSeenMutation', ['reelId', 'reelMediaId', 'reelMediaOwnerId', 'reelMediaTakenAt', 'viewSeenAt']],
    ['PolarisAPIReelSeenMutation.graphql', 'PolarisAPIReelSeenMutation', ['reelId', 'reelMediaId', 'reelMediaOwnerId', 'reelMediaTakenAt', 'viewSeenAt']],
  ];

  /** Probes Instagram's live Haste/Bootloader module registry for current persisted GraphQL doc_ids. */
  const probeRelayOps = () => {
    const req = (window as any).require;
    const reqLazy = (window as any).requireLazy;

    const queryProvidedVars = (): string[] => {
      if (typeof req !== 'function') return [];
      try {
        const pv = req('PolarisStoriesV3ReelPageStandaloneQuery$Parameters')?.params?.providedVariables;
        return pv && typeof pv === 'object' ? Object.keys(pv).filter((k) => k.startsWith('__relay_internal__pv__')) : [];
      } catch {
        return [];
      }
    };

    const tryList = (
      kind: 'STORY_QUERY_META' | 'STORY_SEEN_META',
      defs: Array<[string, string, string[]]>
    ) => {
      for (const [modName, friendly, defaultVars] of defs) {
        if (typeof req === 'function') {
          try {
            const mod = req(modName);
            const id = extractDocIdFromModule(mod);
            if (id) {
              emitStoryOpMeta(kind, id, friendly, defaultVars, kind === 'STORY_QUERY_META' ? queryProvidedVars() : []);
              return;
            }
          } catch {
            // Module not loaded synchronously yet
          }
        }
        if (typeof reqLazy === 'function') {
          try {
            reqLazy([modName], (mod: any) => {
              const id = extractDocIdFromModule(mod);
              if (id) emitStoryOpMeta(kind, id, friendly, defaultVars, kind === 'STORY_QUERY_META' ? queryProvidedVars() : []);
            });
          } catch {
            // Ignored
          }
        }
      }
    };

    tryList('STORY_QUERY_META', STORY_QUERY_MODULES);
    tryList('STORY_SEEN_META', STORY_SEEN_MODULES);
  };

  const STORY_QUERY_OP_RE = /PolarisStoriesV3ReelPageStandalone(?:Direct)?Query|ReelsMediaQuery/i;

  const captureStorySeenMeta = (url: string, body: string, friendlyHeader: string) => {
    if (!GRAPHQL_RE.test(url) || !body) return;
    const docMatch = body.match(/(?:^|&)doc_id=(\d{6,})/);
    if (!docMatch) return;
    const docId = docMatch[1];
    const friendly = friendlyHeader || readFriendlyFromBody(body) || '';

    let varKeys: string[] = [];
    const varsMatch = body.match(/(?:^|&)variables=([^&]+)/);
    if (varsMatch) {
      try {
        const parsed = JSON.parse(decodeURIComponent(varsMatch[1].replace(/\+/g, ' ')));
        if (parsed && typeof parsed === 'object') varKeys = Object.keys(parsed);
      } catch {
        // Ignore
      }
    }

    if (isStorySeenRequest(url, body, friendlyHeader)) {
      emitStoryOpMeta('STORY_SEEN_META', docId, friendly || 'PolarisStoriesV3SeenMutation', varKeys);
      return;
    }

    if (varKeys.includes('reel_ids_arr') && (!friendly || STORY_QUERY_OP_RE.test(friendly))) {
      emitStoryOpMeta(
        'STORY_QUERY_META',
        docId,
        friendly || 'PolarisStoriesV3ReelPageStandaloneQuery',
        varKeys,
        varKeys.filter((k) => k.startsWith('__relay_internal__pv__'))
      );
    }
  };

  /** Which ghost rule (if any) a request falls under. */
  const ghostBlockKind = (url: string, body: string, friendlyHeader: string): 'story' | 'dm' | null => {
    if (stealth.story && isStorySeenRequest(url, body, friendlyHeader)) return 'story';
    if (stealth.dm && isDmSeenRequest(url, body, friendlyHeader)) return 'dm';
    return null;
  };

  // 1. Hook window.fetch
  const originalFetch = window.fetch;
  window.fetch = async function (...args) {
    try {
      const input = args[0];
      const init = args[1];
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : (input as Request)?.url || '';
      const friendly = readFriendlyName(init?.headers) || (input instanceof Request ? readFriendlyName(input.headers) : '');
      const needsBody = stealth.story || stealth.dm || GRAPHQL_RE.test(url);
      if (needsBody) {
        let body = bodyToString(init?.body);
        if (!body && input instanceof Request && GRAPHQL_RE.test(url)) {
          body = await input.clone().text().catch(() => '');
        }
        captureStorySeenMeta(url, body, friendly);
        if (stealth.story || stealth.dm) {
          const kind = ghostBlockKind(url, body, friendly);
          if (kind) {
            notifyGhostBlocked(url, kind);
            return new Response(fakeSuccessBody(url), {
              status: 200,
              headers: { 'content-type': 'application/json' },
            });
          }
        }
      }
    } catch {
      // Never break the host app; fall through to the real request
    }

    const response = await originalFetch.apply(this, args);
    try {
      const url = typeof args[0] === 'string' ? args[0] : (args[0] as Request)?.url || '';
      if (
        url.includes('/api/v1/') ||
        url.includes('/graphql') ||
        url.includes('query_hash') ||
        url.includes('/stories/')
      ) {
        response
          .clone()
          .text()
          .then((text) => processResponseText(url, text))
          .catch(() => {});
      }
    } catch {
      // Passive interception must never break the host application
    }
    return response;
  };

  // 2. Hook XMLHttpRequest
  const originalOpen = XMLHttpRequest.prototype.open;
  const originalSend = XMLHttpRequest.prototype.send;
  const originalSetHeader = XMLHttpRequest.prototype.setRequestHeader;

  XMLHttpRequest.prototype.open = function (method: string, url: string | URL, ...rest: any[]) {
    (this as any).__instamod_url__ = typeof url === 'string' ? url : url.toString();
    (this as any).__instamod_friendly__ = '';
    return originalOpen.apply(this, [method, url, ...rest] as any);
  };

  XMLHttpRequest.prototype.setRequestHeader = function (name: string, value: string) {
    if (typeof name === 'string' && name.toLowerCase() === 'x-fb-friendly-name') {
      (this as any).__instamod_friendly__ = value;
    }
    return originalSetHeader.call(this, name, value);
  };

  // Resolve a blocked XHR locally with a 200 so Instagram's UI carries on normally
  const resolveXhrLocally = (xhr: XMLHttpRequest, url: string) => {
    const text = fakeSuccessBody(url);
    const define = (key: string, value: unknown) => {
      try {
        Object.defineProperty(xhr, key, { configurable: true, get: () => value });
      } catch {
        // Ignored
      }
    };
    let parsed: unknown = text;
    if (xhr.responseType === 'json') {
      try {
        parsed = JSON.parse(text);
      } catch {
        parsed = null;
      }
    }
    define('readyState', 4);
    define('status', 200);
    define('statusText', 'OK');
    define('responseURL', url);
    define('responseText', text);
    define('response', parsed);
    (xhr as any).getResponseHeader = (n: string) =>
      String(n).toLowerCase() === 'content-type' ? 'application/json' : null;
    (xhr as any).getAllResponseHeaders = () => 'content-type: application/json\r\n';

    setTimeout(() => {
      xhr.dispatchEvent(new Event('readystatechange'));
      xhr.dispatchEvent(new ProgressEvent('load'));
      xhr.dispatchEvent(new ProgressEvent('loadend'));
    }, 0);
  };

  XMLHttpRequest.prototype.send = function (...args: any[]) {
    try {
      const url = (this as any).__instamod_url__ || '';
      const friendly = (this as any).__instamod_friendly__ || '';
      if (stealth.story || stealth.dm || GRAPHQL_RE.test(url)) {
        const body = bodyToString(args[0]);
        captureStorySeenMeta(url, body, friendly);
        if (stealth.story || stealth.dm) {
          const kind = ghostBlockKind(url, body, friendly);
          if (kind) {
            notifyGhostBlocked(url, kind);
            resolveXhrLocally(this, url);
            return;
          }
        }
      }
    } catch {
      // Fall through to the real request
    }

    this.addEventListener('load', function () {
      try {
        const url = (this as any).__instamod_url__ || '';
        if (
          url.includes('/api/v1/') ||
          url.includes('/graphql') ||
          url.includes('query_hash') ||
          url.includes('/stories/')
        ) {
          if (typeof this.responseText === 'string') {
            processResponseText(url, this.responseText);
          }
        }
      } catch {
        // Ignored
      }
    });
    return originalSend.apply(this, args as any);
  };

  // 3. Ghost DM over WebSocket (Lightspeed over MQTT). Live chat read receipts
  // are "mark thread read" tasks inside /ls_req PUBLISH frames. The task is
  // stripped and the frame re-encoded; the frame itself is never dropped so
  // MQTT QoS acknowledgements stay consistent.
  const LS_MARK_READ_LABEL = '21';
  const textEncoder = new TextEncoder();
  const textDecoder = new TextDecoder('utf-8');

  const encodeRemainingLength = (len: number): number[] => {
    const out: number[] = [];
    do {
      let byte = len % 128;
      len = Math.floor(len / 128);
      if (len > 0) byte |= 0x80;
      out.push(byte);
    } while (len > 0);
    return out;
  };

  /** Returns a rewritten frame, or null when the frame must be sent unchanged. */
  const stripReadReceipts = (bytes: Uint8Array): Uint8Array | null => {
    if (bytes.length < 4 || bytes[0] >> 4 !== 3) return null; // not PUBLISH
    const qos = (bytes[0] >> 1) & 0x03;

    let pos = 1;
    let multiplier = 1;
    let remaining = 0;
    let lenBytes = 0;
    while (true) {
      if (pos >= bytes.length || lenBytes >= 4) return null;
      const b = bytes[pos++];
      lenBytes++;
      remaining += (b & 0x7f) * multiplier;
      multiplier *= 128;
      if ((b & 0x80) === 0) break;
    }
    const varHeaderStart = pos;
    if (varHeaderStart + remaining !== bytes.length) return null; // partial/coalesced frame

    const topicLen = (bytes[pos] << 8) | bytes[pos + 1];
    pos += 2;
    const topic = textDecoder.decode(bytes.subarray(pos, pos + topicLen));
    pos += topicLen;
    if (topic !== '/ls_req') return null;
    if (qos > 0) pos += 2; // packet identifier
    if (pos > bytes.length) return null;

    const outer = JSON.parse(textDecoder.decode(bytes.subarray(pos)));
    if (!outer || typeof outer.payload !== 'string') return null;
    const inner = JSON.parse(outer.payload);
    if (!inner || !Array.isArray(inner.tasks)) return null;

    const kept = inner.tasks.filter((task: any) => {
      const label = String(task?.label ?? '');
      const taskPayload = typeof task?.payload === 'string' ? task.payload : JSON.stringify(task?.payload ?? '');
      return !(label === LS_MARK_READ_LABEL || taskPayload.includes('last_read_watermark_ts'));
    });
    if (kept.length === inner.tasks.length) return null;

    inner.tasks = kept;
    outer.payload = JSON.stringify(inner);
    const newPayload = textEncoder.encode(JSON.stringify(outer));
    const variableHeader = bytes.subarray(varHeaderStart, pos); // topic + packet id, unchanged
    const newRemaining = variableHeader.length + newPayload.length;
    const lenEncoded = encodeRemainingLength(newRemaining);

    const out = new Uint8Array(1 + lenEncoded.length + newRemaining);
    out[0] = bytes[0];
    out.set(lenEncoded, 1);
    out.set(variableHeader, 1 + lenEncoded.length);
    out.set(newPayload, 1 + lenEncoded.length + variableHeader.length);
    return out;
  };

  const originalWsSend = WebSocket.prototype.send;
  WebSocket.prototype.send = function (data: any) {
    if (stealth.dm) {
      try {
        const url = this.url || '';
        if (url.includes('edge-chat') || url.includes('instagram.com')) {
          let bytes: Uint8Array | null = null;
          if (data instanceof ArrayBuffer) {
            bytes = new Uint8Array(data);
          } else if (ArrayBuffer.isView(data)) {
            bytes = new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
          }
          if (bytes) {
            const rewritten = stripReadReceipts(bytes);
            if (rewritten) {
              notifyGhostBlocked(url, 'dm');
              return originalWsSend.call(this, rewritten.buffer as ArrayBuffer); // fresh, exactly-sized buffer
            }
          }
        }
      } catch {
        // Unparseable frame: send it unchanged
      }
    }
    return originalWsSend.call(this, data);
  };

  // 4. Scan initial HTML scripts (SSR / hydration state)
  const scanInitialState = () => {
    try {
      const scripts = document.querySelectorAll('script[type="application/json"]');
      scripts.forEach((script) => {
        if (script.textContent) {
          processResponseText('ssr_script', script.textContent);
        }
      });
    } catch {
      // Ignored
    }
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => {
      scanInitialState();
      setTimeout(probeRelayOps, 1800);
    });
  } else {
    scanInitialState();
    setTimeout(probeRelayOps, 1800);
  }
  postPong();
})();

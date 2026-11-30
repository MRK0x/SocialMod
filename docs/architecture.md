# SocialMod Architecture

This document maps how SocialMod works across browser execution worlds, local storage, on-device ML workers, and companion processes. It reflects the repository state as of commit `2a336ab`.

## Recent Architecture Updates (`0f5a8b9` to `2a336ab`)

Two structural updates landed after the initial Radar, Comment Bank, and Story Viewer release:

1. **Deterministic story discovery (`8b9b12a`):**
   - `src/core/ig/web.ts` replaced ad-hoc story probing with `IgWeb.discoverStories()`, checking 10 commenters per GraphQL request using `PolarisStoriesV3ReelPageStandaloneQuery` (`39989351314045574`) and passing required Relay provided variables (`__relay_internal__pv__*`).
   - `src/entrypoints/interceptor.ts` and `src/entrypoints/background.ts` ignore `PolarisStoriesV3ReelPageGalleryQuery` (which uses a different variable contract) and read `providedVars` directly from `$Parameters` modules and lazy JS resource entries.
   - Every commenter resolves into one of three explicit buckets: `reels` (active story found), `checked` (verified no story), or `failed` (request failed). Two consecutive failed batches stop the run early instead of sending dead traffic.
   - `IgWeb.markStorySeen()` uses captured live seen mutations first, then falls back to `PolarisAPIReelSeenMutation` (`36133297086317984`) and REST `/api/v1/stories/reel/seen`.

2. **Render-time localization (`2a336ab`):**
   - `src/core/error-i18n.ts` provides `localizeError(message, lang)` with over 100 line-level rules that translate deep stack errors (Instagram web API, OAuth, uploads, AI providers) right before display while keeping status codes and usernames intact.
   - `src/radar/story-viewer.ts` and `src/ui/radar-panel.ts` store structured codes and numbers (`StoryNote`) instead of pre-formatted strings. Switching UI language re-renders active status lines cleanly through `formatStoryNote(note, lang)`.
   - All five bilingual copy tables (`704` keys total) maintain exact key parity.

## 1. Execution Worlds and Process Topology

SocialMod splits responsibilities across five isolated contexts:

```mermaid
flowchart TB
  subgraph Tab["Browser Tab (instagram.com and supported sites)"]
    subgraph MainWorld["1. MAIN World (src/entrypoints/interceptor.ts at document_start)"]
      HOOK["Fetch / XHR / MQTT WebSocket Hooks"]
      GHOST["Ghost Story and DM Receipt Blocker"]
      RELAY["Relay Operation and $Parameters Probe"]
      HID["Hidden Mention Detector (src/core/hidden-detector.ts)"]
      HOOK --> GHOST
      HOOK --> RELAY
      HOOK --> HID
    end

    subgraph IsolatedWorld["2. ISOLATED Content Script (src/entrypoints/content.ts at document_end)"]
      REG["MediaRegistry + DataHub"]
      IGWEB["IgWeb Session Client (src/core/ig/web.ts)"]
      POL["PolicyRuntime (Music / Visual Shield / Feed Rules)"]
      MODS["Player, Theme, Profile, DM, and Feed Extras"]

      subgraph RadarGroup["Radar and Engagement Engine (src/radar/)"]
        RRUN["RadarRuntime (0.9s Fast Harvest + Manual/Auto Scan)"]
        RANA["RadarAnalyzer (Multimodal Vision + Few-Shot Prompting)"]
        RVAU["RadarVault (Reports, Tools CSV, Quotas)"]
        CBANK["CommentBank (12+ Niches, Spam Filter)"]
        SVIEW["CommenterStoryViewer (Unlimited Queue + StoryNote)"]
      end

      subgraph UiLayer["Shadow DOM UI Surfaces (src/ui/)"]
        RPAN["RadarPanel (Closed Shadow Root, 5 Tabs)"]
        HUD["PlayerHud / ScrubberBar + AiDrawer"]
        STUDIO["CreatorStudio + StoryComposer / Editor"]
        LOC["i18n.ts + error-i18n.ts"]
      end
    end
  end

  subgraph Worker["3. MV3 Service Worker (src/entrypoints/background.ts)"]
    AIENG["AiEngine + AiRouter (src/core/ai-engine.ts, src/ai/router.ts)"]
    VAULT["TokenVault AES-GCM + OAuth Flows (src/ai/)"]
    DNR["DeclarativeNetRequest + STORY_SEEN_BYPASS"]
    BSCAN["Bundle Scanner for cdninstagram.com"]
    MCPBG["MCP WebSocket Client (src/mcp/bridge-bg.ts)"]
  end

  subgraph Offscreen["4. Offscreen Document (src/offscreen/offscreen.ts)"]
    ORT["ONNX Runtime (WebGPU / WASM) + TensorFlow.js"]
    DEMUCS["Demucs Voice / Music Separation (src/ml/separation/)"]
    YAMNET["YAMNet Audio Classifier (src/ml/yamnet.ts)"]
    SHIELD["Face-API + CLIP Smart Shield (src/ml/shield/)"]
    ORT --> DEMUCS
    ORT --> YAMNET
    ORT --> SHIELD
  end

  subgraph External["5. Settings UI and Local Companion Servers"]
    POPUP["Extension Popup and Floating Iframe (src/popup/)"]
    MCPSRV["Local MCP Server (companion/socialmod-mcp/)"]
    PROVIDERS["Cloud / Local AI Endpoints"]
  end

  HOOK <-->|"window.postMessage"| REG
  RELAY -->|"STORY_QUERY_META / STORY_SEEN_META"| IGWEB
  RRUN --> RANA
  RRUN --> CBANK
  RRUN --> RVAU
  RPAN --> RRUN
  RPAN --> CBANK
  RPAN --> SVIEW
  SVIEW --> IGWEB
  STUDIO --> IGWEB
  RPAN --> LOC
  STUDIO --> LOC
  POPUP --> LOC

  RANA <-->|"AI_COMPLETE (OffscreenCanvas JPEG + Video)"| AIENG
  AIENG --> VAULT
  AIENG --> PROVIDERS
  SVIEW <-->|"STORY_SEEN_BYPASS"| DNR
  IGWEB <-->|"DISCOVER_IG_STORY_OPS"| BSCAN
  POL <-->|"ML_REQUEST"| Worker
  Worker <-->|"Offscreen Message Channel"| ORT
  POPUP <-->|"chrome.storage + TabMessage"| IsolatedWorld
  MCPSRV <-->|"127.0.0.1 WebSocket (Paired Token)"| MCPBG
  MCPBG <-->|"MCP_TOOL tab message -> src/mcp/handlers.ts"| IGWEB
```

## 2. Commenters Story Viewer Pipeline

Triggered manually from the post hover pill (`Stories`), the video HUD eye button, or the Radar `Stories` tab without waiting for AI analysis:

```mermaid
sequenceDiagram
  autonumber
  actor User
  participant Panel as RadarPanel / PlayerHud
  participant Viewer as CommenterStoryViewer
  participant Web as IgWeb
  participant Main as interceptor.ts (MAIN)
  participant Bg as background.ts
  participant IG as Instagram Web Endpoints

  User->>Panel: Click Stories on focused post or Reel
  Panel->>Viewer: startForPost({ idOrCode, delaySeconds })
  Viewer->>Web: getComments(pk, { maxPages: 0, includeReplies: true })
  loop Multi-cursor pagination (next_min_id / next_max_id + child_comments)
    Web->>IG: GET /api/v1/media/{pk}/comments/
    IG-->>Web: Comments + threaded replies
    Web-->>Viewer: onPage(fetched, batch) -> StoryNote(fetchingCommentsProgress)
  end

  Viewer->>Web: discoverStories(uniqueUsers)
  Web->>Main: PROBE_STORY_OPS
  Main-->>Web: STORY_QUERY_META (Standalone doc_id + providedVars)

  loop Batches of 10 user IDs
    Web->>IG: POST /api/graphql (StandaloneQuery + __relay_internal__pv__*)
    alt Stale or rotated doc_id (runs once)
      IG-->>Web: Error or null root
      Web->>Bg: DISCOVER_IG_STORY_OPS (script and performance JS URLs)
      Bg-->>Web: Fresh Standalone doc_id + providedVars
      Web->>IG: Retry batch with updated doc_id
    end
    IG-->>Web: xdt_api__v1__feed__reels_media
    Web-->>Viewer: { reels, checked, failed } -> StoryNote(checking)
  end

  alt Ghost Story active and no GraphQL seen doc_id cached
    Viewer->>Bg: STORY_SEEN_BYPASS (active: true)
  end

  loop Each active commenter -> each unseen slide (oldest to newest)
    Viewer->>Web: markStorySeen(ownerId, slide.pk, slide.takenAt)
    Web->>IG: POST /api/graphql (SeenMutation) or /api/v1/stories/reel/seen
    Viewer->>Viewer: Record slide in socialmodStoryViewerLedger + wait delaySeconds
    Viewer-->>Panel: formatStoryNote(note, lang)
  end

  opt Bypass was enabled
    Viewer->>Bg: STORY_SEEN_BYPASS (active: false)
  end
  Viewer-->>Panel: StoryNote(completed)
```

## 3. Radar Analysis and Comment Training Flow

Fast comment harvesting and AI post analysis run on separate tracks so browsing builds the comment bank at zero token cost:

```mermaid
flowchart LR
  subgraph Browsing["Instagram Feed / Reels"]
    CARD["Focused Post, Carousel, or Reel"]
  end

  subgraph HarvestTrack["Fast Harvest Track (~0.9s dwell, no AI)"]
    DWELL["RadarRuntime Dwell Check"]
    PULL["IgWeb.getComments (up to 50 comments)"]
    NICHE["CommentBank.classifyNicheFast"]
    FILTER["cleanCommentForBank (strip URLs, promos, spam)"]
    STORE[("socialmodCommentBank")]
    DWELL --> PULL --> NICHE --> FILTER --> STORE
  end

  subgraph ScanTrack["AI Radar Track (Manual default or Auto toggle)"]
    SCAN["Scan Trigger"]
    MEDIA["Visual Capture:<br/>Photos/Carousels -> OffscreenCanvas JPEG<br/>Videos -> Passive Frame Ring + MP4"]
    SAMPLES["Top 12 Niche Samples"]
    ENGINE["AiRouter + AiEngine<br/>(Gemini, ChatGPT, OpenRouter, Claude, OpenAI, Nano, Custom)"]
    CHECK["Visual Niche Refinement (if captionless post)"]
    VAULT[("socialmodRadarVault")]
    REPLY["Smart Comment Composer<br/>(4 Tones + Bank Picker + Guarded Auto Countdown)"]

    SCAN --> MEDIA
    STORE --> SAMPLES
    MEDIA --> ENGINE
    SAMPLES --> ENGINE
    ENGINE --> CHECK --> VAULT --> REPLY
  end

  CARD --> DWELL
  CARD --> SCAN
```

## 4. Storage Layout and Trust Boundaries

| Storage Area | Key / Scope | Stored Data | Owner Module |
| :--- | :--- | :--- | :--- |
| `chrome.storage.sync` | Root keys (`UserSettings`) | Player, privacy, theme, policy, extras, AI routing, and Radar preferences (no secrets) | `src/core/settings.ts` |
| `chrome.storage.local` | `aiKeys`, `vault:*`, `googleAuth`, `chatgptStatus` | Local API keys, AES-GCM encrypted OAuth sessions (`vault:*` ciphertext), sign-in status | `src/ai/token-vault.ts`, `src/ai/google-auth.ts`, `src/ai/chatgpt.ts` |
| `chrome.storage.local` | `socialmodRadarVault` | Scanned post reports (120), deduplicated tools vault (300), posted comment log, auto-comment quotas | `src/radar/vault.ts` |
| `chrome.storage.local` | `socialmodCommentBank` | Up to 1,600 curated comments across 12 built-in niches and custom user niches | `src/radar/comment-bank.ts` |
| `chrome.storage.local` | `socialmodStoryViewerLedger` | 36h viewed story slide watermarks and last 200 viewed account entries | `src/radar/story-viewer.ts` |
| `chrome.storage.local` | `socialmodStoryQueryMeta`, `socialmodStorySeenMeta` | Verified persisted GraphQL `doc_id`s and Relay `providedVars` | `src/core/ig/web.ts` |
| `IndexedDB` | `instamod-vault` | Non-extractable AES-GCM key that encrypts the `vault:*` sessions | `src/ai/token-vault.ts` |
| Cache Storage | `instamod-models-v1`, `instamod-clean-audio-v1`, `instamod-shield-v1` | Demucs separation weights, cached clean-audio results, and CLIP / face visual shield models | `src/ml/separation/model-store.ts`, `src/ml/separation/result-cache.ts`, `src/ml/shield/store.ts` |
| Page `localStorage` | `__instamod_stealth__` | Boolean `{ story, dm }` flags read synchronously at `document_start` | `src/entrypoints/interceptor.ts`, `src/entrypoints/content.ts` |

## 5. Where to Edit Each Feature

Use this map when modifying UI, Instagram endpoints, AI behavior, or filtering rules:

- **UI Surfaces (for upcoming redesign work):**
  - `src/popup/index.html`, `src/popup/style.css`, `src/popup/popup.ts`: Main extension popup and embedded floating settings window (7 tabs).
  - `src/ui/radar-panel.ts`: Closed Shadow DOM Radar orb, dual post hover pill, bottom comment dock, and 5-tab side drawer (`Post`, `Tools`, `Bank`, `Stories`, `History`) plus `RADAR_CSS`.
  - `src/ui/scrubber-bar.ts`, `src/ui/ai-drawer.ts`, `src/ui/osd-toast.ts`, `src/ui/icons.ts`: Video player HUD capsule, seek bar, and AI insights drawer.
  - `src/ui/creator-studio.ts`, `src/ui/story-composer.ts`, `src/ui/story-editor/`: Creator `+` menu, post/carousel/reel studio, story canvas editor, music picker, and story viewers modal.
  - `src/ui/floating-launcher.ts`: Side launcher hosting the popup iframe inside the page.
  - `src/modules/theme-engine.ts`: Page-wide Instagram CSS themes (`amoled`, `cyberpunk`, `tokyo_night`, `sunset`, `sakura`, `custom`).

- **Radar, Comment Training, and Story Engagement:**
  - `src/radar/runtime.ts`: Dwell detection, passive video frame ring, fast comment harvest trigger, and auto-comment countdown.
  - `src/radar/analyzer.ts`: Multimodal prompt builder, virality math, tool extraction, and few-shot comment generation.
  - `src/radar/comment-bank.ts`: Niche taxonomy, fast keyword pre-classifier, spam filter, and bank CRUD / JSON import-export.
  - `src/radar/story-viewer.ts`: Unlimited commenter story queue, live delay control, Ghost bypass coordination, and `StoryNote` formatter.
  - `src/radar/vault.ts`: Persistent Tools Vault, CSV export, and auto-comment rate guardrails.

- **Instagram Session API and Network Interception:**
  - `src/core/ig/web.ts`: Same-origin Instagram client (`fb_dtsg`, `rupload`, post/reel/story configure, comments pagination, `discoverStories`, `markStorySeen`, search, DMs, music).
  - `src/entrypoints/interceptor.ts`: MAIN-world Fetch/XHR/WebSocket hooks, Ghost mode blocking, media capture, and live Relay `doc_id` probing.
  - `src/core/media-registry.ts`: Maps DOM `<article>` and `<video>` nodes to intercepted high-resolution media metadata.

- **AI Routing, Localization, On-Device ML, and MCP:**
  - `src/core/ai-engine.ts`, `src/ai/router.ts`, `src/ai/`: Multi-provider routing, OffscreenCanvas image downscaling, OAuth sign-in flows, and Chrome built-in Gemini Nano wrapper.
  - `src/core/i18n.ts`, `src/core/error-i18n.ts`: Shared copy tables and centralized error translation.
  - `src/policy/`, `src/ml/`, `src/offscreen/`: Content policy engine, Demucs voice separation, YAMNet audio detection, and smart visual shield.
  - `src/mcp/`, `companion/socialmod-mcp/`: Local 23-tool MCP server and WebSocket extension bridge.

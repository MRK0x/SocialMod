# SocialMod Architecture

This document maps how SocialMod works across browser execution contexts, the Chrome Side Panel port bridge, Instagram's CSS token theme engine, local storage, on-device ML workers, and companion MCP processes.

## 1. Execution Worlds and Process Topology

SocialMod splits responsibilities across five isolated contexts. Every panel-style UI surface lives inside one unified **Chrome Side Panel** (`chrome.sidePanel`), while page-anchored overlays (video HUD, hover pills, Ghost receipts, Creator Studio modals, and the cancellable auto-comment countdown dock) stay attached to the page in Shadow DOM.

```mermaid
flowchart TB
  subgraph Tab["Browser Tab (instagram.com and supported social sites)"]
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
      BRIDGE_C["Port Bridge Server (src/sidepanel/bridge-content.ts)"]
      REG["MediaRegistry + DataHub"]
      IGWEB["IgWeb Session Client (src/core/ig/web.ts)"]
      POL["PolicyRuntime (Music / Visual Shield / Feed Rules)"]
      THEME["ThemeEngine 2.0 (src/modules/theme-engine.ts)"]
      MODS["Player, ProfileTools, DM Nicknames/Wallpaper, Page AI Insights"]

      subgraph RadarGroup["Radar and Engagement Engine (src/radar/)"]
        RRUN["RadarRuntime (0.9s Fast Harvest + Manual/Auto Scan)"]
        RANA["RadarAnalyzer (Multimodal Vision + Few-Shot Prompting)"]
        RVAU["RadarVault (Reports, Tools CSV, Quotas)"]
        CBANK["CommentBank (12+ Niches, Spam Filter)"]
        SVIEW["CommenterStoryViewer (Audience + Turbo + StoryNote)"]
        CLIKE["CommentLiker (One Like per Commenter)"]
        JQUEUE["SerialJobQueue (sessionStorage, Hold on Rate Limit)"]
      end

      subgraph UiLayer["Page-Anchored Shadow DOM Surfaces (src/ui/)"]
        RORB["RadarPanel (Orb + Hover Pill + Comment Countdown Dock)"]
        HUD["PlayerHud / ScrubberBar + AiDrawer Fallback"]
        STUDIO["CreatorStudio + StoryComposer / Editor Modals"]
        LAUNCH["FloatingLauncher (Side Panel Trigger + Embedded Fallback)"]
      end
    end
  end

  subgraph Worker["3. MV3 Service Worker (src/entrypoints/background.ts)"]
    SP_OPEN["sidePanel.open + OPEN_SIDE_PANEL Router"]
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

  subgraph SidePanelCtx["5. Chrome Side Panel & Companion Server"]
    SPANEL["Unified Side Panel (src/sidepanel/main.ts)<br/>Views: Now, Radar, Stories, Library, Create, AI, Settings"]
    BRIDGE_P["PanelBridge + ActiveTabTracker (src/sidepanel/bridge-panel.ts)"]
    MCPSRV["Local MCP Server (companion/socialmod-mcp/)"]
    PROVIDERS["Cloud / Local AI Endpoints"]
    SPANEL --> BRIDGE_P
  end

  HOOK <-->|"window.postMessage"| REG
  RELAY -->|"STORY_QUERY_META / STORY_SEEN_META"| IGWEB
  RRUN --> RANA
  RRUN --> CBANK
  RRUN --> RVAU
  RORB --> RRUN
  RORB --> SVIEW
  RORB -->|"OPEN_SIDE_PANEL"| SP_OPEN
  LAUNCH -->|"OPEN_SIDE_PANEL"| SP_OPEN
  SP_OPEN -->|"SIDE_PANEL_SHOW"| SPANEL
  SVIEW --> IGWEB
  STUDIO --> IGWEB

  BRIDGE_P <-->|"chrome.tabs.connect('socialmod-panel')"| BRIDGE_C
  BRIDGE_C --> RRUN
  BRIDGE_C --> SVIEW
  BRIDGE_C --> CLIKE
  CLIKE --> IGWEB
  SVIEW --> JQUEUE
  CLIKE --> JQUEUE
  BRIDGE_C --> STUDIO
  BRIDGE_C --> MODS
  SPANEL <-->|"chrome.storage (sync + local)"| RVAU
  SPANEL <-->|"chrome.storage (sync + local)"| CBANK
  SPANEL <-->|"AI_* / GOOGLE_* / CHATGPT_* / ML_REQUEST"| Worker

  RANA <-->|"AI_COMPLETE (OffscreenCanvas JPEG + Video)"| AIENG
  AIENG --> VAULT
  AIENG --> PROVIDERS
  SVIEW <-->|"STORY_SEEN_BYPASS"| DNR
  IGWEB <-->|"DISCOVER_IG_STORY_OPS"| BSCAN
  POL <-->|"ML_REQUEST"| Worker
  Worker <-->|"Offscreen Message Channel"| ORT
  MCPSRV <-->|"127.0.0.1 WebSocket (Paired Token)"| MCPBG
  MCPBG <-->|"MCP_TOOL tab message -> src/mcp/handlers.ts"| IGWEB
```

## 2. Side Panel and Active-Tab Port Bridge (`socialmod-panel`)

The Side Panel never calls Instagram endpoints (`IgWeb`, `/api/v1`, `/api/graphql`, `rupload`, or `fb_dtsg`) directly. Instead, `PanelBridge` maintains a long-lived port (`chrome.tabs.connect(tabId, { name: 'socialmod-panel' })`) to `bridge-content.ts` in the active tab and retargets automatically on tab or window focus changes.

```mermaid
sequenceDiagram
  autonumber
  participant Tracker as ActiveTabTracker (Panel)
  participant BridgeP as PanelBridge (Panel)
  participant BridgeC as bridge-content.ts (Tab)
  participant Modules as Radar / Stories / Profile / AI (Tab)

  Tracker->>BridgeP: Active tab changed (tabs.onActivated / onUpdated / onFocusChanged)
  BridgeP->>BridgeP: Disconnect previous port & reject stale in-flight calls
  BridgeP->>BridgeC: chrome.tabs.connect(tabId, { name: "socialmod-panel" })
  alt Content script not loaded (tab opened before install)
    BridgeC--xBridgeP: onDisconnect before handshake
    BridgeP->>BridgeP: Enter "needs_reload" state -> show Reload Tab banner
  else Connected
    BridgeC-->>BridgeP: Push initial snapshots (context, radar.status, stories.status, stories.log, likes.status, ai.run, profileTools.status)
    opt Now or Settings->Status visible
      BridgeP->>BridgeC: { kind: "call", method: "diagnostics.subscribe", args: [true] }
      BridgeC-->>BridgeP: { kind: "event", topic: "diagnostics", payload } (1s poll while subscribed)
    end
    BridgeP->>BridgeC: { kind: "call", id, method: "radar.scanCurrent" | "stories.start" | "ai.run" | ... }
    BridgeC->>Modules: Whitelisted method execution inside page context
    Modules-->>BridgeC: Structured-clone-safe status / coded notes (<= 5 updates/s throttle)
    BridgeC-->>BridgeP: { kind: "event", topic, payload } & { kind: "result", id, ok, value }
  end
```

### Bridge Contract Summary
- **Event topics (page to panel):** `context`, `radar.status` (throttled to `<= 5/s`, includes mirrored `pendingAuto` countdown), `stories.status` (coded `StoryNote`, includes the waiting queue), `stories.log`, `likes.status` (coded `LikeNote`, includes its queue), `diagnostics` (polled only while subscribed), `ai.run`, and `profileTools.status`.
- **Whitelisted RPC methods (panel to page):** `radar.scanCurrent`, `radar.rescan`, `radar.sendComment`, `radar.harvest`, `radar.changeNiche`, `radar.regenerateComments`, `radar.pickComment`, `radar.cancelPendingAuto`, `radar.sendPendingNow`, `stories.resolveTarget`, `stories.start`, `stories.pause`, `stories.resume`, `stories.stop`, `stories.stopAll`, `stories.clearLog`, `stories.queueRemove`, `stories.queueClear`, `stories.queueResume`, `likes.start`, `likes.pause`, `likes.resume`, `likes.stop`, `likes.stopAll`, `likes.queueRemove`, `likes.queueClear`, `likes.queueResume`, `studio.open`, `composer.open`, `profile.copy`, `profile.export`, `profile.stopExport`, `ai.run`, `ai.cancel`, `media.downloadFocused`, and `diagnostics.subscribe`.

## 3. Instagram Themes 2.0 Pipeline

`ThemeEngine` overrides Instagram's real Polaris/Prism `--ig-*` custom properties across both light and dark root selectors (`:root`, `:root.__ig-dark-mode`, `:root.__ig-light-mode`, `._aa4c`, `._aa4d`) inside a single `<style id="instamod-theme-style">`, followed by `<style id="instamod-custom-css">` so user CSS always wins last.

```mermaid
flowchart LR
  TOKENS["DISCOVERED_IG_TOKENS<br/>(src/modules/theme-tokens.ts)"]
  PRESETS["18 Built-in WCAG AA Presets<br/>(src/modules/theme-presets.ts)"]
  CUSTOM[("chrome.storage.local<br/>socialmodThemes + socialmodThemeDraft")]
  SCHED["SettingsManager<br/>theme + themeSchedule (off / system / time) + themeExtras"]
  STUDIO_UI["Side Panel Look -> Themes Studio<br/>(Live Post Preview + Contrast Check)"]
  ENGINE["ThemeEngine.buildThemeStylesheet<br/>(src/modules/theme-engine.ts)"]
  DOM["<style id='instamod-theme-style'><br/>+ <style id='instamod-custom-css'>"]

  STUDIO_UI -->|"60ms live draft"| CUSTOM
  STUDIO_UI -->|"Save / Schedule / Extras"| SCHED
  TOKENS --> ENGINE
  PRESETS --> ENGINE
  CUSTOM --> ENGINE
  SCHED --> ENGINE
  ENGINE --> DOM
```

## 4. Audience Story Viewer Pipeline

Triggered manually from the post hover pill (`Stories`), the video HUD eye button, or the Side Panel `Stories` view without waiting for AI analysis. Every start goes through a `SerialJobQueue`: if a job is already running, the new one waits and starts automatically when it ends. The queue is stored in the tab's `sessionStorage` (`socialmodStoryQueue`), so a reload restores it and re-queues the interrupted job; an Instagram rate limit holds the queue until the user resumes it. Each job freezes its options when queued: audience source (commenters, likers, or both), account limit (1 to 3,000), slides per account (0 = all), and slide order.

**How a view is sent.** `IgWeb.post` wraps every `/api/graphql` call in the same envelope the website uses: `av` (the `actorID` from the signed-in page config), `lsd` plus the `X-FB-LSD` header, `__user=0`, `__a=1`, `__comet_req=7`, and an `X-FB-Friendly-Name` header. The seen request is the site's own `PolarisStoriesV3SeenMutation` (doc_id `26234228992942885`); without `av`, Instagram answers the mutation normally but drops it. A story like uses `usePolarisStoriesV4LikeMutationLikeMutation` (doc_id `26938887309082050`) and is recorded instantly, listing the viewer with a heart. Likes run on their own serial chain with a 4 to 7 s gap regardless of Normal/Turbo (Instagram limits likes far more strictly than views: a Turbo run that liked back to back hit GraphQL error 1675004 "Rate limit exceeded"); view workers do not wait for them, and a rate limit on a like only turns likes off for the rest of the job. Instagram exposes no field that reflects a viewer's seen state in real time (the reel `seen` value, the stories tray and the app-host `reels_media` all stayed `0` right after a native view), so runs do not gate on a read-back; the optional like is the visible confirmation. The **Seen test** (`stories.startUsers` with `lab: true`) remains for diagnostics: it views each story of a chosen account with a different method (`graphql`, `v2host`, `v2`, `webroot`) and reports the raw replies and every reader's answer.

Speed is read live from settings. **Normal** runs one view at a time with `storyDelaySeconds`. **Turbo** runs four parallel workers with a 120 to 300 ms gap and shorter paging delays; on the first rate limit it pauses 30 s, re-queues the slide, and continues at normal speed, and a second limit ends the job.

The **Comment Liker** (`src/radar/comment-liker.ts`) reuses the same queue type (`socialmodCommentLikeQueue`): it pages comments until it has enough unique commenters, picks one comment per commenter (skipping your own and those you already liked), and calls `POST /api/v1/web/comments/like/{id}/` with the chosen delay and +/-25% jitter.

```mermaid
sequenceDiagram
  autonumber
  actor User
  participant Panel as Side Panel / Hover Pill / HUD
  participant Viewer as CommenterStoryViewer
  participant Web as IgWeb
  participant Main as interceptor.ts (MAIN)
  participant Bg as background.ts
  participant IG as Instagram Web Endpoints

  User->>Panel: Click Stories on focused post or Reel
  Panel->>Viewer: stories.start / enqueue({ idOrCode, delaySeconds })
  Viewer->>Viewer: SerialJobQueue waits for any running job
  opt Source includes commenters
    Viewer->>Web: getComments(pk, { includeReplies: true, stopWhen: enough unique commenters })
    loop Multi-cursor pagination (next_min_id / next_max_id + child_comments)
      Web->>IG: GET /api/v1/media/{pk}/comments/
      IG-->>Web: Comments + threaded replies
      Web-->>Viewer: onPage(fetched, batch) -> StoryNote(fetchingCommentsProgress)
    end
  end
  opt Source includes likers
    Viewer->>Web: getLikers(pk, { max: limit })
    Web->>IG: GET /api/v1/media/{pk}/likers/
    IG-->>Web: Likers (next_max_id when paged)
  end
  Viewer->>Viewer: Interleave, dedupe, story hints first, cut to the limit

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

  loop Each active account -> its first N unseen slides (oldest or newest first)
    Viewer->>Web: markStorySeen(ownerId, slide.pk, slide.takenAt)
    Web->>IG: POST /api/graphql PolarisStoriesV3SeenMutation (web envelope: av, lsd, __user, __a, __comet_req)
    opt Story likes = One each (first slide) or Every story
      Viewer->>Web: likeStory(slide.pk)
      Web->>IG: POST /api/graphql usePolarisStoriesV4LikeMutationLikeMutation { actor_id, media_id }
    end
    Viewer->>Viewer: Record slide in socialmodStoryViewerLedger + wait (Normal delay or Turbo gap)
    Viewer-->>Panel: stories.status -> formatStoryNote(note, lang)
  end

  opt Bypass was enabled
    Viewer->>Bg: STORY_SEEN_BYPASS (active: false)
  end
  Viewer-->>Panel: StoryNote(completed / completedLiked)
```

## 5. Radar Analysis and Comment Training Flow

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
    REPLY["Side Panel Smart Comment Composer<br/>+ In-Page Cancellable 6s Auto Countdown Dock"]

    SCAN --> MEDIA
    STORE --> SAMPLES
    MEDIA --> ENGINE
    SAMPLES --> ENGINE
    ENGINE --> CHECK --> VAULT --> REPLY
  end

  CARD --> DWELL
  CARD --> SCAN
```

## 6. Storage Layout and Trust Boundaries

| Storage Area | Key / Scope | Stored Data | Owner Module |
| :--- | :--- | :--- | :--- |
| `chrome.storage.sync` | Root keys (`UserSettings`) | Player, privacy, active theme id, `themeSchedule`, `themeExtras`, policy, extras, AI routing, and Radar preferences (no secrets) | `src/core/settings.ts` |
| `chrome.storage.local` | `sidepanelView`, `sidepanelLibraryTab`, `sidepanelSettingsTab`, `panelAppearance` | Last active Side Panel view/sub-tab and panel color mode, accent hue, and row density | `src/sidepanel/main.ts`, `src/sidepanel/ui/appearance.ts` |
| `chrome.storage.local` | `socialmodThemes`, `socialmodThemeDraft` | Custom user `IgTheme` definitions (up to 40) and transient live editor preview draft | `src/modules/theme-presets.ts`, `src/sidepanel/views/themes-editor.ts` |
| `chrome.storage.local` | `dmNicknames`, `dmBackground` | Local-only DM thread nicknames (`t:<id>` / `n:<name>`) and downscaled JPEG chat wallpaper | `src/modules/extras/dm/nicknames.ts`, `src/modules/extras/dm/background.ts`, `src/sidepanel/views/now.ts` |
| `chrome.storage.local` | `aiKeys`, `vault:*`, `googleAuth`, `chatgptStatus` | Local API keys, AES-GCM encrypted OAuth sessions (`vault:*` ciphertext), sign-in status | `src/ai/token-vault.ts`, `src/ai/google-auth.ts`, `src/ai/chatgpt.ts` |
| `chrome.storage.local` | `socialmodRadarVault` | Scanned post reports (120), deduplicated tools vault (300), posted comment log, auto-comment quotas | `src/radar/vault.ts` |
| `chrome.storage.local` | `socialmodCommentBank` | Up to 1,600 curated comments across 12 built-in niches and custom user niches | `src/radar/comment-bank.ts` |
| `chrome.storage.local` | `socialmodStoryViewerLedger` | 36h viewed story slide watermarks and last 200 viewed account entries | `src/radar/story-viewer.ts` |
| Page `sessionStorage` | `socialmodStoryQueue`, `socialmodCommentLikeQueue` | Waiting story and comment-like jobs plus the one in progress, restored after a reload in the same tab | `src/radar/job-queue.ts` |
| `chrome.storage.local` | `socialmodStoryQueryMeta`, `socialmodStorySeenMeta` | Verified persisted GraphQL `doc_id`s and Relay `providedVars` | `src/core/ig/web.ts` |
| `IndexedDB` | `instamod-vault` | Non-extractable AES-GCM key that encrypts the `vault:*` sessions | `src/ai/token-vault.ts` |
| Cache Storage | `instamod-models-v1`, `instamod-clean-audio-v1`, `instamod-shield-v1` | Demucs separation weights, cached clean-audio results, and CLIP / face visual shield models | `src/ml/separation/model-store.ts`, `src/ml/separation/result-cache.ts`, `src/ml/shield/store.ts` |
| Page `localStorage` | `__instamod_stealth__` | Boolean `{ story, dm }` flags read synchronously at `document_start` | `src/entrypoints/interceptor.ts`, `src/entrypoints/content.ts` |

## 7. Where to Edit Each Feature

- **Unified Chrome Side Panel (`src/sidepanel/`):**
  - `src/sidepanel/index.html`, `src/sidepanel/tokens.css`, `src/sidepanel/style.css`: Shell markup, SaaS design tokens (12-step cool-gray dark/light scales, 9-step dynamic HSL accent, bundled IBM Plex Sans Arabic), and logical RTL/LTR component styles.
  - `src/sidepanel/main.ts`, `src/sidepanel/copy.ts`: View router, icon rail / narrow bottom bar, `Ctrl+K` command index, and strict bilingual (`ar` / `en`) copy tables.
  - `src/sidepanel/ui/`: Reusable components (`components.ts`), appearance popover (`appearance.ts`), command palette (`command-palette.ts`), and localized bottom toast (`toast.ts`).
  - `src/sidepanel/views/`: `now.ts` (context hub, profile tools, DM editors, AI insights), `radar.ts`, `stories.ts`, `library.ts`, `create.ts`, `ai.ts`, `settings.ts`, and `themes-editor.ts`.
  - `src/sidepanel/bridge-types.ts`, `src/sidepanel/bridge-panel.ts`, `src/sidepanel/bridge-content.ts`: Active-tab port bridge protocol, client, and content-script dispatcher.

- **Page-Anchored Shadow DOM Surfaces (`src/ui/`):**
  - `src/ui/radar-panel.ts`: Floating Radar orb, post hover pill (`Radar Scan` + `Stories`), and in-page Comment Dock (6s cancellable auto-comment countdown + 1-click suggest).
  - `src/ui/open-side-panel.ts`, `src/ui/floating-launcher.ts`: `OPEN_SIDE_PANEL` relay helper with one-time toolbar hint and embedded `sidepanel/index.html` iframe fallback.
  - `src/ui/scrubber-bar.ts`, `src/ui/ai-drawer.ts`, `src/ui/osd-toast.ts`, `src/ui/icons.ts`: Video player HUD capsule, seek bar, and fallback AI drawer.
  - `src/ui/creator-studio.ts`, `src/ui/story-composer.ts`, `src/ui/story-editor/`: In-page Creator Studio and Story Composer modals (holding local `File`, canvas, and `MediaRecorder` state).

- **Instagram Themes 2.0 (`src/modules/`):**
  - `src/modules/theme-tokens.ts`: Real collected `--ig-*` custom properties, root/mode selectors, and WCAG 2.1 contrast math.
  - `src/modules/theme-presets.ts`: `IgTheme` schema, 18 built-in presets, custom theme storage, and JSON import/export validation.
  - `src/modules/theme-engine.ts`: Reactive `#instamod-theme-style` builder, OS/time-of-day scheduler, and page visual tweaks.

- **Radar, Comment Training, and Story Engagement (`src/radar/`):**
  - `src/radar/runtime.ts`, `src/radar/analyzer.ts`, `src/radar/comment-pick.ts`: Dwell detection, multimodal analysis, and smart comment selection.
  - `src/radar/comment-bank.ts`, `src/radar/vault.ts`: Niche training bank, Tools Vault, CSV/JSON export, and auto-comment safety quotas.
  - `src/radar/story-viewer.ts`, `src/radar/story-note.ts`: Audience story viewer (commenters/likers, limits, Normal/Turbo) and pure `StoryNote` / `LikeNote` formatters.
  - `src/radar/comment-liker.ts`, `src/radar/job-queue.ts`: One-like-per-commenter runner and the serial job queue shared by stories and likes.

- **Instagram Session API, AI Routing, On-Device ML, and MCP:**
  - `src/core/ig/web.ts`, `src/entrypoints/interceptor.ts`, `src/core/media-registry.ts`: Same-origin Instagram client, MAIN-world hooks, and media registry.
  - `src/core/ai-engine.ts`, `src/ai/router.ts`, `src/ai/page-insights.ts`, `src/ai/`: Multi-provider AI routing, frame/audio capture, OAuth flows, and Chrome built-in Gemini Nano wrapper.
  - `src/policy/`, `src/ml/`, `src/offscreen/`: Content policy engine, Demucs voice separation, YAMNet audio detection, and smart visual shield.
  - `src/mcp/`, `companion/socialmod-mcp/`: Local 23-tool MCP server and WebSocket extension bridge.

<div align="center">

<img src="screenshots/banner.png" alt="SocialMod: Instagram on the web, without the limits" width="100%"/>

<br/>

**An all-in-one, privacy-first browser extension that turns the web version of Instagram (and other social platforms) into a full creator and power-user tool, with on-device AI and a built-in MCP server for your own AI agents.**

![Manifest V3](https://img.shields.io/badge/Manifest-V3-7b61ff?style=flat-square)
![TypeScript](https://img.shields.io/badge/TypeScript-strict-2fb4ff?style=flat-square)
![MCP](https://img.shields.io/badge/MCP-23_tools-e8458b?style=flat-square)
![Browsers](https://img.shields.io/badge/Chrome%20·%20Edge%20·%20Brave%20·%20Opera%20·%20Arc-supported-22c58b?style=flat-square)
![License](https://img.shields.io/badge/license-MIT-f4f4f7?style=flat-square)

[Features](#-features) · [Creator Studio](#-creator-studio) · [AI agents (MCP)](#-ai-agents-mcp) · [Install](#-install) · [How to use](#-how-to-use) · [Develop & extend](#-develop--extend) · [Architecture](docs/architecture.md) · [Roadmap](#-roadmap)

</div>

---

## Why SocialMod

Instagram's phone app can do things its website can't: stories with music, interactive stickers, reels with licensed songs, scheduling, story viewers. SocialMod brings those features to the browser and adds things neither has:

- **Everything runs in your own browser session.** It uses the same requests Instagram's web app makes. Your password and cookies never leave the browser, and there is no SocialMod server.
- **No watermark, no tracking, no paywall.** All features are free and open source.
- **Your AI, your rules.** On-device models for filtering, the AI provider *you* sign in to for analysis, and a local MCP server so Claude Code, Codex, Cursor or Claude Desktop can work for you.

---

## ✨ Features

<table>
<tr>
<td width="50%" valign="top">

### 🎨 Creator tools
- **Creator Studio**: posts, carousels (up to 20), reels, story viewers
- **Story composer** with filters, text, drawing and interactive stickers
- **Instagram's music library** on stories and reels
- **Scheduling** through Instagram's own scheduler
- **Hashtag analyzer**, people tags, collaborators, location

</td>
<td width="50%" valign="top">

### 🤖 AI
- **AI agents (MCP)**: 23 tools for Claude Code, Codex, Cursor, Claude Desktop
- **AI that watches the video**: analysis, "what is this?" with sources, fact-check
- **On-device models**: music removal, smart content shield, music detection
- **Accounts, not keys**: ChatGPT, OpenRouter, Gemini, Chrome built-in AI

</td>
</tr>
<tr>
<td valign="top">

### ▶️ Player & media
- 60 fps Reels/video scrubber with glass controls
- YouTube-style keyboard shortcuts, hold-to-speed, auto-advance
- HD video and full-resolution image download
- **AI Post Radar & Story Viewer**: viral breakdown, tools vault, niche comment training bank, and an audience story viewer (commenters and/or likers, up to 3,000 accounts per post, Normal or Turbo speed)
- **Story likes**: like the first story of each account or every story while watching, paced separately from views so Turbo never floods likes
- **Comment likes**: like one comment from each commenter on a post, with your own count and delay
- **Job queue**: start another post while a run is going and it waits its turn, even across page reloads

</td>
<td valign="top">

### 🛡 Privacy & control
- **Unified Chrome Side Panel** (`Ctrl+K` command palette, dark/light/system UI)
- Ghost mode for stories and DMs
- "Following only" feed, topic and keyword filters with reasons
- **Instagram Themes 2.0**: 18 dark, light, sepia, high-contrast, and color-blind safe presets, live Theme Studio, and OS/time-of-day scheduling
- Focus mode, Reels passcode lock, quiet hours

</td>
</tr>
</table>

---

## 🎬 Creator Studio

One **+** button on Instagram opens everything you can create.

<div align="center">
<img src="screenshots/create-menu.png" width="300" alt="Create menu: Story, Post / Carousel, Reel, Story viewers"/>
</div>

### Posts and carousels

<div align="center">
<img src="screenshots/studio-post.png" width="88%" alt="Creator Studio: post and carousel composer"/>
</div>

- Up to **20 photos and videos** in one carousel, drag to reorder.
- Aspect presets: **original, 1:1, 4:5, 16:9**, with *fill* or a blurred *fit*.
- **People tags** you drag directly on the photo, **collaborators** (Collab invites, up to 5) and **location** search.
- **Caption tools**: live limits for characters (2200), hashtags (30) and mentions (20), plus a **hashtag analyzer** that shows each tag's post count and flags restricted tags.
- **Hide like counts** and **turn off comments**.
- **Schedule**: Instagram itself publishes the post at the time you pick, even with your computer off. No third-party server is involved.

### Reels with Instagram music

<div align="center">
<img src="screenshots/studio-reel.png" width="88%" alt="Creator Studio: reel composer with Instagram's music library"/>
</div>

- Search Instagram's **licensed music library** or browse **"For you"**, with a preview button on every track.
- The song is attached natively, so it appears **by name on the Reel**, like on the phone.
- **Cover frame picker**, "also show in profile grid", collaborators, location and scheduling.

### Stories with music and stickers

<img src="screenshots/story-music.png" align="right" width="230" alt="Story composer with music"/>

- An app-like **9:16 editor**: filters, Arabic-aware text, freehand drawing, emoji.
- **Interactive stickers**: poll, question, countdown, quiz, slider, mention, hashtag, location and **link**.
- **Music**: "For you", search, or **your own audio file**. You get the **full song**, Instagram's own **highlight points** (jump to the best part), start, length and volume controls. Photo stories become video stories automatically.
- Share to **Your story** or **Close friends**.

### Story viewers

Every viewer of each of your active stories, with a name filter and **CSV export**.

<br clear="right"/>

---

## ⚡ AI agents (MCP)

SocialMod includes a local **[Model Context Protocol](https://modelcontextprotocol.io) server**, so the AI agent you already use can work inside your logged-in Instagram, on any account type (personal, creator or business).

<div align="center">
<img src="screenshots/mcp-flow.png" width="100%" alt="How SocialMod MCP works: AI agent → socialmod-mcp → SocialMod extension → Instagram"/>
</div>

### Set it up (2 minutes)

**1. Install the server**

```sh
cd companion/socialmod-mcp
npm install
```

**2. Register it with your agent**

```sh
# Claude Code
claude mcp add socialmod -- node /absolute/path/to/companion/socialmod-mcp/index.mjs

# Codex
codex mcp add socialmod -- node /absolute/path/to/companion/socialmod-mcp/index.mjs
```

For Cursor, Claude Desktop or any other client, add this to its MCP config:

```json
{ "mcpServers": { "socialmod": { "command": "node", "args": ["/absolute/path/to/companion/socialmod-mcp/index.mjs"] } } }
```

**3. Pair the browser (once)**

```sh
node companion/socialmod-mcp/index.mjs --pair     # prints your pairing code
```

In Chrome, click the **SocialMod** toolbar icon to open the Side Panel, go to **Settings** → **Extras** → **AI agents (MCP)**, paste the code into **Pairing code**, and turn on **Connect AI agents**. The status line shows **Connected ✓**.

### Try it

```text
Who am I logged in as, and how many followers do I have?
Show me the last 5 posts of @nasa with their like counts.
Find a calm Fairuz song and publish ~/Videos/sunset.mp4 as a reel with it, scheduled for tomorrow 9am.
Scan my audience and tell me who unfollowed me and who doesn't follow me back.
Check these hashtags and keep only the ones under 1M posts: #travel #baghdad #streetphoto
Download the last 20 posts of @natgeo.
```

### Tools (23)

| Group | Tools |
|---|---|
| **Account & profiles** | `account_info`, `profile_get`, `posts_list`, `saved_list`, `search` (users, places, hashtag posts) |
| **Audience** | `followers_list`, `audience_scan` → `audience_report` (unfollowed you, new followers, not following back, fans; CSV export), `friendship_status`, `follow_requests_list` |
| **Stories** | `my_stories`, `story_viewers` |
| **Publishing** | `publish_post` (photo or carousel up to 20, tags, collaborators, location, scheduling), `publish_reel` (Instagram music, cover, scheduling), `publish_story` (close friends, link sticker) |
| **Helpers** | `music_search`, `location_search`, `hashtag_info`, `notifications_list` |
| **Messages** | `dm_inbox`, `dm_thread` |
| **Downloads** | `media_download`, `profile_download` (original quality, saved to `Downloads/SocialMod/`) |

- **Media** for publishing are local file paths or public http(s) URLs (up to 100 MB per file).
- **Human pace**: calls go through one queue per account with natural gaps; long jobs (audience scans) run in the background and are polled. `instant: true` skips the queue when you explicitly ask.
- Your agent asks for permission before each publishing tool, as usual.

### Security model

| Protection | What it does |
|---|---|
| Loopback only | The server listens on `127.0.0.1` and accepts sockets only from the SocialMod extension's id. |
| Mutual pairing | Server and extension each prove they hold the pairing code (HMAC challenge in both directions) before any call. Another local program can impersonate neither side. |
| Media guard | Only real photo/video files are accepted: the extension *and* file signature are checked, with real-path resolution. URLs must be public: local, private and link-local addresses are refused at connect time, on every redirect, with a total download deadline. |
| Trusted tool list | The tool names and descriptions your agent sees come only from the server's bundled list. |
| No telemetry | Nothing is reported anywhere. Instagram traffic is your browser's own. |

Options: `SOCIALMOD_MCP_PORT` (default `48390`), `SOCIALMOD_MCP_HOME` (pairing code location, default `~/.socialmod`), `SOCIALMOD_EXTENSION_IDS`.

---

## 🧠 AI that watches the video

<img src="screenshots/ai.png" align="right" width="240" alt="AI tab"/>

SocialMod has two independent AI layers.

**1. On-device models (no account, no uploads).** They run locally via **onnxruntime-web** with WebGPU (CPU fallback). You download them once from the **Filters** tab, and they then work offline.
- **Music removal**: an HTDemucs model separates the voices and plays them in sync with the video.
- **Content shield**: a person detector (D-FINE) plus a CLIP model recognize people, including in hijab, niqab or abaya, from behind, or in drawings, and blur **only the person region**.
- **Music detection**: YAMNet tells music from speech. Recitation without instruments is not treated as music.

**2. Providers you sign in to (accounts, not keys).** Requests go **directly** from your browser to the provider you chose.
- **ChatGPT** (your plan), **OpenRouter** (Claude, Gemini, GPT, free models), **Google Gemini** (free), Chrome's **built-in model**, or any **OpenAI-compatible endpoint**.
- An **Auto router** picks the best connected provider per task. Models that accept video watch it with sound; others get sampled frames.
- Actions: **full video analysis**, **"what is this?" with real web sources**, **speech extraction + fact-check with cited links**, ad/credibility check, free-form questions.

<br clear="right"/>

<div align="center">
<table>
<tr>
<td><img src="screenshots/now.png" width="210" alt="Now hub"/></td>
<td><img src="screenshots/radar.png" width="210" alt="AI Post Radar"/></td>
<td><img src="screenshots/look.png" width="210" alt="Instagram Themes 2.0"/></td>
<td><img src="screenshots/player.png" width="210" alt="Player settings"/></td>
</tr>
<tr>
<td align="center"><sub>Now hub & AI insights</sub></td>
<td align="center"><sub>AI Post Radar</sub></td>
<td align="center"><sub>Themes 2.0 Studio</sub></td>
<td align="center"><sub>Player & shortcuts</sub></td>
</tr>
<tr>
<td><img src="screenshots/filters.png" width="210" alt="Filters"/></td>
<td><img src="screenshots/tools.png" width="210" alt="Extras"/></td>
<td><img src="screenshots/privacy.png" width="210" alt="Privacy"/></td>
<td><img src="screenshots/status.png" width="210" alt="Status"/></td>
</tr>
<tr>
<td align="center"><sub>On-device filtering</sub></td>
<td align="center"><sub>Extras & Radar rules</sub></td>
<td align="center"><sub>Privacy</sub></td>
<td align="center"><sub>Live tab status</sub></td>
</tr>
</table>
</div>

---

## 📦 Install

**From a release (no build needed):**

1. Download `SocialMod-<version>.zip` from the [latest release](https://github.com/MRK0x/SocialMod/releases/latest) and unzip it to a folder you will keep (do not delete it after installing).
2. Open `chrome://extensions` (or `edge://extensions`) and turn on **Developer mode**.
3. Click **Load unpacked** and choose the unzipped folder (the one that contains `manifest.json`).
4. Open instagram.com and refresh. To update later, unzip the new release over the same folder and press **Reload** on the extension.

**From source:**

```bash
git clone https://github.com/MRK0x/SocialMod.git
cd SocialMod
npm install
npm run build        # the loadable extension is written to dist/
```

Then in your browser:

1. Open `chrome://extensions` (or `edge://extensions`).
2. Turn on **Developer mode**.
3. Click **Load unpacked** and choose the `dist/` folder.
4. Open instagram.com and refresh.

> The on-device models (music removal ~166 MB, content shield ~65–100 MB) are **not** bundled. Download them once from the **Filters** tab.

---

## 🧭 How to use

| I want to… | Do this |
|---|---|
| **Open the Side Panel or search controls** | Click the **SocialMod** toolbar icon (or the floating side handle on the page) to open the Side Panel beside your tab. Press `Ctrl+K` (`⌘K` on macOS) inside the panel to jump to any view, setting, or quick action. |
| **Scan a post with AI Radar** | Hover any post or Reel and click **Radar Scan** (or open **Radar** → **Scan current**) to get its viral breakdown, discovered tools, and niche-trained smart comments. |
| **Watch audience stories** | Hover any post or Reel and click **Stories** (or open **Stories** in the Side Panel). Choose the audience (**Commenters**, **Likers** or **Both**), how many accounts to check (100 to 1,000, or a custom number up to 3,000), how many stories per account (1, 2, 3, 5, All or custom, oldest or newest first), and the speed: **Normal** uses your delay in seconds, **Turbo** watches several stories in parallel and drops to Normal on its own if Instagram slows it down. Under **Story likes** pick **Off**, **One each** (the first story of every account, the default) or **Every story**: a like is recorded instantly and lists you with a heart in the author's viewers, so it is the visible proof that the view landed. Likes are sent one at a time with a 4 to 7 second gap at any speed, and if Instagram limits likes, only likes stop while viewing continues. Click **Watch stories now**. Views use the exact request Instagram's own website sends. |
| **Watch specific accounts / run a seen test** | In **Stories of Specific Accounts**, type one or more usernames and click **Watch their stories**. **Seen test** views each story of an account with a different method and produces a copyable report, useful with your own second account to check the viewers list. |
| **Queue several posts** | While a run is going, focus another post and click **Add to queue**. Queued jobs start one after another, keep the options you chose, and survive a page reload. **Stop** ends only the current job; **Stop all** also clears the queue. After an Instagram limit the queue waits until you click **Resume queue**. |
| **Like commenters' comments** | In the **Stories** view, under **Like Commenters' Comments**, pick how many commenters (50, 100, 200, 500, All or any custom number) and the delay between likes, then click **Start liking now**. Your own comments and ones you already liked are skipped. |
| **Post a story with music** | Open **Create** → **Story** (or click **+** on Instagram) → pick a photo or video → 🎵 → choose a song (or *From computer*) → pick the start or a highlight → **Your story** / **Close friends** → **Share**. |
| **Add stickers** | In the story editor click the sticker icon → poll, question, countdown, quiz, slider, mention, hashtag, location, link. Click a sticker again to edit it. |
| **Publish a carousel** | Open **Create** → **Post / Carousel** → drop up to 20 files → drag to reorder → choose aspect → write the caption → **Share**. |
| **Tag people** | In the post composer open **Tag people**, search an account, then drag its tag on the photo. |
| **Publish a reel with music** | Open **Create** → **Reel** → drop the video → pick a song under **Music** → slide to choose the cover → **Share**. |
| **Schedule** | Tick **Schedule**, pick a date and time (at least 15 minutes ahead) → **Schedule**. Instagram publishes it. |
| **Check hashtags** | Write them in the caption → **Analyze hashtags**. Huge tags are shown in orange, restricted ones in red. |
| **See story viewers** | Open **Create** → **Story viewers** → pick a story → filter or **Export CSV**. |
| **Let my AI agent do it** | Follow [AI agents (MCP)](#-ai-agents-mcp), then ask in plain language. |
| **Change language or customize themes** | Toggle **EN / عربي** in the Side Panel header. Open **Settings** → **Look** to pick from 18 dark/light/accessible presets, edit colours live with WCAG contrast checks, or set an automatic OS/time-of-day schedule. |

---

## 🛠 Develop & extend

SocialMod is open for development: fork it, add features, add platforms, add MCP tools.

```bash
npm run typecheck    # strict TypeScript
npm run build        # bundle into dist/ (also refreshes the MCP tool snapshot)
```

### Architecture

[`docs/architecture.md`](docs/architecture.md) maps the whole extension with diagrams: the five execution contexts and the messages between them, the Commenters Story Viewer pipeline, the Radar analysis and comment-training flow, every storage key with its owner module, and where to edit each feature.

### Code map

| Path | Role |
|---|---|
| `src/entrypoints/interceptor.ts` | MAIN world, `document_start`: reads *clones* of responses the site already loads. |
| `src/entrypoints/content.ts` | Isolated world: mounts all UI in Shadow DOM and starts modules per platform. |
| `src/entrypoints/background.ts` | Service worker: network rules, downloads, AI requests, OAuth, MCP bridge. |
| `src/offscreen/` | On-device ML (WebGPU / WASM). |
| `src/core/ig/web.ts` | **IgWeb**: the Instagram web client (tokens, uploads, publishing, music, places, DMs, followers). |
| `src/ui/creator-studio.ts` | Creator Studio (posts, carousels, reels, viewers). |
| `src/ui/story-composer.ts`, `src/ui/story-editor/` | Story composer, editor model, recorder. |
| `src/mcp/tools.json` | MCP tool definitions, the **single source of truth** for the extension and the server. |
| `src/mcp/handlers.ts` | Tool implementations (run in the Instagram tab). |
| `src/mcp/bridge-bg.ts` | Extension side of the bridge: pairing, pacing queue, background jobs, downloads. |
| `companion/socialmod-mcp/` | The MCP server (Node ≥ 20). |
| `src/core/platform.ts` | Per-site behavior, so new platforms can be added without touching the rest. |
| `src/sidepanel/` | Unified Chrome Side Panel (`Now`, `Radar`, `Stories`, `Library`, `Create`, `AI`, `Settings`), SaaS design tokens, `Ctrl+K` command palette, and active-tab port bridge (Arabic RTL / English LTR). |
| `src/modules/theme-engine.ts`, `theme-tokens.ts`, `theme-presets.ts` | Instagram Themes 2.0 token engine, 18 built-in dark/light/accessible presets, user theme storage, and scheduling. |

### Add an MCP tool in three steps

1. **Describe it** in `src/mcp/tools.json`: `name`, `risk` (`read` or `write`), `description`, `inputSchema`.
2. **Implement it** in `src/mcp/handlers.ts` by adding a function to `TOOLS`. Use `IgWeb` for Instagram calls, so you get the session, tokens and safe JSON parsing.
3. **Build** (`npm run build`). The server picks up the new tool automatically, and agents see it after the browser reconnects.

### Guidelines

- Reuse what Instagram's own web app does: same-origin requests, the signed-in session, human pacing. Never collect or forward credentials.
- Keep UI inside Shadow DOM, and keep it bilingual with RTL support.
- Run `npm run typecheck` before opening a pull request, and test on a real browser.

---

## 🗺 Roadmap

- **🧠 Analytics + AI skills (coming next).** Account and content analytics (growth, best posting times, top content, audience insights) together with ready-made **AI skills**: packaged workflows your AI uses directly, such as content planning, caption and hashtag strategy, audience cleanup and reporting. They will work **fully integrated with your own AI**, through the MCP server and the providers you connect, or **you can add and customize them yourself**.
- **Messages**: sending DMs, quick replies and templates from the web and via MCP.
- **Engagement tools**: likes, comments, follow/unfollow via MCP.
- **Notes**, highlights management and multi-account switching.
- More platforms, built on the same `platform.ts` adapter.

Ideas and pull requests are welcome.

---

## 🌐 Supported platforms

| Platform | Player | Shortcuts | Download | AI | Creator tools & MCP |
| :--- | :---: | :---: | :---: | :---: | :---: |
| Instagram | ✔ | always | ✔ | ✔ | ✔ |
| X (Twitter) | ✔ | on hover | ✔ | ✔ | — |
| Facebook | ✔ | on hover | ✔ | ✔ | — |
| YouTube | capsule only | off | — | ✔ | — |
| TikTok | ✔ | on hover | ✔ | ✔ | — |

---

## 🔒 Privacy policy

*Last updated: November 29, 2026. This policy covers the SocialMod browser extension and the optional `socialmod-mcp` local server.*

**The short version:** SocialMod has no servers. The developer never receives, stores, sells or shares any of your data.

**What the extension handles, and where it stays**

| Data | Why | Where it goes |
|---|---|---|
| Pages and media of the sites you visit (Instagram, X, Facebook, YouTube, TikTok) | Player, filters, downloads, creator tools | Processed **in your browser only** |
| Your Instagram session (cookies) | Publishing, music, viewers, MCP tools act as you | Used by your browser for requests to Instagram only. SocialMod never reads it out or sends it anywhere else |
| Media you choose to publish | Stories, posts, reels | Uploaded **directly to Instagram**, at your request |
| Direct messages, followers, story viewers | Shown to you, or to your own AI agent when you connect MCP | Stay on your computer |
| Settings, AI keys or tokens you add | Remember your choices | `chrome.storage` on your device. Keys are never synced |
| Video frames, audio or text you send to AI | AI analysis you ask for | Sent **only to the AI provider you picked** (e.g. OpenAI, Google, OpenRouter), under that provider's policy |

**What SocialMod does not do:** no analytics or telemetry, no ads, no tracking, no selling or transferring of data, no use of data for unrelated purposes or for credit decisions, and no remote code.

**On-device models** are downloaded once from public model hosts (Hugging Face) when you ask for them, and run locally.

**AI agents (MCP):** the optional local server listens on `127.0.0.1` only, pairs with the extension using a secret code, and relays your agent's requests to your own browser. Nothing goes through a third party.

**Your control:** every feature can be turned off in settings. Removing the extension deletes all of its local data.

**Contact:** open an issue at [github.com/MRK0x/SocialMod/issues](https://github.com/MRK0x/SocialMod/issues).

## ⚠️ Disclaimer

SocialMod is an independent, educational project. It is not affiliated with, endorsed by, or sponsored by Instagram, Meta, or any platform it runs on. Use it on your own account, at your own risk, and according to each platform's terms. Features that rely on a platform's private layout or endpoints may break when the platform changes.

## 📄 License

[MIT](LICENSE)

## 🙏 Credits

- Created and maintained by **MRK0x**.
- Built with AI pair-programming: Claude Code, OpenAI Codex and Google Gemini.

<div align="center">

# SocialMod

**An all-in-one, privacy-first browser extension that turns the web version of Instagram (and other social platforms) into a power-user experience — with on-device AI.**

Manifest V3 · TypeScript · Runs on Chrome, Edge, Brave, Opera, Arc · No tracking · No middle server

</div>

---

SocialMod adds the features the web is missing — a real Reels player, story composer, feed/algorithm control, and AI that actually *watches* the video — while doing the heavy work **on your own machine**. API keys are optional (sign in with an account instead), AI model inference for filtering runs locally with WebGPU, and nothing about you is sent to any server that isn't the official provider you chose.

<div align="center">
<img src="screenshots/poster.png" width="420" alt="SocialMod"/>
</div>

<div align="center">
<table>
<tr>
<td><img src="screenshots/player.png" width="230" alt="Player tab"/></td>
<td><img src="screenshots/ai.png" width="230" alt="AI accounts"/></td>
<td><img src="screenshots/filters.png" width="230" alt="Filters / on-device models"/></td>
</tr>
<tr>
<td align="center"><sub>Player & shortcuts</sub></td>
<td align="center"><sub>AI — accounts, no key needed</sub></td>
<td align="center"><sub>On-device filtering</sub></td>
</tr>
</table>
</div>

## Highlights

### Player & media
- **60 fps Reels/video scrubber** anchored to the active video, with a hover glass capsule (time, volume, speed, Picture-in-Picture, HD download).
- **YouTube-style keyboard shortcuts** that pause automatically inside text fields.
- **Auto-advance** to the next Reel, **remember playback speed**, **hold-to-speed** (press to fast-forward), and **direct HD download** of the original CDN file.
- **Full-resolution image download** on hover for posts, carousels, stories and tweets.

### On-device AI filtering (no cloud, no uploads)
- **Remove background music, keep the voices** — a local HTDemucs model separates vocals and plays them in sync with the video. Works on Instagram; falls back gracefully on weak hardware.
- **Smart content shield** — a person detector + CLIP understanding model that recognizes people even in hijab/niqab/abaya, from behind, or in drawings, and blurs **only the person region**. Cover styles: blur, mosaic, grayscale, black/white, custom color; separate rules for images and video.
- **Music detection** (YAMNet) distinguishes music from speech; recitation without instruments is not treated as music.

### Algorithm & feed control
- **"Following only" chronological feed**, **Explore/Reels filtering** by 20 built-in topics (Arabic + English), blocked keywords, blocked/trusted accounts, whitelist or blacklist mode.
- Every hidden item shows *why* it was hidden, with a one-click reveal.

### AI that watches the video — accounts, not keys
<img src="screenshots/ai.png" align="right" width="250" alt="AI tab"/>

- **Sign in with an account** instead of pasting keys: ChatGPT (your Plus/Pro plan, via OpenAI's official program), OpenRouter (Claude, Gemini, GPT and free models), Google Gemini (free), or Chrome's **built-in on-device model** (no account at all).
- **Auto mode** picks the best connected provider for each task.
- Actions: **full video analysis**, **"what is this video?" with real web sources**, **speech extraction + fact-check with cited links**, ad/credibility analysis, and a free-form **ask** box.
- Gemini and (via OpenRouter) Google models can watch the whole video with sound; other models receive sampled frames.

### Story composer
- An app-like 9:16 editor: filters, text (Arabic-aware), freehand drawing, interactive stickers (poll, question, countdown, quiz, mention, hashtag, location, **link**), a preview step, and H.264 video re-encode so overlays burn into video stories.
- **Instagram's music library on stories**: "For you" list, search, full-length songs with Instagram's own highlight points, start/length/volume controls, or **your own audio file**. The song is mixed into the story; photo stories become video stories automatically.
- Share to **Your story** or **Close friends**. No watermark, no tracking.

### SocialMod Studio (desktop publisher)
- One **+** button opens Story, Post, Reel or Story viewers.
- **Posts and carousels**: up to 20 photos and videos, drag to reorder, aspect presets (original, 1:1, 4:5, 16:9) with fill or blurred fit.
- **Reels**: Instagram music credited by name on the Reel, cover-frame picker, "also show in grid".
- **People tags** dragged directly on the photo, **collaborators** (Collab invites), **location** search, hide like counts, turn off comments.
- **Caption tools**: live character / hashtag / mention limits and a **hashtag analyzer** (post counts, restricted tags).
- **Scheduling with Instagram's own scheduler**: the post is published by Instagram at the chosen time, even with the computer off. No third-party server.
- **Story viewers**: every viewer of each active story, filter by name, export to CSV.
- Everything runs through the signed-in web session, the same requests Instagram's web app makes.

### How the AI works

SocialMod has two independent AI layers.

**1. On-device models (no account, no uploads).** These run locally in an offscreen
document via **onnxruntime-web** with WebGPU (CPU fallback). Models are downloaded once
from the Filters tab and cached; nothing is sent anywhere.
- *Music removal* — an HTDemucs source-separation model splits the audio into stems and
  plays the vocal stem back in sync with the video.
- *Content shield* — a person detector (D-FINE) finds people, and a CLIP vision model
  compares each person crop against a prompt ensemble (woman / hijab / niqab / abaya /
  from behind / drawing / man / mannequin…) to decide what to cover, region by region.
- *Music detection* — YAMNet classifies 0.96 s audio windows as music vs. speech.

**2. Cloud providers you connect (accounts, not keys).** Requests go from the background
service worker **directly** to the provider you chose — there is no SocialMod server.
- Providers: **ChatGPT** (your plan, via OpenAI's official plan-usage program and a tiny
  local companion), **OpenRouter** (Claude, Gemini, GPT, free models), **Google Gemini**
  (free key or Google sign-in), a **custom OpenAI-compatible endpoint**, or Chrome's
  **built-in on-device model**.
- An **Auto router** scores each connected provider per task: *watch the whole video with
  sound* prefers Gemini/OpenRouter-Google; *transcription* prefers audio-capable models;
  *web-sourced answers* prefer providers with search grounding; plain text falls back
  across all of them.
- The video itself is handed to models that accept video; others receive sampled frames.
  Speech is extracted (Instagram captions when present, otherwise on-device audio
  extraction → a speech-capable provider), then fact-checked with **cited links**.

## Architecture

Four isolated execution contexts keep the host site fast and the design safe:

| Context | File | Role |
| :--- | :--- | :--- |
| MAIN interceptor | `src/entrypoints/interceptor.ts` | At `document_start`, reads *clones* of `fetch`/XHR responses — never issues extra requests to the platform. |
| ISOLATED content | `src/entrypoints/content.ts` | Mounts all UI inside Shadow DOM, wires the player, filters, tools, and routes per platform. |
| Service worker | `src/entrypoints/background.ts` | Network rules (declarativeNetRequest), downloads, AI requests (keys never leave it), and OAuth. |
| Offscreen | `src/offscreen/offscreen.ts` | Runs the on-device ML models (WebGPU/WASM). |

The popup (`src/popup/`) is the settings UI; `src/core/platform.ts` adapts behavior per site
so new platforms can be added without touching the rest.

## How it was built

SocialMod was built iteratively, **pair-programmed with AI coding assistants** (Anthropic's
Claude Code driving the implementation), with every change type-checked (`tsc`), bundled
with esbuild, and the settings UI verified for WCAG-AA contrast on each edit. The on-device
models were validated with real inference runs before shipping, and features were tested on a
live browser against the real sites. Where a capability only existed in the mobile apps, the
behavior was studied through static and on-device analysis to reproduce it safely from the
user's own web session — see the project notes for the approach and its honest limits.

## Privacy & extras
- **Ghost mode** for story and DM seen-receipts, **hide sponsored & suggested posts**, **focus mode** (hide Reels/Explore), **Reels passcode lock**, **quiet hours**.
- **DM tools**: download voice messages, local-only nicknames, local-only custom chat background.
- **Confirm before** like/follow/call, **inline insights** under posts, **profile tools** (copy name/bio, export followers), **comment search**.
- **Native themes** (AMOLED, Tokyo Night, Midnight, Warm Dusk, Rose Quartz) + custom CSS.
- Bilingual UI (Arabic RTL / English LTR), live **Status** tab showing which features are actually firing.

## Supported platforms

| Platform | Player | Shortcuts | Download | AI | Instagram-only features |
| :--- | :---: | :---: | :---: | :---: | :---: |
| Instagram | ✔ | always | ✔ | ✔ | ghost mode, story composer, filters, themes |
| X (Twitter) | ✔ | on hover | ✔ | ✔ | — |
| Facebook | ✔ | on hover | ✔ | ✔ | — |
| YouTube | capsule only | off | — | ✔ | — |
| TikTok | ✔ | on hover | ✔ | ✔ | — |

<div align="center">
<img src="screenshots/filters.png" width="220" alt="Filters"/>
<img src="screenshots/tools.png" width="220" alt="Tools"/>
<img src="screenshots/status.png" width="220" alt="Status"/>
</div>

## Install

**From source (recommended):**

```bash
npm install
npm run build      # outputs the loadable extension into dist/
```

Then in your browser:

1. Open `chrome://extensions` (or `edge://extensions`).
2. Enable **Developer mode**.
3. Click **Load unpacked** and select the `dist/` folder.
4. Open a supported site and refresh.

> The on-device models (music removal ~166 MB, content shield ~65–100 MB) are **not** bundled — download them once from the extension's **Filters** tab. They then run offline.

## AI agents (MCP)

SocialMod ships a local **MCP server** so Claude Code, Codex, Cursor or Claude Desktop can work inside your own logged-in Instagram, on any account type (personal, creator, business).

```
AI agent ──stdio (MCP)──▶ socialmod-mcp ──ws://127.0.0.1:48390──▶ SocialMod extension ──▶ Instagram (your session)
```

**Install**

```sh
cd companion/socialmod-mcp && npm install
claude mcp add socialmod -- node /absolute/path/to/companion/socialmod-mcp/index.mjs
# Codex: codex mcp add socialmod -- node /absolute/path/to/companion/socialmod-mcp/index.mjs
```

Then pair the browser once: run `node companion/socialmod-mcp/index.mjs --pair`, paste the code in SocialMod settings → **Tools** → **Pairing code**, and turn on **Connect AI agents**. The status line turns to *Connected*.

**Tools (23)**

| Group | Tools |
|---|---|
| Account & profiles | `account_info`, `profile_get`, `posts_list`, `saved_list`, `search` (users, places, hashtag posts) |
| Audience | `followers_list`, `audience_scan` → `audience_report` (who unfollowed you, new followers, not following back, fans; CSV export), `friendship_status`, `follow_requests_list` |
| Stories | `my_stories`, `story_viewers` |
| Publishing | `publish_post` (photo or carousel up to 20, tags, collaborators, location, scheduling), `publish_reel` (Instagram music, cover, scheduling), `publish_story` (close friends, link sticker) |
| Helpers | `music_search`, `location_search`, `hashtag_info`, `notifications_list` |
| Messages | `dm_inbox`, `dm_thread` |
| Downloads | `media_download`, `profile_download` (original quality, to `Downloads/SocialMod/`) |

Media for publishing are local file paths or http(s) URLs. Calls are queued at a human pace per account (`instant: true` skips it when you explicitly ask).

**Privacy and safety:** the server binds `127.0.0.1` only and accepts connections solely from the SocialMod extension's id. Server and extension prove to each other that they hold the pairing code (HMAC challenge both ways) before any call, so another local program can impersonate neither. Media arguments must be real photo/video files (extension and file signature checked) or public http(s) URLs; local, private and link-local addresses are refused. Tool descriptions shown to the agent come only from the server's bundled list. It never sees your password or cookies; Instagram traffic is your browser's own. Nothing is sent to any third-party server. Options: `SOCIALMOD_MCP_PORT` (default `48390`), `SOCIALMOD_EXTENSION_IDS`, `SOCIALMOD_MCP_HOME` (pairing code location, default `~/.socialmod`).

## AI setup (optional, no key required)

Open the extension → **AI** tab:

- **ChatGPT** — Sign in to use your ChatGPT plan through OpenAI's official plan-usage program (runs via the small local companion in [`companion/chatgpt-bridge/`](companion/chatgpt-bridge/)).
- **OpenRouter** — one sign-in gives you Claude, Gemini, GPT and free models.
- **Google Gemini** — free; sign in with Google or paste a free AI Studio key.
- **On-device (Chrome)** — no account; uses Chrome's built-in model where available.
- **Custom endpoint** — any OpenAI-compatible server (LiteLLM, Ollama, vLLM…).

Keys (when used) are stored only in `chrome.storage.local` and never synced.

## Build & develop

```bash
npm run typecheck   # strict TypeScript check
npm run build       # production bundle into dist/
```

Entry points: `interceptor` (MAIN world, passive response reading), `content` (isolated world + UI), `background` (service worker: network rules, downloads, AI requests, OAuth), `offscreen` (on-device ML), `popup` (settings UI).

## Privacy

- Processing happens **in your browser**. The passive interceptor only reads *clones* of responses the site already sends — it never issues extra requests to the platform.
- On-device models analyze audio/images locally; **no media is uploaded**.
- AI requests go directly from your browser to the official provider you chose. No analytics, no middle server.

## Disclaimer

SocialMod is an independent, educational project. It is not affiliated with, endorsed by, or sponsored by Instagram, Meta, or any platform it runs on. Use it on your own account, at your own risk, and in accordance with each platform's terms. Features that rely on a platform's private layout or endpoints may break when the platform changes.

## License

[MIT](LICENSE)

## Credits

- Created and maintained by MRK0x.
- Built with AI pair-programming (Claude Code and Google Gemini).

## Credits

- Created and maintained by MRK0x.
- Built with AI pair-programming (Claude Code and Google Gemini).

> Also built with OpenAI Codex.

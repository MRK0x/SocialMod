<div align="center">

# SocialMod

**An all-in-one, privacy-first browser extension that turns the web version of Instagram (and other social platforms) into a power-user experience — with on-device AI.**

Manifest V3 · TypeScript · Runs on Chrome, Edge, Brave, Opera, Arc · No tracking · No middle server

</div>

---

SocialMod adds the features the web is missing — a real Reels player, story composer, feed/algorithm control, and AI that actually *watches* the video — while doing the heavy work **on your own machine**. API keys are optional (sign in with an account instead), AI model inference for filtering runs locally with WebGPU, and nothing about you is sent to any server that isn't the official provider you chose.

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
- An app-like 9:16 editor: filters, text (Arabic-aware), freehand drawing, interactive stickers (poll, question, countdown, quiz, mention, hashtag, location), a preview step, and H.264 video re-encode so overlays burn into video stories.

### Privacy & extras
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

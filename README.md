# YouTube Speed Sense

A zero-build Manifest V3 Chrome extension that automatically sets YouTube playback speed per video using a fast **tiered local-first classification pipeline**, styled with a monochrome neo-brutalist UI inspired by [tylerbarron.com](https://tylerbarron.com).

## How Classification Works (Tiered Pipeline)

Every YouTube video runs through the fastest, most deterministic tier first — with **zero external calls by default**:

1. **Guardrails (`0ms`, local):** Optionally keeps livestreams at `1.0x` and skips YouTube Shorts. Defers speed adjustments during ads until the main video begins.
2. **Pinned Channel Rules (`0ms`, local):** Pin any channel in one click from the popup to always play at a specific speed.
3. **Weighted Local Matching (`<1ms`, local):** Reads YouTube's live player metadata (title, channel, official YouTube category, video tags, and only the opening 250 characters of the description to ignore footer boilerplate like *"Music by..."*). Uses symbol-safe boundary matching (`c++`, `q&a`, etc.) and picks the highest-scoring category.
4. **Persistent Cache (`0ms`, local):** Previously classified videos are cached per category configuration in `chrome.storage.local` (LRU, up to 500 videos) and invalidated automatically when you edit categories.
5. **Optional TypeSafe Jev API (`~100–300ms`, cloud):** If you add a [TypeSafe AI](https://typesafe.ai) API key, ambiguous videos are classified in a single `choice` pass (`POST https://api.typesafe.ai/v1/systemone`) with calibrated confidence scores.
6. **Chrome Built-in AI / Gemini Nano (`~300ms–1.5s`, 100% local):** On supported desktop Chrome devices, falls back to Chrome's on-device `LanguageModel` API with JSON schema constraints — no API key and no external network requests.

## Features

- **Native YouTube Player Control:** Uses an MV3 `MAIN`-world bridge (`youtube-bridge.js`) to read live `playerResponse` metadata and call `movie_player.setPlaybackRate()` directly (no UI menu clicking, no fake keystrokes, no persistent full-DOM `MutationObserver`s).
- **Per-Channel Pinning:** 1-click pin/unpin for the currently playing channel right in the popup.
- **Toolbar Speed Badge:** Shows the active speed (`2x`, `1.5x`, `1x`, or `OFF`) on the extension icon.
- **Manual Override Respect:** Manually changing speed in YouTube or via the popup's quick-speed bar stays in effect for the rest of the video.
- **YouTube Native Category Chips:** Map official YouTube categories (e.g., `Music`, `Education`, `Howto & Style`) directly to your custom categories for instant 0ms matching.
- **Import / Export JSON:** Back up or share your categories and channel rules (API keys are never exported or synced).

## Installation & Development (Zero Build)

No build step or `npm install` is required.

1. Open `chrome://extensions/` in Chrome.
2. Enable **Developer mode**.
3. Click **Load unpacked** and select this repository folder.
4. Reload any open YouTube tabs.

### Packaging for the Chrome Web Store

Because there is no build step, zip the extension files directly from the repo root (excluding `.git`, `README.md`, and `PRIVACY_POLICY.md`):

```bash
zip -r youtube-speed-sense-v2.0.0.zip \
  manifest.json shared.js youtube-bridge.js content.js background.js \
  popup.html popup.css popup.js preferences.json icons/
```

## File Structure

```text
├── manifest.json       # MV3 manifest (MAIN + ISOLATED content scripts, optional Jev host permission)
├── shared.js           # Shared defaults, preference normalization, and weighted local classifier
├── youtube-bridge.js   # MAIN-world bridge for YouTube playerResponse & setPlaybackRate()
├── content.js          # Event-driven YouTube content script (ad-aware, zero full-DOM observers)
├── background.js       # Service worker: tiered classifier (Jev + Built-in AI), LRU cache, badges
├── popup.html          # Neo-brutalist popup markup (CSP-compliant, zero inline handlers)
├── popup.css           # tylerbarron.com monochrome neo-brutalist stylesheet
├── popup.js            # Popup controller (now playing, channel pinning, categories, AI settings)
├── preferences.json    # Default categories and settings
└── icons/              # Extension icons
```

## License

MIT

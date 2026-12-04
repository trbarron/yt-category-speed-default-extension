# Privacy Policy for YouTube Speed Sense

**Last Updated: December 4, 2026**

## Overview

YouTube Speed Sense ("the extension") automatically adjusts YouTube playback speed based on video content using local rules, optional on-device Chrome Built-in AI, and optional TypeSafe Jev classification.

## Data Handled Locally

- **Preferences & Channel Rules:** Your categories, speeds, guardrails, and pinned channel rules are stored via `chrome.storage.sync` so they sync across your signed-in Chrome profiles.
- **Classification Cache:** Recent video classification outcomes (up to 500 video IDs) are stored locally in `chrome.storage.local` to avoid repeated classification work. You can clear this cache at any time from the popup.
- **Optional TypeSafe API Key:** If you provide a TypeSafe Jev API key, it is stored exclusively in `chrome.storage.local` on your device. It is never synced to your Google account, never exported in settings JSON, and never exposed to web pages.
- **Video Metadata:** Video title, channel name/ID, official YouTube category, tags, duration, and a short description snippet are read from the active YouTube tab solely to choose playback speed.

## Data We Do NOT Collect

- We do not operate any backend servers.
- We do not collect personal information, browsing history, viewing analytics, or telemetry.
- We do not sell, rent, or transfer user data.

## External Services (Strictly Opt-In)

By default, **YouTube Speed Sense makes zero external network requests.** Local rules, channel overrides, and Chrome's Built-in AI (Gemini Nano) all execute entirely on your device.

- **TypeSafe AI (Jev) — Optional:** Only if you enter a TypeSafe API key and grant the optional `https://api.typesafe.ai/*` host permission, the background service worker sends the video's public metadata (title, channel, YouTube category, tags, duration, and a short description snippet) and your category definitions to `https://api.typesafe.ai/v1/systemone` when local rules do not match. No personal identifiers are included. Requests are subject to [TypeSafe AI's Privacy Policy](https://typesafe.ai).

## Permissions Explained

- **`storage`**: Saves preferences, channel rules, local classification cache, and optional local API key.
- **`activeTab`**: Reads the active YouTube tab when you open the popup to display the current video and apply quick speed overrides.
- **`contextMenus`**: Adds a right-click shortcut on YouTube pages to open the popup.
- **`*://*.youtube.com/*`**: Reads YouTube's player metadata and adjusts playback speed on YouTube pages.
- **Optional `https://api.typesafe.ai/*`**: Requested only when you configure or test a TypeSafe Jev API key.

## Your Controls

- Disable or remove your Jev API key at any time in **AI & Settings**.
- Clear cached classifications or reset all settings at any time in **AI & Settings**.
- Uninstalling the extension removes all locally stored data.

## Contact

For questions or privacy requests, please open an issue on the project's GitHub repository or reach out via [tylerbarron.com](https://tylerbarron.com).

// Content script for YouTube Speed Sense (ISOLATED world).
// Zero persistent full-DOM MutationObservers: driven by YouTube's native SPA events,
// MAIN-world player bridge, and chrome.storage.onChanged.

(function () {
  'use strict';

  const { clampSpeed, normalizePreferences } = globalThis.SpeedSense;

  const BRIDGE_REQ = 'ytss:bridge:request';
  const BRIDGE_RES = 'ytss:bridge:response';

  class YouTubeSpeedController {
    constructor() {
      this.preferences = normalizePreferences(null);
      this.navToken = 0;
      this.currentVideoId = null;
      this.lastDecision = null;
      this.lastAutoSpeed = null;
      this.applyingSpeed = false;
      this.userOverriddenForVideoId = null;
      this.adObserver = null;
      this.pendingSpeedAfterAd = null;
      this.bridgeSeq = 0;
      this.bridgePending = new Map();

      this.init();
    }

    async init() {
      this.setupBridgeListener();
      await this.loadPreferences();
      this.setupStorageListener();
      this.setupMessageListener();
      this.setupSpeedChangeListener();
      this.setupNavigationListeners();
      this.evaluateCurrentPage();
    }

    setupBridgeListener() {
      window.addEventListener(BRIDGE_RES, (event) => {
        let payload;
        try {
          payload = typeof event.detail === 'string' ? JSON.parse(event.detail) : event.detail;
        } catch (_) {
          return;
        }
        if (!payload || !this.bridgePending.has(payload.id)) return;
        const resolve = this.bridgePending.get(payload.id);
        this.bridgePending.delete(payload.id);
        resolve(payload.result);
      });
    }

    callBridge(type, params = {}) {
      return new Promise((resolve) => {
        const id = ++this.bridgeSeq;
        let settled = false;
        const finish = (value) => {
          if (settled) return;
          settled = true;
          this.bridgePending.delete(id);
          resolve(value);
        };
        this.bridgePending.set(id, finish);
        window.dispatchEvent(
          new CustomEvent(BRIDGE_REQ, {
            detail: JSON.stringify({ id, type, ...params })
          })
        );
        // Bridge replies synchronously; timeout is only a safety net if bridge isn't present.
        setTimeout(() => finish(null), 150);
      });
    }

    async loadPreferences() {
      try {
        const { preferences } = await chrome.storage.sync.get(['preferences']);
        this.preferences = normalizePreferences(preferences);
      } catch (err) {
        console.error('YouTube Speed Sense: Failed to load preferences:', err);
        this.preferences = normalizePreferences(null);
      }
    }

    setupStorageListener() {
      chrome.storage.onChanged.addListener((changes, areaName) => {
        if (areaName === 'sync' && changes.preferences) {
          this.preferences = normalizePreferences(changes.preferences.newValue);
          this.userOverriddenForVideoId = null;
          this.currentVideoId = null;
          this.evaluateCurrentPage({ force: true });
        }
      });
    }

    setupMessageListener() {
      chrome.runtime.onMessage.addListener((request, _sender, sendResponse) => {
        switch (request.action) {
          case 'getCurrentStatus': {
            const { videoId, isShort } = this.parseUrl();
            const video = document.querySelector('video.html5-main-video') || document.querySelector('video');
            const actualSpeed = video ? video.playbackRate : null;

            if (!videoId) {
              sendResponse({ onVideo: false, enabled: this.preferences.enabled });
              return false;
            }

            if (this.lastDecision && this.lastDecision.videoId === videoId) {
              sendResponse({
                onVideo: true,
                enabled: this.preferences.enabled,
                videoId,
                isShort,
                actualSpeed,
                userOverridden: this.userOverriddenForVideoId === videoId,
                metadata: this.lastDecision.metadata,
                decision: this.lastDecision.decision
              });
              return false;
            }

            // If popup opened before first decision finished, fetch metadata directly
            this.fetchVideoMetadata(videoId, isShort, 3)
              .then((metadata) => {
                sendResponse({
                  onVideo: true,
                  enabled: this.preferences.enabled,
                  videoId,
                  isShort,
                  actualSpeed,
                  userOverridden: this.userOverriddenForVideoId === videoId,
                  metadata,
                  decision: this.lastDecision?.videoId === videoId ? this.lastDecision.decision : null
                });
              })
              .catch(() => {
                sendResponse({ onVideo: true, enabled: this.preferences.enabled, videoId, actualSpeed });
              });
            return true;
          }

          case 'applyManualSpeed': {
            const speed = clampSpeed(request.speed, 1.0);
            const { videoId, isShort } = this.parseUrl();
            this.userOverriddenForVideoId = videoId || null;
            this.applyPlaybackSpeed(speed, isShort, { ignoreManualOverride: true })
              .then((res) => {
                this.reportBadge(speed);
                sendResponse({ success: Boolean(res?.ok), actualSpeed: res?.actualSpeed ?? speed });
              })
              .catch((err) => {
                sendResponse({ success: false, error: err?.message || 'Failed to apply speed' });
              });
            return true;
          }

          case 'reclassifyCurrentVideo': {
            this.userOverriddenForVideoId = null;
            this.currentVideoId = null;
            this.evaluateCurrentPage({ force: true, bypassCache: Boolean(request.bypassCache) })
              .then(() => {
                const video = document.querySelector('video.html5-main-video') || document.querySelector('video');
                sendResponse({
                  success: true,
                  actualSpeed: video ? video.playbackRate : null,
                  metadata: this.lastDecision?.metadata || null,
                  decision: this.lastDecision?.decision || null
                });
              })
              .catch((err) => {
                sendResponse({ success: false, error: err?.message || 'Failed to reclassify' });
              });
            return true;
          }

          default:
            return false;
        }
      });
    }

    setupSpeedChangeListener() {
      // Detect manual user speed changes via YouTube UI or hotkeys and respect them
      // for the remainder of the current video.
      document.addEventListener(
        'ratechange',
        (event) => {
          if (event.target?.tagName !== 'VIDEO') return;
          if (this.applyingSpeed) return;

          const { videoId } = this.parseUrl();
          if (!videoId || videoId !== this.currentVideoId) return;

          const player = document.getElementById('movie_player');
          if (player?.classList?.contains('ad-showing') || player?.classList?.contains('ad-interrupting')) {
            return;
          }

          const newRate = event.target.playbackRate;
          if (this.lastAutoSpeed !== null && Math.abs(newRate - this.lastAutoSpeed) > 0.04) {
            this.userOverriddenForVideoId = videoId;
            this.reportBadge(newRate);
          }
        },
        true
      );
    }

    setupNavigationListeners() {
      // YouTube fires these reliably on every SPA transition — no full-DOM MutationObserver needed.
      window.addEventListener('yt-navigate-finish', () => this.evaluateCurrentPage());
      window.addEventListener('yt-page-data-updated', () => this.evaluateCurrentPage());
      window.addEventListener('popstate', () => this.evaluateCurrentPage());
    }

    parseUrl() {
      const pathname = window.location.pathname;
      if (pathname === '/watch') {
        const videoId = new URLSearchParams(window.location.search).get('v');
        return { videoId: videoId || null, isShort: false };
      }
      const shortsMatch = pathname.match(/^\/shorts\/([a-zA-Z0-9_-]+)/);
      if (shortsMatch) {
        return { videoId: shortsMatch[1], isShort: true };
      }
      return { videoId: null, isShort: false };
    }

    disconnectAdObserver() {
      if (this.adObserver) {
        this.adObserver.disconnect();
        this.adObserver = null;
      }
      this.pendingSpeedAfterAd = null;
    }

    reportBadge(speed) {
      try {
        chrome.runtime
          .sendMessage({
            action: 'updateBadge',
            enabled: this.preferences.enabled,
            speed: typeof speed === 'number' ? speed : null
          })
          .catch(() => {});
      } catch (_) {}
    }

    async evaluateCurrentPage({ force = false, bypassCache = false } = {}) {
      const { videoId, isShort } = this.parseUrl();

      if (!videoId) {
        this.disconnectAdObserver();
        this.currentVideoId = null;
        this.lastDecision = null;
        this.reportBadge(null);
        return;
      }

      if (!this.preferences.enabled) {
        this.disconnectAdObserver();
        this.reportBadge(null);
        return;
      }

      if (!force && videoId === this.currentVideoId) {
        return;
      }

      const token = ++this.navToken;
      this.currentVideoId = videoId;
      this.userOverriddenForVideoId = null;
      this.lastAutoSpeed = null;
      this.disconnectAdObserver();

      // Wait briefly for the player response matching THIS exact videoId (never stale data)
      const metadata = await this.fetchVideoMetadata(videoId, isShort, 20, token);
      if (token !== this.navToken || !metadata) {
        return;
      }

      // Ask background worker to run the tiered pipeline (cache -> channel -> local -> Jev -> Built-in AI)
      let response;
      try {
        response = await chrome.runtime.sendMessage({
          action: 'classifyVideo',
          metadata,
          bypassCache
        });
      } catch (err) {
        console.error('YouTube Speed Sense: Classification failed:', err);
        return;
      }

      if (token !== this.navToken || !response?.decision) {
        return;
      }

      const { decision } = response;
      this.lastDecision = { videoId, metadata, decision, timestamp: Date.now() };

      if (typeof decision.speed !== 'number') {
        // e.g. Shorts skipped — leave YouTube's playback speed untouched
        const video = document.querySelector('video.html5-main-video') || document.querySelector('video');
        this.reportBadge(video ? video.playbackRate : null);
        return;
      }

      await this.applyPlaybackSpeed(decision.speed, isShort, { token });
    }

    async fetchVideoMetadata(videoId, isShort, maxAttempts = 20, token = this.navToken) {
      for (let attempt = 0; attempt < maxAttempts; attempt++) {
        if (token !== this.navToken) return null;

        const bridgeData = await this.callBridge('getVideoData', { videoId, isShort });
        if (bridgeData?.matched && bridgeData.metadata?.title) {
          return bridgeData.metadata;
        }

        // Wait 120ms (fast, responsive) before retrying
        await new Promise((resolve) => setTimeout(resolve, 120));
      }

      // Final fallback to scoped DOM extraction ONLY if the watch element confirms videoId
      if (token !== this.navToken) return null;
      return this.extractFallbackDomMetadata(videoId, isShort);
    }

    extractFallbackDomMetadata(videoId, isShort) {
      const watchFlexy = document.querySelector(`ytd-watch-flexy[video-id="${videoId}"]`);
      const scope = watchFlexy || document;

      const titleEl = scope.querySelector(
        'h1.ytd-watch-metadata yt-formatted-string, #title h1 yt-formatted-string, .ytd-watch-metadata h1'
      );
      const channelEl = scope.querySelector(
        'ytd-video-owner-renderer #channel-name a, #owner #channel-name a'
      );
      const descEl = scope.querySelector(
        'ytd-expandable-video-description-body-renderer #description-text, #description-inline-expander .yt-core-attributed-string'
      );

      const title = titleEl?.textContent?.trim() || '';
      if (!title) return null;

      return {
        videoId,
        title,
        channel: channelEl?.textContent?.trim() || '',
        channelId: '',
        description: descEl?.textContent?.trim() || '',
        tags: [],
        youtubeCategory: '',
        durationSeconds: 0,
        isLive: Boolean(document.querySelector('.ytp-live-badge[disabled="false"], .ytp-live')),
        isShort: Boolean(isShort),
        url: window.location.href
      };
    }

    async applyPlaybackSpeed(speed, isShort, { token = this.navToken, ignoreManualOverride = false } = {}) {
      if (!ignoreManualOverride && this.userOverriddenForVideoId === this.currentVideoId) {
        return { ok: false, skipped: 'user-override' };
      }

      const targetSpeed = clampSpeed(speed, 1.0);

      // Wait briefly for the <video> element if page is still mounting
      let video = document.querySelector('video.html5-main-video') || document.querySelector('video');
      if (!video) {
        for (let i = 0; i < 15 && !video; i++) {
          if (token !== this.navToken) return { ok: false };
          await new Promise((r) => setTimeout(r, 120));
          video = document.querySelector('video.html5-main-video') || document.querySelector('video');
        }
      }
      if (!video || token !== this.navToken) return { ok: false };

      this.applyingSpeed = true;
      let res;
      try {
        res = await this.callBridge('setSpeed', { speed: targetSpeed, isShort });
      } finally {
        // Keep applyingSpeed true briefly so the synchronous/microtask ratechange event isn't mistaken for a user edit
        setTimeout(() => {
          this.applyingSpeed = false;
        }, 250);
      }

      if (res?.deferredForAd) {
        this.deferSpeedUntilAdEnds(targetSpeed, isShort, token);
        return { ok: false, deferredForAd: true };
      }

      if (!res?.ok) {
        // Fallback if bridge wasn't reachable
        try {
          this.applyingSpeed = true;
          video.playbackRate = targetSpeed;
          res = { ok: true, actualSpeed: video.playbackRate };
          setTimeout(() => {
            this.applyingSpeed = false;
          }, 250);
        } catch (_) {
          this.applyingSpeed = false;
          return { ok: false };
        }
      }

      this.lastAutoSpeed = targetSpeed;
      this.reportBadge(targetSpeed);

      // YouTube occasionally resets playbackRate right as playback starts; verify once on loadedmetadata/playing.
      const expectedVideoId = this.currentVideoId;
      const recheck = () => {
        if (token !== this.navToken || this.currentVideoId !== expectedVideoId) return;
        if (!ignoreManualOverride && this.userOverriddenForVideoId === expectedVideoId) return;
        const player = document.getElementById('movie_player');
        if (player?.classList?.contains('ad-showing') || player?.classList?.contains('ad-interrupting')) {
          this.deferSpeedUntilAdEnds(targetSpeed, isShort, token);
          return;
        }
        if (Math.abs(video.playbackRate - targetSpeed) > 0.04) {
          this.applyingSpeed = true;
          this.callBridge('setSpeed', { speed: targetSpeed, isShort }).finally(() => {
            setTimeout(() => {
              this.applyingSpeed = false;
            }, 250);
          });
        }
      };
      video.addEventListener('loadedmetadata', recheck, { once: true });

      return res;
    }

    deferSpeedUntilAdEnds(targetSpeed, isShort, token) {
      this.disconnectAdObserver();
      const player = document.getElementById('movie_player');
      if (!player) return;

      this.pendingSpeedAfterAd = targetSpeed;
      // Targeted attribute-only observer on #movie_player — disconnects the moment the ad finishes.
      this.adObserver = new MutationObserver(() => {
        if (token !== this.navToken) {
          this.disconnectAdObserver();
          return;
        }
        const stillAd =
          player.classList.contains('ad-showing') || player.classList.contains('ad-interrupting');
        if (!stillAd) {
          const speedToApply = this.pendingSpeedAfterAd;
          this.disconnectAdObserver();
          if (typeof speedToApply === 'number') {
            this.applyPlaybackSpeed(speedToApply, isShort, { token });
          }
        }
      });

      this.adObserver.observe(player, {
        attributes: true,
        attributeFilter: ['class']
      });
    }
  }

  window.__youtubeSpeedController = new YouTubeSpeedController();
})();

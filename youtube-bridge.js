// MAIN-world bridge for YouTube Speed Sense.
// Runs in YouTube's page context so it can read live playerResponse metadata
// (including official YouTube category, tags, duration, live flag) and invoke
// movie_player.setPlaybackRate() cleanly without clicking YouTube's UI menus.

(function () {
  'use strict';

  if (window.__YTSS_BRIDGE_INSTALLED__) return;
  window.__YTSS_BRIDGE_INSTALLED__ = true;

  const REQ_EVENT = 'ytss:bridge:request';
  const RES_EVENT = 'ytss:bridge:response';

  function getActivePlayer(isShort) {
    if (isShort) {
      return document.getElementById('shorts-player') || document.getElementById('movie_player');
    }
    return document.getElementById('movie_player');
  }

  function getActiveVideo(player) {
    return (
      player?.querySelector('video.html5-main-video') ||
      player?.querySelector('video') ||
      document.querySelector('video.html5-main-video') ||
      document.querySelector('video')
    );
  }

  function isAdShowing(player) {
    if (!player || !player.classList) return false;
    return player.classList.contains('ad-showing') || player.classList.contains('ad-interrupting');
  }

  function readPlayerResponse(expectedVideoId, isShort) {
    const player = getActivePlayer(isShort);
    const candidates = [];

    try {
      if (player && typeof player.getPlayerResponse === 'function') {
        const pr = player.getPlayerResponse();
        if (pr) candidates.push(pr);
      }
    } catch (_) {}

    try {
      const watchFlexy = document.querySelector('ytd-watch-flexy');
      if (watchFlexy?.playerData) {
        candidates.push(watchFlexy.playerData);
      }
    } catch (_) {}

    try {
      if (window.ytInitialPlayerResponse) {
        candidates.push(window.ytInitialPlayerResponse);
      }
    } catch (_) {}

    // Prefer the candidate whose videoDetails.videoId matches the URL's videoId
    if (expectedVideoId) {
      for (const candidate of candidates) {
        if (candidate?.videoDetails?.videoId === expectedVideoId) {
          return candidate;
        }
      }
      return null;
    }

    return candidates.find((c) => c?.videoDetails?.videoId) || null;
  }

  function extractVideoData(expectedVideoId, isShort) {
    const player = getActivePlayer(isShort);
    const video = getActiveVideo(player);
    const pr = readPlayerResponse(expectedVideoId, isShort);
    const adShowing = isAdShowing(player);
    const currentPlaybackRate =
      typeof player?.getPlaybackRate === 'function'
        ? player.getPlaybackRate()
        : video
          ? video.playbackRate
          : null;

    if (!pr || !pr.videoDetails) {
      return {
        matched: false,
        isAdShowing: adShowing,
        playbackRate: currentPlaybackRate,
        hasVideo: Boolean(video)
      };
    }

    const details = pr.videoDetails;
    const micro = pr.microformat?.playerMicroformatRenderer || {};

    return {
      matched: true,
      isAdShowing: adShowing,
      playbackRate: currentPlaybackRate,
      hasVideo: Boolean(video),
      metadata: {
        videoId: details.videoId || expectedVideoId || '',
        title: details.title || '',
        channel: details.author || micro.ownerChannelName || '',
        channelId: details.channelId || micro.externalChannelId || '',
        description: details.shortDescription || micro.description?.simpleText || '',
        tags: Array.isArray(details.keywords) ? details.keywords : [],
        youtubeCategory: micro.category || '',
        durationSeconds: Number(details.lengthSeconds) || 0,
        isLive: Boolean(details.isLiveContent || details.isLive || micro.liveBroadcastDetails?.isLiveNow),
        isShort: Boolean(isShort),
        url: window.location.href
      }
    };
  }

  function setSpeed(speed, isShort) {
    const target = Number(speed);
    if (!Number.isFinite(target) || target < 0.25 || target > 4.0) {
      return { ok: false, error: 'Invalid speed' };
    }

    const player = getActivePlayer(isShort);
    const video = getActiveVideo(player);

    if (!video) {
      return { ok: false, error: 'No video element' };
    }

    if (isAdShowing(player)) {
      return { ok: false, deferredForAd: true };
    }

    // Use YouTube's native player API when possible so YouTube's gear menu stays synced
    let usedNativeApi = false;
    if (target <= 2.0 && player && typeof player.setPlaybackRate === 'function') {
      try {
        player.setPlaybackRate(target);
        usedNativeApi = true;
      } catch (_) {}
    }

    // Always verify actual video.playbackRate (covers >2.0x or non-standard step increments)
    if (Math.abs(video.playbackRate - target) > 0.02) {
      try {
        video.playbackRate = target;
      } catch (err) {
        return { ok: false, error: err?.message || 'Failed to set playbackRate' };
      }
    }

    return {
      ok: true,
      actualSpeed: video.playbackRate,
      usedNativeApi
    };
  }

  function getPlayerState(isShort) {
    const player = getActivePlayer(isShort);
    const video = getActiveVideo(player);
    let playerVideoId = '';
    try {
      playerVideoId = player?.getVideoData?.()?.video_id || '';
    } catch (_) {}
    return {
      isAdShowing: isAdShowing(player),
      playbackRate: video ? video.playbackRate : null,
      videoId: playerVideoId,
      hasVideo: Boolean(video)
    };
  }

  window.addEventListener(REQ_EVENT, (event) => {
    let payload;
    try {
      payload = typeof event.detail === 'string' ? JSON.parse(event.detail) : event.detail;
    } catch (_) {
      return;
    }
    if (!payload || !payload.id || !payload.type) return;

    let result;
    try {
      switch (payload.type) {
        case 'getVideoData':
          result = extractVideoData(payload.videoId, payload.isShort);
          break;
        case 'setSpeed':
          result = setSpeed(payload.speed, payload.isShort);
          break;
        case 'getPlayerState':
          result = getPlayerState(payload.isShort);
          break;
        default:
          result = { ok: false, error: 'Unknown bridge request' };
      }
    } catch (err) {
      result = { ok: false, error: err?.message || 'Bridge error' };
    }

    window.dispatchEvent(
      new CustomEvent(RES_EVENT, {
        detail: JSON.stringify({ id: payload.id, result })
      })
    );
  });
})();

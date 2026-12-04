// Background Service Worker for YouTube Speed Sense v2.0
// Handles tiered classification (local -> cache -> Jev API -> Chrome Built-in AI),
// LRU decision caching, API key isolation, and toolbar speed badges.

importScripts('shared.js');

const {
  clampSpeed,
  cloneDefaults,
  formatSpeed,
  normalizePreferences,
  computeConfigHash,
  classifyLocally,
  buildAIStateText
} = globalThis.SpeedSense;

const JEV_ENDPOINT = 'https://api.typesafe.ai/v1/systemone';
const JEV_ORIGIN = 'https://api.typesafe.ai/*';
const CACHE_STORAGE_KEY = 'classificationCache';
const MAX_CACHE_ENTRIES = 500;

// --- Lifecycle & Migration ---

chrome.runtime.onInstalled.addListener(async (details) => {
  try {
    if (details.reason === 'install') {
      const defaults = await loadBundledDefaults();
      await chrome.storage.sync.set({ preferences: defaults });
    } else if (details.reason === 'update') {
      const { preferences } = await chrome.storage.sync.get(['preferences']);
      if (preferences) {
        // Strip any legacy secrets that might have been synced in v1.0
        const cleaned = { ...preferences };
        delete cleaned.openaiApiKey;
        const normalized = normalizePreferences(cleaned);
        await chrome.storage.sync.set({ preferences: normalized });
      }
      // Remove legacy OpenAI key if present
      await chrome.storage.local.remove('openaiApiKey').catch(() => {});
    }
  } catch (err) {
    console.error('YouTube Speed Sense: Install/update init failed:', err);
  }

  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({
      id: 'youtube-speed-sense-open',
      title: 'Configure YouTube Speed Sense',
      contexts: ['page'],
      documentUrlPatterns: ['*://*.youtube.com/*']
    });
  });
});

chrome.contextMenus.onClicked.addListener((info) => {
  if (info.menuItemId === 'youtube-speed-sense-open') {
    Promise.resolve(chrome.action.openPopup()).catch(() => {});
  }
});

// Clear badge when a tab navigates away from YouTube
chrome.tabs.onUpdated.addListener((tabId, changeInfo) => {
  if (changeInfo.url && !changeInfo.url.includes('youtube.com/watch') && !changeInfo.url.includes('youtube.com/shorts')) {
    setTabBadge(tabId, null, true);
  }
});

async function loadBundledDefaults() {
  try {
    const res = await fetch(chrome.runtime.getURL('preferences.json'));
    const data = await res.json();
    return normalizePreferences(data);
  } catch (_) {
    return cloneDefaults();
  }
}

async function getPreferences() {
  const { preferences } = await chrome.storage.sync.get(['preferences']);
  return normalizePreferences(preferences);
}

// --- Toolbar Badge ---

function setTabBadge(tabId, speed, enabled) {
  if (typeof tabId !== 'number') return;

  if (!enabled) {
    chrome.action.setBadgeText({ tabId, text: 'OFF' }).catch(() => {});
    chrome.action.setBadgeBackgroundColor({ tabId, color: '#404040' }).catch(() => {});
    chrome.action.setBadgeTextColor?.({ tabId, color: '#FFFFFF' }).catch?.(() => {});
    return;
  }

  if (typeof speed !== 'number' || !Number.isFinite(speed)) {
    chrome.action.setBadgeText({ tabId, text: '' }).catch(() => {});
    return;
  }

  // Keep badge text compact (<= 4 chars): "1x", "1.5x", "1.75", "2x"
  const formatted = formatSpeed(speed);
  const badgeText = formatted.length <= 4 ? formatted : String(Number(speed.toFixed(2)));
  chrome.action.setBadgeText({ tabId, text: badgeText }).catch(() => {});
  chrome.action.setBadgeBackgroundColor({ tabId, color: '#000000' }).catch(() => {});
  chrome.action.setBadgeTextColor?.({ tabId, color: '#FFFFFF' }).catch?.(() => {});
}

// --- Persistent LRU Cache ---

async function readCache() {
  const result = await chrome.storage.local.get([CACHE_STORAGE_KEY]);
  const cache = result[CACHE_STORAGE_KEY];
  return cache && typeof cache === 'object' ? cache : {};
}

async function getCachedDecision(cacheKey) {
  const cache = await readCache();
  const entry = cache[cacheKey];
  if (!entry) return null;
  entry.lastUsed = Date.now();
  return entry.decision || null;
}

async function setCachedDecision(cacheKey, decision) {
  const cache = await readCache();
  cache[cacheKey] = { decision, lastUsed: Date.now() };

  const keys = Object.keys(cache);
  if (keys.length > MAX_CACHE_ENTRIES) {
    keys
      .sort((a, b) => (cache[a].lastUsed || 0) - (cache[b].lastUsed || 0))
      .slice(0, keys.length - MAX_CACHE_ENTRIES)
      .forEach((k) => delete cache[k]);
  }

  await chrome.storage.local.set({ [CACHE_STORAGE_KEY]: cache });
}

// --- Tier 2A: Jev API (TypeSafe System One) ---

async function classifyWithJev(metadata, preferences) {
  const { jevApiKey } = await chrome.storage.local.get(['jevApiKey']);
  if (!jevApiKey) return null;

  const hasPermission = await chrome.permissions.contains({ origins: [JEV_ORIGIN] });
  if (!hasPermission) return null;

  const criteria = {};
  for (const cat of preferences.categories) {
    const parts = [];
    if (cat.description) parts.push(cat.description);
    if (cat.keywords?.length) parts.push(`Keywords: ${cat.keywords.join(', ')}`);
    if (cat.youtubeCategories?.length) parts.push(`YouTube categories: ${cat.youtubeCategories.join(', ')}`);
    criteria[cat.name] = parts.join(' ').trim() || `Videos belonging to the ${cat.name} category.`;
  }
  criteria['none'] = 'None of the defined categories clearly match this video.';

  const stateText = buildAIStateText(metadata);

  const response = await fetch(JEV_ENDPOINT, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${jevApiKey}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      model: 'jev-latest',
      state: stateText,
      questions: {
        category: {
          type: 'choice',
          instructions:
            'Select the single user category that best describes this YouTube video, or "none" if none clearly apply.',
          criteria
        }
      }
    })
  });

  if (!response.ok) {
    const errBody = await response.json().catch(() => ({}));
    throw new Error(`Jev API ${response.status}: ${errBody.error?.message || errBody.message || response.statusText}`);
  }

  const data = await response.json();
  const answer = data?.answers?.category;
  if (!answer || !answer.choice) return null;

  const choice = String(answer.choice);
  const prob =
    typeof answer.probabilities?.[choice] === 'number'
      ? answer.probabilities[choice]
      : typeof answer.confidence === 'number'
        ? answer.confidence
        : 0;

  if (choice === 'none' || prob < preferences.aiConfidenceThreshold) {
    return {
      matched: false,
      choice,
      confidence: Math.round(prob * 100) / 100
    };
  }

  const matchedCategory = preferences.categories.find(
    (c) => c.name.toLowerCase() === choice.toLowerCase()
  );
  if (!matchedCategory) return null;

  return {
    matched: true,
    decision: {
      speed: clampSpeed(matchedCategory.speed, preferences.defaultSpeed),
      categoryName: matchedCategory.name,
      source: 'jev',
      confidence: Math.round(prob * 100) / 100,
      reason: `Jev (${Math.round(prob * 100)}% confidence)`
    }
  };
}

// --- Tier 2B: Chrome Built-in AI (LanguageModel / Gemini Nano) ---

async function getBuiltInAIStatus() {
  if (!('LanguageModel' in self) || typeof self.LanguageModel?.availability !== 'function') {
    return 'unsupported';
  }
  try {
    const status = await self.LanguageModel.availability();
    return String(status || 'unavailable');
  } catch (_) {
    return 'unsupported';
  }
}

async function classifyWithBuiltInAI(metadata, preferences) {
  if (!preferences.useBuiltInAI) return null;

  const status = await getBuiltInAIStatus();
  // Only run silently in the background when the on-device model is already downloaded & ready.
  if (status !== 'available' && status !== 'readily') {
    return null;
  }

  const categoryNames = preferences.categories.map((c) => c.name);
  const allowedEnum = [...categoryNames, 'none'];
  const categoryListText = preferences.categories
    .map((c) => {
      const desc = c.description ? ` — ${c.description}` : '';
      const kw = c.keywords?.length ? ` (keywords: ${c.keywords.slice(0, 8).join(', ')})` : '';
      return `- "${c.name}"${desc}${kw}`;
    })
    .join('\n');

  const prompt = [
    'Classify this YouTube video into exactly one of the categories below, or "none" if none clearly fit.',
    '',
    'Categories:',
    categoryListText,
    '- "none" — None of the above categories clearly apply.',
    '',
    'Video:',
    buildAIStateText(metadata),
    '',
    'Respond with JSON only: {"category": "<exact category name or none>", "confidence": <0.0 to 1.0>}'
  ].join('\n');

  const schema = {
    type: 'object',
    properties: {
      category: { type: 'string', enum: allowedEnum },
      confidence: { type: 'number', minimum: 0, maximum: 1 }
    },
    required: ['category', 'confidence']
  };

  let session = null;
  try {
    session = await self.LanguageModel.create({
      temperature: 0,
      topK: 1,
      initialPrompts: [
        {
          role: 'system',
          content:
            'You are a strict YouTube video classifier. Return only valid JSON with keys "category" and "confidence".'
        }
      ]
    });

    let rawText;
    try {
      rawText = await session.prompt(prompt, { responseConstraint: schema });
    } catch (_) {
      // Fallback for Chrome builds where responseConstraint isn't supported yet
      rawText = await session.prompt(prompt);
    }

    const match = String(rawText || '').match(/\{[\s\S]*\}/);
    const parsed = JSON.parse(match ? match[0] : rawText);
    const choice = String(parsed?.category || 'none').trim();
    const confidence = Number(parsed?.confidence);
    const score = Number.isFinite(confidence) ? Math.min(1, Math.max(0, confidence)) : 0.75;

    if (choice.toLowerCase() === 'none' || score < preferences.aiConfidenceThreshold) {
      return { matched: false, choice, confidence: Math.round(score * 100) / 100 };
    }

    const matchedCategory = preferences.categories.find(
      (c) => c.name.toLowerCase() === choice.toLowerCase()
    );
    if (!matchedCategory) return null;

    return {
      matched: true,
      decision: {
        speed: clampSpeed(matchedCategory.speed, preferences.defaultSpeed),
        categoryName: matchedCategory.name,
        source: 'builtin-ai',
        confidence: Math.round(score * 100) / 100,
        reason: `Chrome Built-in AI (${Math.round(score * 100)}% confidence)`
      }
    };
  } catch (err) {
    console.warn('YouTube Speed Sense: Built-in AI classification failed:', err?.message || err);
    return null;
  } finally {
    try {
      session?.destroy?.();
    } catch (_) {}
  }
}

// --- Full Tiered Pipeline ---

async function classifyVideo(metadata, { bypassCache = false } = {}) {
  const preferences = await getPreferences();

  // Tier 0 & Tier 1: Guardrails, Channel Rules, Weighted Local Matching (always instant & fresh)
  const localResult = classifyLocally(metadata, preferences);
  if (localResult.matched && localResult.decision) {
    return localResult.decision;
  }

  // Persistent Cache for AI classifications (invalidated automatically when categories change)
  const configHash = computeConfigHash(preferences);
  const cacheKey = metadata?.videoId ? `${configHash}:${metadata.videoId}` : null;

  if (cacheKey && !bypassCache) {
    const cached = await getCachedDecision(cacheKey);
    if (cached) {
      return { ...cached, cached: true };
    }
  }

  // Tier 2A: Jev API (optional, highest accuracy)
  try {
    const jevResult = await classifyWithJev(metadata, preferences);
    if (jevResult?.matched && jevResult.decision) {
      if (cacheKey) await setCachedDecision(cacheKey, jevResult.decision);
      return jevResult.decision;
    }
    if (jevResult && !jevResult.matched) {
      const defaultDecision = {
        speed: preferences.defaultSpeed,
        categoryName: 'Default',
        source: 'default',
        confidence: jevResult.confidence,
        reason: `Jev found no strong match (${Math.round((jevResult.confidence || 0) * 100)}%)`
      };
      if (cacheKey) await setCachedDecision(cacheKey, defaultDecision);
      return defaultDecision;
    }
  } catch (err) {
    console.warn('YouTube Speed Sense: Jev classification failed, trying local AI:', err?.message || err);
  }

  // Tier 2B: Chrome Built-in AI (100% local, zero API key)
  const nanoResult = await classifyWithBuiltInAI(metadata, preferences);
  if (nanoResult?.matched && nanoResult.decision) {
    if (cacheKey) await setCachedDecision(cacheKey, nanoResult.decision);
    return nanoResult.decision;
  }

  // Ambiguous local tie-break fallback if AI wasn't available
  if (localResult.ambiguousFallback) {
    return localResult.ambiguousFallback;
  }

  return {
    speed: preferences.defaultSpeed,
    categoryName: 'Default',
    source: 'default',
    confidence: null,
    reason: 'No category matched — using default speed'
  };
}

// --- Message Router ---

chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
  switch (request.action) {
    case 'classifyVideo':
      classifyVideo(request.metadata, { bypassCache: Boolean(request.bypassCache) })
        .then((decision) => sendResponse({ success: true, decision }))
        .catch((err) => sendResponse({ success: false, error: err?.message || 'Classification failed' }));
      return true;

    case 'updateBadge':
      setTabBadge(sender?.tab?.id ?? request.tabId, request.speed, request.enabled !== false);
      sendResponse({ ok: true });
      return false;

    case 'getBuiltInAIStatus':
      getBuiltInAIStatus().then((status) => sendResponse({ status }));
      return true;

    case 'testJevKey':
      (async () => {
        try {
          const apiKey = String(request.apiKey || '').trim();
          if (!apiKey) {
            sendResponse({ ok: false, error: 'Enter a TypeSafe API key first.' });
            return;
          }
          const hasPermission = await chrome.permissions.contains({ origins: [JEV_ORIGIN] });
          if (!hasPermission) {
            sendResponse({ ok: false, error: 'Grant api.typesafe.ai permission first.' });
            return;
          }
          const res = await fetch(JEV_ENDPOINT, {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${apiKey}`,
              'Content-Type': 'application/json'
            },
            body: JSON.stringify({
              model: 'jev-latest',
              state: 'Title: Official Music Video - Acoustic Cover',
              questions: {
                check: {
                  type: 'choice',
                  instructions: 'Classify this video.',
                  criteria: {
                    Music: 'Songs and music videos',
                    Other: 'Everything else'
                  }
                }
              }
            })
          });
          if (!res.ok) {
            const errData = await res.json().catch(() => ({}));
            sendResponse({
              ok: false,
              error: `HTTP ${res.status}: ${errData.error?.message || errData.message || res.statusText}`
            });
            return;
          }
          const data = await res.json();
          sendResponse({ ok: true, model: data.model || 'jev-latest' });
        } catch (err) {
          sendResponse({ ok: false, error: err?.message || 'Network error' });
        }
      })();
      return true;

    case 'getCacheStats':
      readCache().then((cache) => sendResponse({ count: Object.keys(cache).length }));
      return true;

    case 'clearCache':
      chrome.storage.local
        .remove(CACHE_STORAGE_KEY)
        .then(() => sendResponse({ ok: true }))
        .catch((err) => sendResponse({ ok: false, error: err?.message }));
      return true;

    case 'resetPreferences':
      loadBundledDefaults()
        .then((defaults) =>
          Promise.all([
            chrome.storage.sync.set({ preferences: defaults }),
            chrome.storage.local.remove(['jevApiKey', 'openaiApiKey', CACHE_STORAGE_KEY])
          ])
        )
        .then(() => sendResponse({ success: true }))
        .catch((err) => sendResponse({ success: false, error: err?.message }));
      return true;

    default:
      return false;
  }
});

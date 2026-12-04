// Shared defaults, normalization, and tiered local classifier for YouTube Speed Sense.
// Loaded in content scripts, popup, and background service worker (via importScripts).

(function (root) {
  'use strict';

  const MIN_SPEED = 0.25;
  const MAX_SPEED = 4.0;
  const STANDARD_YOUTUBE_SPEEDS = [0.25, 0.5, 0.75, 1.0, 1.25, 1.5, 1.75, 2.0];

  const YOUTUBE_CATEGORIES = [
    'Autos & Vehicles',
    'Comedy',
    'Education',
    'Entertainment',
    'Film & Animation',
    'Gaming',
    'Howto & Style',
    'Music',
    'News & Politics',
    'Nonprofits & Activism',
    'People & Blogs',
    'Pets & Animals',
    'Science & Technology',
    'Sports',
    'Travel & Events'
  ];

  const DEFAULT_PREFERENCES = {
    enabled: true,
    defaultSpeed: 1.0,
    skipLivestreams: true,
    skipShorts: true,
    useBuiltInAI: true,
    aiConfidenceThreshold: 0.65,
    channelRules: {},
    categories: [
      {
        id: 'video-essays',
        name: 'Video Essays',
        description: 'In-depth analysis, critiques, explainers, documentaries, and long-form commentary.',
        keywords: ['video essay', 'analysis', 'deep dive', 'explained', 'documentary', 'breakdown', 'retrospective'],
        youtubeCategories: [],
        speed: 2.0
      },
      {
        id: 'tutorials',
        name: 'Tutorials',
        description: 'Step-by-step instructions, coding walkthroughs, how-to guides, lectures, and courses.',
        keywords: ['tutorial', 'how to', 'guide', 'step by step', 'walkthrough', 'course', 'lecture', 'crash course'],
        youtubeCategories: ['Education', 'Howto & Style'],
        speed: 1.5
      },
      {
        id: 'music',
        name: 'Music',
        description: 'Songs, music videos, full albums, concerts, covers, DJ sets, and live musical performances.',
        keywords: ['official video', 'official audio', 'music video', 'lyric video', 'album', 'concert', 'live performance', 'cover', 'remix', 'soundtrack'],
        youtubeCategories: ['Music'],
        speed: 1.0
      },
      {
        id: 'podcasts',
        name: 'Podcasts',
        description: 'Long-form interviews, roundtable discussions, podcasts, and conversational talk shows.',
        keywords: ['podcast', 'interview', 'full episode', 'roundtable', 'q&a', 'conversation'],
        youtubeCategories: [],
        speed: 1.5
      },
      {
        id: 'magic-the-gathering',
        name: 'Magic The Gathering',
        description: 'Magic: The Gathering gameplay, Commander/EDH matches, deck techs, and set reviews.',
        keywords: ['mtg', 'edh', 'commander', 'magic the gathering', 'deck tech', 'cedh'],
        youtubeCategories: [],
        speed: 1.75
      }
    ]
  };

  function cloneDefaults() {
    return JSON.parse(JSON.stringify(DEFAULT_PREFERENCES));
  }

  function clampSpeed(value, fallback = 1.0) {
    const num = Number(value);
    if (!Number.isFinite(num)) return fallback;
    const clamped = Math.min(MAX_SPEED, Math.max(MIN_SPEED, num));
    return Math.round(clamped * 20) / 20; // 0.05 precision
  }

  function formatSpeed(speed) {
    const num = Number(speed);
    if (!Number.isFinite(num)) return '1x';
    const fixed = Number(num.toFixed(2));
    return `${fixed}x`;
  }

  function slugify(text, fallback = 'category') {
    const slug = String(text || '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '');
    return slug || fallback;
  }

  function normalizeChannelKey(channelId, channelName) {
    if (channelId && typeof channelId === 'string' && channelId.trim()) {
      return `id:${channelId.trim()}`;
    }
    const name = String(channelName || '').trim().toLowerCase();
    return name ? `name:${name}` : '';
  }

  function normalizePreferences(raw) {
    const defaults = cloneDefaults();
    if (!raw || typeof raw !== 'object') {
      return defaults;
    }

    const categories = Array.isArray(raw.categories)
      ? raw.categories
          .filter((cat) => cat && typeof cat === 'object')
          .map((cat, idx) => {
            const name = String(cat.name || '').trim() || `Category ${idx + 1}`;
            const keywords = Array.isArray(cat.keywords)
              ? cat.keywords.map((k) => String(k).trim()).filter(Boolean)
              : [];
            const youtubeCategories = Array.isArray(cat.youtubeCategories)
              ? cat.youtubeCategories.filter((yc) => YOUTUBE_CATEGORIES.includes(yc))
              : [];
            return {
              id: String(cat.id || slugify(name, `category-${idx + 1}`)),
              name,
              description: String(cat.description || '').trim(),
              keywords,
              youtubeCategories,
              speed: clampSpeed(cat.speed, 1.0)
            };
          })
      : defaults.categories;

    const channelRules = {};
    if (raw.channelRules && typeof raw.channelRules === 'object') {
      for (const [key, rule] of Object.entries(raw.channelRules)) {
        if (!key || !rule || typeof rule !== 'object') continue;
        channelRules[key] = {
          name: String(rule.name || key.replace(/^(id:|name:)/, '')).trim(),
          channelId: rule.channelId ? String(rule.channelId).trim() : '',
          speed: clampSpeed(rule.speed, 1.0)
        };
      }
    }

    const rawThreshold =
      typeof raw.aiConfidenceThreshold === 'number'
        ? raw.aiConfidenceThreshold
        : defaults.aiConfidenceThreshold;
    const aiConfidenceThreshold = Math.min(0.95, Math.max(0.3, Number(rawThreshold) || 0.65));

    return {
      enabled: raw.enabled !== false,
      defaultSpeed: clampSpeed(raw.defaultSpeed, defaults.defaultSpeed),
      skipLivestreams: raw.skipLivestreams !== false,
      skipShorts: raw.skipShorts !== false,
      useBuiltInAI: raw.useBuiltInAI !== false,
      aiConfidenceThreshold: Math.round(aiConfidenceThreshold * 100) / 100,
      channelRules,
      categories
    };
  }

  function escapeRegex(str) {
    return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  // Matches whole words/phrases cleanly even when keywords contain symbols like "c++", "q&a", or ".net".
  function matchesKeyword(haystackLower, keyword) {
    const clean = String(keyword || '').trim().toLowerCase();
    if (!clean || !haystackLower) return false;
    const escaped = escapeRegex(clean);
    const regex = new RegExp(`(?<![a-z0-9])${escaped}(?![a-z0-9])`, 'i');
    return regex.test(haystackLower);
  }

  function stripUrls(text) {
    return String(text || '').replace(/https?:\/\/\S+/gi, ' ');
  }

  function findChannelRule(metadata, preferences) {
    const rules = preferences?.channelRules;
    if (!rules || typeof rules !== 'object') return null;

    if (metadata?.channelId) {
      const byId = rules[`id:${metadata.channelId.trim()}`];
      if (byId) return { key: `id:${metadata.channelId.trim()}`, rule: byId };
    }

    const channelLower = String(metadata?.channel || '').trim().toLowerCase();
    if (channelLower) {
      const byName = rules[`name:${channelLower}`];
      if (byName) return { key: `name:${channelLower}`, rule: byName };

      for (const [key, rule] of Object.entries(rules)) {
        if (rule?.name && rule.name.trim().toLowerCase() === channelLower) {
          return { key, rule };
        }
      }
    }

    return null;
  }

  // Deterministic hash of category config so cached AI decisions invalidate automatically on edits.
  function computeConfigHash(preferences) {
    const payload = JSON.stringify({
      categories: (preferences?.categories || []).map((c) => ({
        name: c.name,
        description: c.description,
        keywords: c.keywords,
        youtubeCategories: c.youtubeCategories,
        speed: c.speed
      })),
      aiConfidenceThreshold: preferences?.aiConfidenceThreshold
    });

    let hash = 2166136261;
    for (let i = 0; i < payload.length; i++) {
      hash ^= payload.charCodeAt(i);
      hash = Math.imul(hash, 16777619);
    }
    return (hash >>> 0).toString(36);
  }

  // Tier 0 (guardrails & channel overrides) + Tier 1 (weighted local scoring).
  // Returns { matched: boolean, decision, ambiguousFallback }.
  function classifyLocally(metadata, preferences) {
    const prefs = normalizePreferences(preferences);

    if (!metadata) {
      return {
        matched: true,
        decision: {
          speed: prefs.defaultSpeed,
          categoryName: 'Default',
          source: 'default',
          confidence: null,
          reason: 'No metadata available'
        }
      };
    }

    // Guardrail 1: Livestreams
    if (metadata.isLive && prefs.skipLivestreams) {
      return {
        matched: true,
        decision: {
          speed: 1.0,
          categoryName: 'Livestream',
          source: 'livestream',
          confidence: 1.0,
          reason: 'Livestream kept at 1.0x'
        }
      };
    }

    // Guardrail 2: Shorts
    if (metadata.isShort && prefs.skipShorts) {
      return {
        matched: true,
        decision: {
          speed: null,
          categoryName: 'Short',
          source: 'skipped',
          confidence: 1.0,
          reason: 'YouTube Shorts skipped'
        }
      };
    }

    // Tier 0: Channel rule (highest priority, 100% deterministic)
    const channelMatch = findChannelRule(metadata, prefs);
    if (channelMatch) {
      return {
        matched: true,
        decision: {
          speed: clampSpeed(channelMatch.rule.speed, prefs.defaultSpeed),
          categoryName: channelMatch.rule.name || metadata.channel || 'Channel Rule',
          source: 'channel',
          confidence: 1.0,
          reason: `Pinned channel rule (${channelMatch.rule.name || metadata.channel})`
        }
      };
    }

    if (!prefs.categories.length) {
      return {
        matched: true,
        decision: {
          speed: prefs.defaultSpeed,
          categoryName: 'Default',
          source: 'default',
          confidence: null,
          reason: 'No categories configured'
        }
      };
    }

    // Tier 1: Field-weighted local scoring
    const titleLower = String(metadata.title || '').toLowerCase();
    const channelLower = String(metadata.channel || '').toLowerCase();
    const tagsLower = Array.isArray(metadata.tags)
      ? metadata.tags.join(' | ').toLowerCase()
      : String(metadata.keywords || '').toLowerCase();
    const ytCategory = String(metadata.youtubeCategory || '').trim().toLowerCase();
    // Only score the opening 250 chars of description so footer boilerplate
    // ("Background music by...", "Check out my podcast") doesn't hijack classification.
    const descHeadLower = stripUrls(metadata.description || '')
      .slice(0, 250)
      .toLowerCase();

    const scored = prefs.categories.map((category) => {
      let score = 0;
      let hasTitleOrYtCatHit = false;
      const hits = [];

      if (
        ytCategory &&
        Array.isArray(category.youtubeCategories) &&
        category.youtubeCategories.some((yc) => yc.toLowerCase() === ytCategory)
      ) {
        score += 3.0;
        hasTitleOrYtCatHit = true;
        hits.push(`yt:${metadata.youtubeCategory}`);
      }

      let tagScore = 0;
      let descScore = 0;
      for (const keyword of category.keywords || []) {
        if (matchesKeyword(titleLower, keyword)) {
          score += 3.5;
          hasTitleOrYtCatHit = true;
          hits.push(`title:"${keyword}"`);
        }
        if (matchesKeyword(channelLower, keyword)) {
          score += 2.5;
          hits.push(`channel:"${keyword}"`);
        }
        if (tagScore < 4.0 && matchesKeyword(tagsLower, keyword)) {
          tagScore += 2.0;
          score += 2.0;
          hits.push(`tag:"${keyword}"`);
        }
        if (descScore < 1.5 && matchesKeyword(descHeadLower, keyword)) {
          descScore += 0.75;
          score += 0.75;
          hits.push(`desc:"${keyword}"`);
        }
      }

      return { category, score, hasTitleOrYtCatHit, hits };
    });

    scored.sort((a, b) => b.score - a.score);
    const best = scored[0];
    const runnerUp = scored[1];

    // Confident local match: >= 2.0 points AND clear lead (or title/official category hit).
    if (best && best.score >= 2.0) {
      const margin = runnerUp ? best.score - runnerUp.score : best.score;
      const isAmbiguousTie = runnerUp && runnerUp.score >= 2.0 && margin < 0.75 && !best.hasTitleOrYtCatHit;

      const candidateDecision = {
        speed: clampSpeed(best.category.speed, prefs.defaultSpeed),
        categoryName: best.category.name,
        source: 'local',
        confidence: Math.min(0.99, Math.round((0.65 + Math.min(best.score, 7) * 0.05) * 100) / 100),
        reason: best.hits.slice(0, 3).join(', ')
      };

      if (!isAmbiguousTie) {
        return { matched: true, decision: candidateDecision };
      }

      // Close tie — let AI break the tie if available, otherwise fall back to this candidate.
      return { matched: false, decision: null, ambiguousFallback: candidateDecision };
    }

    return { matched: false, decision: null, ambiguousFallback: null };
  }

  function buildAIStateText(metadata) {
    const lines = [];
    if (metadata.title) lines.push(`Title: ${metadata.title}`);
    if (metadata.channel) lines.push(`Channel: ${metadata.channel}`);
    if (metadata.youtubeCategory) lines.push(`YouTube Category: ${metadata.youtubeCategory}`);
    if (Number.isFinite(metadata.durationSeconds) && metadata.durationSeconds > 0) {
      const mins = Math.floor(metadata.durationSeconds / 60);
      const secs = metadata.durationSeconds % 60;
      lines.push(`Duration: ${mins}m ${secs}s`);
    }
    if (Array.isArray(metadata.tags) && metadata.tags.length > 0) {
      lines.push(`Tags: ${metadata.tags.slice(0, 12).join(', ')}`);
    }
    if (metadata.description) {
      const cleanDesc = stripUrls(metadata.description).replace(/\s+/g, ' ').trim().slice(0, 450);
      if (cleanDesc) lines.push(`Description: ${cleanDesc}`);
    }
    return lines.join('\n');
  }

  root.SpeedSense = {
    MIN_SPEED,
    MAX_SPEED,
    STANDARD_YOUTUBE_SPEEDS,
    YOUTUBE_CATEGORIES,
    DEFAULT_PREFERENCES,
    cloneDefaults,
    clampSpeed,
    formatSpeed,
    slugify,
    normalizeChannelKey,
    normalizePreferences,
    matchesKeyword,
    findChannelRule,
    computeConfigHash,
    classifyLocally,
    buildAIStateText
  };
})(typeof globalThis !== 'undefined' ? globalThis : self);

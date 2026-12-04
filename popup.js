// Popup controller for YouTube Speed Sense v2.0

(function () {
  'use strict';

  const {
    YOUTUBE_CATEGORIES,
    clampSpeed,
    formatSpeed,
    slugify,
    normalizeChannelKey,
    normalizePreferences,
    findChannelRule
  } = globalThis.SpeedSense;

  const QUICK_SPEEDS = [1.0, 1.25, 1.5, 1.75, 2.0, 2.5];
  const JEV_ORIGIN = 'https://api.typesafe.ai/*';

  const SOURCE_LABELS = {
    channel: 'CHANNEL',
    local: 'LOCAL',
    jev: 'JEV',
    'builtin-ai': 'NANO AI',
    livestream: 'LIVE',
    skipped: 'SKIPPED',
    default: 'DEFAULT'
  };

  class PopupApp {
    constructor() {
      this.preferences = normalizePreferences(null);
      this.jevApiKey = '';
      this.openCategoryIds = new Set();
      this.activeTab = null;
      this.videoStatus = null;
      this.statusTimer = null;
      this.init();
    }

    async init() {
      this.bindStaticEvents();
      await this.loadState();
      this.renderAll();
      await Promise.all([
        this.refreshCurrentVideo(),
        this.refreshBuiltInAIStatus(),
        this.refreshCacheStats()
      ]);
    }

    bindStaticEvents() {
      // Safe logo fallback without inline onerror (MV3 CSP compliant)
      const logo = document.getElementById('headerLogo');
      logo.addEventListener('error', () => logo.classList.add('hidden'));

      // Power toggle
      document.getElementById('powerToggle').addEventListener('click', async () => {
        this.preferences.enabled = !this.preferences.enabled;
        this.renderPowerToggle();
        await this.persistPreferencesSilent();
        this.showStatus(this.preferences.enabled ? 'Extension enabled' : 'Extension paused', 'success');
        setTimeout(() => this.refreshCurrentVideo(), 250);
      });

      // Tabs
      document.querySelectorAll('.tab-btn').forEach((btn) => {
        btn.addEventListener('click', () => this.switchTab(btn.dataset.tab));
      });

      // Default speed
      document.getElementById('defaultSpeedInput').addEventListener('change', (e) => {
        this.preferences.defaultSpeed = clampSpeed(e.target.value, this.preferences.defaultSpeed);
        e.target.value = this.preferences.defaultSpeed;
      });

      // Add category
      document.getElementById('addCategoryBtn').addEventListener('click', () => this.addCategory());

      // Add manual channel rule
      document.getElementById('addChannelBtn').addEventListener('click', () => this.addManualChannelRule());
      document.getElementById('newChannelName').addEventListener('keydown', (e) => {
        if (e.key === 'Enter') this.addManualChannelRule();
      });

      // Built-in AI checkbox & download
      document.getElementById('useBuiltInAICheckbox').addEventListener('change', (e) => {
        this.preferences.useBuiltInAI = e.target.checked;
      });
      document.getElementById('downloadBuiltInAIBtn').addEventListener('click', () => this.triggerBuiltInAIDownload());

      // Jev API key inputs
      document.getElementById('jevApiKeyInput').addEventListener('input', (e) => {
        this.jevApiKey = e.target.value.trim();
      });
      document.getElementById('testJevKeyBtn').addEventListener('click', () => this.testJevKey());
      document.getElementById('clearJevKeyBtn').addEventListener('click', async () => {
        this.jevApiKey = '';
        document.getElementById('jevApiKeyInput').value = '';
        await chrome.storage.local.remove('jevApiKey');
        this.setJevStatus('API key cleared — using local matching + Built-in AI.', false);
      });

      // AI confidence slider
      const slider = document.getElementById('confidenceSlider');
      slider.addEventListener('input', (e) => {
        const val = Math.round(Number(e.target.value) * 100) / 100;
        this.preferences.aiConfidenceThreshold = val;
        document.getElementById('confidenceReadout').textContent = `${Math.round(val * 100)}%`;
      });

      // Guardrails
      document.getElementById('skipLivestreamsCheckbox').addEventListener('change', (e) => {
        this.preferences.skipLivestreams = e.target.checked;
      });
      document.getElementById('skipShortsCheckbox').addEventListener('change', (e) => {
        this.preferences.skipShorts = e.target.checked;
      });

      // Cache & Backup
      document.getElementById('clearCacheBtn').addEventListener('click', () => this.clearCache());
      document.getElementById('exportBtn').addEventListener('click', () => this.exportSettings());
      document.getElementById('importBtn').addEventListener('click', () => {
        document.getElementById('importFileInput').click();
      });
      document.getElementById('importFileInput').addEventListener('change', (e) => this.importSettings(e));
      document.getElementById('resetBtn').addEventListener('click', () => this.resetAll());

      // Primary save button
      document.getElementById('saveBtn').addEventListener('click', () => this.saveAll());
    }

    async loadState() {
      const [{ preferences }, { jevApiKey }] = await Promise.all([
        chrome.storage.sync.get(['preferences']),
        chrome.storage.local.get(['jevApiKey'])
      ]);
      this.preferences = normalizePreferences(preferences);
      this.jevApiKey = String(jevApiKey || '');
    }

    switchTab(tabName) {
      document.querySelectorAll('.tab-btn').forEach((btn) => {
        const active = btn.dataset.tab === tabName;
        btn.classList.toggle('is-active', active);
        btn.setAttribute('aria-selected', String(active));
      });
      document.querySelectorAll('.tab-panel').forEach((panel) => {
        panel.classList.toggle('is-active', panel.id === `tab-${tabName}`);
      });
    }

    renderAll() {
      this.renderPowerToggle();
      this.renderCounts();
      this.renderCategories();
      this.renderChannels();
      this.renderSettings();
    }

    renderPowerToggle() {
      const btn = document.getElementById('powerToggle');
      const label = document.getElementById('powerLabel');
      const on = Boolean(this.preferences.enabled);
      btn.classList.toggle('is-on', on);
      btn.setAttribute('aria-pressed', String(on));
      label.textContent = on ? 'ON' : 'OFF';
    }

    renderCounts() {
      document.getElementById('catCountBadge').textContent = `(${this.preferences.categories.length})`;
      const chanCount = Object.keys(this.preferences.channelRules || {}).length;
      document.getElementById('chanCountBadge').textContent = chanCount > 0 ? `(${chanCount})` : '';
    }

    renderSettings() {
      document.getElementById('defaultSpeedInput').value = this.preferences.defaultSpeed;
      document.getElementById('useBuiltInAICheckbox').checked = this.preferences.useBuiltInAI;
      document.getElementById('jevApiKeyInput').value = this.jevApiKey;
      document.getElementById('confidenceSlider').value = this.preferences.aiConfidenceThreshold;
      document.getElementById('confidenceReadout').textContent = `${Math.round(
        this.preferences.aiConfidenceThreshold * 100
      )}%`;
      document.getElementById('skipLivestreamsCheckbox').checked = this.preferences.skipLivestreams;
      document.getElementById('skipShortsCheckbox').checked = this.preferences.skipShorts;

      if (this.jevApiKey) {
        chrome.permissions.contains({ origins: [JEV_ORIGIN] }).then((granted) => {
          if (!granted) {
            this.setJevStatus('Click "Save Settings" to grant api.typesafe.ai access.', false);
          } else {
            this.setJevStatus('Jev key saved locally & host permission active.', true);
          }
        });
      }
    }

    // --- Current Video Card ---

    async refreshCurrentVideo() {
      const container = document.getElementById('nowPlayingContent');
      try {
        const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
        this.activeTab = tab || null;

        const isYouTubeVideo =
          tab?.url && (tab.url.includes('youtube.com/watch') || tab.url.includes('youtube.com/shorts/'));

        if (!isYouTubeVideo) {
          this.videoStatus = null;
          container.innerHTML =
            '<div class="now-playing-empty">Open a YouTube video to inspect speed &amp; pin channels.</div>';
          return;
        }

        const status = await chrome.tabs.sendMessage(tab.id, { action: 'getCurrentStatus' });
        if (!status || !status.onVideo) {
          this.videoStatus = null;
          container.innerHTML =
            '<div class="now-playing-empty">No active video detected. Reload the tab if just installed.</div>';
          return;
        }

        this.videoStatus = status;
        this.renderCurrentVideo();
      } catch (_) {
        this.videoStatus = null;
        container.innerHTML =
          '<div class="now-playing-empty">Reload this YouTube tab to connect Speed Sense v2.0.</div>';
      }
    }

    renderCurrentVideo() {
      const container = document.getElementById('nowPlayingContent');
      const status = this.videoStatus;
      if (!status) return;

      const meta = status.metadata || {};
      const decision = status.decision || null;
      const activeSpeed =
        typeof status.actualSpeed === 'number'
          ? status.actualSpeed
          : typeof decision?.speed === 'number'
            ? decision.speed
            : this.preferences.defaultSpeed;

      const sourceKey = decision?.source || 'default';
      const sourceLabel = SOURCE_LABELS[sourceKey] || 'DEFAULT';
      const cachedTag = decision?.cached ? ' · CACHED' : '';
      const confTag =
        typeof decision?.confidence === 'number' && (sourceKey === 'jev' || sourceKey === 'builtin-ai')
          ? ` · ${Math.round(decision.confidence * 100)}%`
          : '';
      const badgeText = status.userOverridden
        ? 'MANUAL OVERRIDE'
        : `${sourceLabel}${confTag}${cachedTag}`;

      const matchSummary = status.userOverridden
        ? 'Manual speed kept for this video'
        : decision
          ? `${decision.categoryName}${decision.reason ? ` — ${decision.reason}` : ''}`
          : 'Analyzing...';

      const existingChannelRule = findChannelRule(meta, this.preferences);
      const canPin = Boolean(meta.channel || meta.channelId);

      const quickButtonsHtml = QUICK_SPEEDS.map((spd) => {
        const isActive = Math.abs(activeSpeed - spd) < 0.04;
        return `<button type="button" class="speed-pill ${isActive ? 'is-active' : ''}" data-quick-speed="${spd}">${formatSpeed(
          spd
        )}</button>`;
      }).join('');

      container.innerHTML = `
        <div class="now-playing-top">
          <div class="now-playing-info">
            <div class="now-playing-kicker">
              <span>NOW PLAYING</span>
              ${meta.youtubeCategory ? `<span>// ${this.escapeHtml(meta.youtubeCategory)}</span>` : ''}
            </div>
            <div class="now-playing-title">${this.escapeHtml(meta.title || 'Untitled Video')}</div>
            <div class="now-playing-channel">${this.escapeHtml(meta.channel || 'Unknown Channel')}</div>
          </div>
          <div class="speed-display" id="activeSpeedDisplay">${this.escapeHtml(formatSpeed(activeSpeed))}</div>
        </div>

        <div class="match-row">
          <span class="badge ${status.userOverridden ? '' : 'badge-inverted'}">${this.escapeHtml(badgeText)}</span>
          <span class="match-reason" title="${this.escapeHtml(matchSummary)}">${this.escapeHtml(matchSummary)}</span>
        </div>

        <div class="quick-speeds">${quickButtonsHtml}</div>

        <div class="now-playing-actions">
          ${
            canPin
              ? `<button type="button" class="btn btn-sm btn-fill" id="pinChannelBtn">${
                  existingChannelRule
                    ? `Unpin Channel (${formatSpeed(existingChannelRule.rule.speed)})`
                    : `Pin Channel @ ${formatSpeed(activeSpeed)}`
                }</button>`
              : ''
          }
          <button type="button" class="btn btn-sm" id="reclassifyBtn">Re-run</button>
        </div>
      `;

      // Bind quick speed pills
      container.querySelectorAll('[data-quick-speed]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const speed = Number(btn.dataset.quickSpeed);
          await this.applyManualSpeed(speed);
        });
      });

      // Bind channel pin / unpin
      const pinBtn = container.querySelector('#pinChannelBtn');
      if (pinBtn) {
        pinBtn.addEventListener('click', () => this.togglePinCurrentChannel(activeSpeed));
      }

      // Bind re-classify
      container.querySelector('#reclassifyBtn').addEventListener('click', async () => {
        if (!this.activeTab) return;
        const res = await chrome.tabs
          .sendMessage(this.activeTab.id, { action: 'reclassifyCurrentVideo', bypassCache: true })
          .catch(() => null);
        if (res?.success) {
          await this.refreshCurrentVideo();
          await this.refreshCacheStats();
          this.showStatus('Re-classified current video', 'success');
        }
      });
    }

    async applyManualSpeed(speed) {
      if (!this.activeTab) return;
      const res = await chrome.tabs
        .sendMessage(this.activeTab.id, { action: 'applyManualSpeed', speed })
        .catch(() => null);
      if (res?.success) {
        this.videoStatus.actualSpeed = res.actualSpeed;
        this.videoStatus.userOverridden = true;
        this.renderCurrentVideo();
      }
    }

    async togglePinCurrentChannel(activeSpeed) {
      const meta = this.videoStatus?.metadata;
      if (!meta) return;

      const existing = findChannelRule(meta, this.preferences);
      if (existing) {
        delete this.preferences.channelRules[existing.key];
        await this.persistPreferencesSilent();
        this.renderCounts();
        this.renderChannels();
        await this.refreshCurrentVideo();
        this.showStatus(`Unpinned ${meta.channel}`, 'success');
        return;
      }

      const key = normalizeChannelKey(meta.channelId, meta.channel);
      if (!key) return;

      this.preferences.channelRules[key] = {
        name: meta.channel || meta.channelId,
        channelId: meta.channelId || '',
        speed: clampSpeed(activeSpeed, 1.0)
      };

      await this.persistPreferencesSilent();
      this.renderCounts();
      this.renderChannels();
      await this.refreshCurrentVideo();
      this.showStatus(`Pinned ${meta.channel} at ${formatSpeed(activeSpeed)}`, 'success');
    }

    // --- Categories Tab ---

    renderCategories() {
      const list = document.getElementById('categoriesList');
      list.innerHTML = '';

      if (!this.preferences.categories.length) {
        list.innerHTML = '<div class="empty-box">No categories yet. Click "+ Add Category".</div>';
        return;
      }

      this.preferences.categories.forEach((cat, index) => {
        const isOpen = this.openCategoryIds.has(cat.id);
        const card = document.createElement('div');
        card.className = `category-card ${isOpen ? 'is-open' : ''}`;

        const chipsHtml = YOUTUBE_CATEGORIES.map((ytCat) => {
          const selected = (cat.youtubeCategories || []).includes(ytCat);
          return `<button type="button" class="yt-chip ${selected ? 'is-selected' : ''}" data-yt-cat="${this.escapeHtml(
            ytCat
          )}">${this.escapeHtml(ytCat)}</button>`;
        }).join('');

        const metaCount = `${(cat.keywords || []).length} KW${
          (cat.youtubeCategories || []).length ? ` · ${cat.youtubeCategories.length} YT` : ''
        }`;

        card.innerHTML = `
          <div class="category-summary" data-role="toggle">
            <div class="category-summary-left">
              <span class="category-chevron">${isOpen ? '−' : '+'}</span>
              <span class="category-name-label">${this.escapeHtml(cat.name)}</span>
              <span class="category-kw-count">${metaCount}</span>
            </div>
            <div class="category-summary-right">
              <span class="category-speed-tag">${this.escapeHtml(formatSpeed(cat.speed))}</span>
              <button type="button" class="btn btn-sm" data-role="delete">Del</button>
            </div>
          </div>
          <div class="category-body">
            <div class="category-grid-top">
              <div>
                <label class="field-label">Category Name</label>
                <input type="text" data-field="name" value="${this.escapeHtml(cat.name)}" placeholder="e.g. Video Essays">
              </div>
              <div>
                <label class="field-label">Speed</label>
                <input type="number" data-field="speed" class="speed-number" min="0.25" max="4" step="0.25" value="${
                  cat.speed
                }">
              </div>
            </div>
            <div>
              <label class="field-label">Description (helps Jev &amp; Built-in AI)</label>
              <input type="text" data-field="description" value="${this.escapeHtml(
                cat.description || ''
              )}" placeholder="Short description of videos in this category">
            </div>
            <div>
              <label class="field-label">Keywords (comma-separated)</label>
              <textarea data-field="keywords" placeholder="tutorial, how to, walkthrough">${this.escapeHtml(
                (cat.keywords || []).join(', ')
              )}</textarea>
            </div>
            <div>
              <label class="field-label">YouTube Native Categories (optional instant match)</label>
              <div class="yt-cat-chips">${chipsHtml}</div>
            </div>
          </div>
        `;

        // Expand/collapse
        card.querySelector('[data-role="toggle"]').addEventListener('click', (e) => {
          if (e.target.closest('[data-role="delete"]')) return;
          if (this.openCategoryIds.has(cat.id)) {
            this.openCategoryIds.delete(cat.id);
          } else {
            this.openCategoryIds.add(cat.id);
          }
          card.classList.toggle('is-open');
          card.querySelector('.category-chevron').textContent = card.classList.contains('is-open') ? '−' : '+';
        });

        // Delete
        card.querySelector('[data-role="delete"]').addEventListener('click', () => {
          this.preferences.categories.splice(index, 1);
          this.openCategoryIds.delete(cat.id);
          this.renderCounts();
          this.renderCategories();
        });

        // Name input
        card.querySelector('[data-field="name"]').addEventListener('input', (e) => {
          const val = e.target.value;
          cat.name = val;
          card.querySelector('.category-name-label').textContent = val.trim() || 'UNNAMED';
        });

        // Speed input
        card.querySelector('[data-field="speed"]').addEventListener('change', (e) => {
          cat.speed = clampSpeed(e.target.value, cat.speed);
          e.target.value = cat.speed;
          card.querySelector('.category-speed-tag').textContent = formatSpeed(cat.speed);
        });

        // Description input
        card.querySelector('[data-field="description"]').addEventListener('input', (e) => {
          cat.description = e.target.value;
        });

        // Keywords textarea
        card.querySelector('[data-field="keywords"]').addEventListener('input', (e) => {
          cat.keywords = e.target.value
            .split(',')
            .map((k) => k.trim())
            .filter(Boolean);
          card.querySelector('.category-kw-count').textContent = `${cat.keywords.length} KW${
            cat.youtubeCategories.length ? ` · ${cat.youtubeCategories.length} YT` : ''
          }`;
        });

        // YouTube category chips
        card.querySelectorAll('.yt-chip').forEach((chip) => {
          chip.addEventListener('click', () => {
            const ytCat = chip.dataset.ytCat;
            const exists = cat.youtubeCategories.includes(ytCat);
            if (exists) {
              cat.youtubeCategories = cat.youtubeCategories.filter((c) => c !== ytCat);
            } else {
              cat.youtubeCategories.push(ytCat);
            }
            chip.classList.toggle('is-selected', !exists);
            card.querySelector('.category-kw-count').textContent = `${cat.keywords.length} KW${
              cat.youtubeCategories.length ? ` · ${cat.youtubeCategories.length} YT` : ''
            }`;
          });
        });

        list.appendChild(card);
      });
    }

    addCategory() {
      const id = `${slugify('new-category')}-${Date.now().toString(36)}`;
      this.preferences.categories.push({
        id,
        name: 'New Category',
        description: '',
        keywords: [],
        youtubeCategories: [],
        speed: 1.5
      });
      this.openCategoryIds.add(id);
      this.renderCounts();
      this.renderCategories();

      const cards = document.querySelectorAll('.category-card');
      const lastCard = cards[cards.length - 1];
      const nameInput = lastCard?.querySelector('[data-field="name"]');
      if (nameInput) {
        nameInput.focus();
        nameInput.select();
      }
    }

    // --- Channels Tab ---

    renderChannels() {
      const list = document.getElementById('channelsList');
      list.innerHTML = '';

      const entries = Object.entries(this.preferences.channelRules || {});
      if (!entries.length) {
        list.innerHTML =
          '<div class="empty-box">No pinned channels yet. Pin one from a YouTube video or add above.</div>';
        return;
      }

      entries
        .sort((a, b) => (a[1].name || '').localeCompare(b[1].name || ''))
        .forEach(([key, rule]) => {
          const row = document.createElement('div');
          row.className = 'channel-row';
          row.innerHTML = `
            <span class="channel-row-name" title="${this.escapeHtml(rule.name)}">${this.escapeHtml(rule.name)}</span>
            <input type="number" class="speed-number" min="0.25" max="4" step="0.25" value="${rule.speed}">
            <button type="button" class="btn btn-sm">Del</button>
          `;

          row.querySelector('input').addEventListener('change', (e) => {
            rule.speed = clampSpeed(e.target.value, rule.speed);
            e.target.value = rule.speed;
          });

          row.querySelector('button').addEventListener('click', () => {
            delete this.preferences.channelRules[key];
            this.renderCounts();
            this.renderChannels();
          });

          list.appendChild(row);
        });
    }

    addManualChannelRule() {
      const nameInput = document.getElementById('newChannelName');
      const speedInput = document.getElementById('newChannelSpeed');
      const name = nameInput.value.trim();
      if (!name) return;

      const key = normalizeChannelKey('', name);
      this.preferences.channelRules[key] = {
        name,
        channelId: '',
        speed: clampSpeed(speedInput.value, 1.5)
      };

      nameInput.value = '';
      this.renderCounts();
      this.renderChannels();
      this.showStatus(`Added channel rule for "${name}" (click Save)`, 'success');
    }

    // --- AI Status & Testing ---

    async refreshBuiltInAIStatus() {
      const badge = document.getElementById('builtInAIStatusBadge');
      const downloadBtn = document.getElementById('downloadBuiltInAIBtn');
      const note = document.getElementById('builtInAINote');

      let status = 'unsupported';
      if ('LanguageModel' in self && typeof self.LanguageModel?.availability === 'function') {
        try {
          status = String(await self.LanguageModel.availability());
        } catch (_) {}
      } else {
        const res = await chrome.runtime.sendMessage({ action: 'getBuiltInAIStatus' }).catch(() => null);
        if (res?.status) status = res.status;
      }

      downloadBtn.classList.add('hidden');
      note.classList.add('hidden');

      if (status === 'available' || status === 'readily') {
        badge.textContent = 'READY ON DEVICE';
        badge.classList.add('badge-inverted');
      } else if (status === 'downloadable' || status === 'after-download') {
        badge.textContent = 'DOWNLOADABLE';
        badge.classList.remove('badge-inverted');
        downloadBtn.classList.remove('hidden');
      } else if (status === 'downloading') {
        badge.textContent = 'DOWNLOADING...';
        badge.classList.remove('badge-inverted');
      } else {
        badge.textContent = 'UNAVAILABLE IN THIS BROWSER';
        badge.classList.remove('badge-inverted');
        note.textContent =
          'Chrome Built-in AI (Gemini Nano) is unavailable on this device/browser. Local rules and optional Jev API still work normally.';
        note.classList.remove('hidden');
      }
    }

    async triggerBuiltInAIDownload() {
      const btn = document.getElementById('downloadBuiltInAIBtn');
      const note = document.getElementById('builtInAINote');
      if (!('LanguageModel' in self) || typeof self.LanguageModel?.create !== 'function') {
        return;
      }

      btn.disabled = true;
      note.classList.remove('hidden');
      note.textContent = 'Starting on-device Gemini Nano download...';

      let session = null;
      try {
        session = await self.LanguageModel.create({
          monitor(m) {
            m.addEventListener('downloadprogress', (e) => {
              const pct = Math.round((e.loaded || 0) * 100);
              note.textContent = `Downloading on-device model: ${pct}%`;
            });
          }
        });
        note.textContent = 'On-device Gemini Nano is ready!';
        await this.refreshBuiltInAIStatus();
      } catch (err) {
        note.textContent = `Download failed: ${err?.message || err}`;
      } finally {
        try {
          session?.destroy?.();
        } catch (_) {}
        btn.disabled = false;
      }
    }

    setJevStatus(message, inverted = false) {
      const box = document.getElementById('jevStatusBox');
      box.textContent = message;
      box.classList.toggle('callout-inverted', inverted);
      box.classList.remove('hidden');
    }

    async testJevKey() {
      const key = document.getElementById('jevApiKeyInput').value.trim();
      if (!key) {
        this.setJevStatus('Enter a TypeSafe API key first.', false);
        return;
      }

      // Request host permission directly inside this click user gesture
      const granted = await chrome.permissions.request({ origins: [JEV_ORIGIN] }).catch(() => false);
      if (!granted) {
        this.setJevStatus('Permission for api.typesafe.ai was declined.', false);
        return;
      }

      this.setJevStatus('Testing Jev connection...', false);
      const res = await chrome.runtime.sendMessage({ action: 'testJevKey', apiKey: key }).catch(() => null);
      if (res?.ok) {
        this.setJevStatus(`Connected (${res.model}). Click Save Settings to store key.`, true);
      } else {
        this.setJevStatus(`Test failed: ${res?.error || 'Unknown error'}`, false);
      }
    }

    // --- Cache, Import/Export, Save, Reset ---

    async refreshCacheStats() {
      const res = await chrome.runtime.sendMessage({ action: 'getCacheStats' }).catch(() => ({ count: 0 }));
      document.getElementById('cacheCountLabel').textContent = String(res?.count || 0);
    }

    async clearCache() {
      await chrome.runtime.sendMessage({ action: 'clearCache' });
      await this.refreshCacheStats();
      this.showStatus('Classification cache cleared', 'success');
    }

    exportSettings() {
      const payload = JSON.stringify(normalizePreferences(this.preferences), null, 2);
      const blob = new Blob([payload], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'youtube-speed-sense-settings.json';
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      this.showStatus('Settings exported (API key excluded)', 'success');
    }

    async importSettings(event) {
      const file = event.target.files?.[0];
      event.target.value = '';
      if (!file) return;

      try {
        const text = await file.text();
        const parsed = JSON.parse(text);
        this.preferences = normalizePreferences(parsed);
        this.openCategoryIds.clear();
        await this.persistPreferencesSilent();
        this.renderAll();
        this.showStatus('Settings imported & applied', 'success');
      } catch (err) {
        this.showStatus(`Invalid JSON: ${err?.message || 'parse error'}`, 'error');
      }
    }

    validate() {
      const seen = new Set();
      for (let i = 0; i < this.preferences.categories.length; i++) {
        const cat = this.preferences.categories[i];
        const cleanName = String(cat.name || '').trim();
        if (!cleanName) return `Category #${i + 1} needs a name.`;
        const lower = cleanName.toLowerCase();
        if (seen.has(lower)) return `Duplicate category name: "${cleanName}".`;
        seen.add(lower);

        if (!cat.keywords.length && !cat.youtubeCategories.length && !cat.description?.trim()) {
          return `"${cleanName}" needs keywords, a description, or a YouTube category.`;
        }
      }
      return null;
    }

    async persistPreferencesSilent() {
      const normalized = normalizePreferences(this.preferences);
      this.preferences = normalized;
      await chrome.storage.sync.set({ preferences: normalized });
    }

    async saveAll() {
      const error = this.validate();
      if (error) {
        this.showStatus(error, 'error');
        return;
      }

      try {
        let jevPermissionDeclined = false;
        if (this.jevApiKey) {
          const granted = await chrome.permissions.request({ origins: [JEV_ORIGIN] }).catch(() => false);
          jevPermissionDeclined = !granted;
          await chrome.storage.local.set({ jevApiKey: this.jevApiKey });
        } else {
          await chrome.storage.local.remove('jevApiKey');
        }

        await this.persistPreferencesSilent();
        this.renderAll();

        if (jevPermissionDeclined) {
          this.showStatus('Saved — Jev host permission declined (using local tiers)', 'error');
        } else {
          this.showStatus('Settings saved & applied live', 'success');
        }

        // Refresh readout shortly after content script re-evaluates via storage.onChanged
        setTimeout(() => this.refreshCurrentVideo(), 350);
      } catch (err) {
        this.showStatus(`Save failed: ${err?.message || err}`, 'error');
      }
    }

    async resetAll() {
      if (!confirm('Reset all categories, channel rules, and local Jev API key to defaults?')) {
        return;
      }
      const res = await chrome.runtime.sendMessage({ action: 'resetPreferences' }).catch(() => null);
      if (res?.success) {
        this.openCategoryIds.clear();
        await this.loadState();
        this.renderAll();
        await this.refreshCacheStats();
        this.showStatus('Reset to defaults', 'success');
        setTimeout(() => this.refreshCurrentVideo(), 350);
      } else {
        this.showStatus('Reset failed', 'error');
      }
    }

    showStatus(message, type) {
      const banner = document.getElementById('statusBanner');
      banner.textContent = message;
      banner.className = `status-banner is-visible is-${type}`;
      clearTimeout(this.statusTimer);
      this.statusTimer = setTimeout(() => {
        banner.classList.remove('is-visible');
      }, type === 'error' ? 4500 : 2800);
    }

    escapeHtml(text) {
      return String(text ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
    }
  }

  document.addEventListener('DOMContentLoaded', () => {
    new PopupApp();
  });
})();

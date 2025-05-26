// YouTube Speed Controller Content Script

class YouTubeSpeedController {
  constructor() {
    this.preferences = null;
    this.currentVideoId = null;
    this.observer = null;
    this.isVideoBeingProcessed = false; // Flag to prevent concurrent processing
    this.init();
  }

  async init() {
    console.log('YouTube Speed Controller: Initializing...');
    
    // Load preferences
    await this.loadPreferences();
    
    // Set up message listener for popup communication
    this.setupMessageListener();
    
    // Set up speed change detection
    this.setupSpeedChangeDetection();
    
    // Set up video observer
    this.setupVideoObserver();
    
    // Handle current video if any
    this.handleCurrentVideo();
    
    console.log('YouTube Speed Controller: Initialized successfully');
  }

  async loadPreferences() {
    try {
      // Try to load from Chrome storage first (most efficient)
      const result = await chrome.storage.sync.get(['preferences']);
      if (result.preferences) {
        this.preferences = result.preferences;
        console.log('YouTube Speed Controller: Loaded preferences from storage');
        return;
      }

      // If no stored preferences, load defaults from background script
      // This avoids direct file fetching in content script
      const response = await chrome.runtime.sendMessage({ action: 'getDefaultPreferences' });
      if (response && response.preferences) {
        this.preferences = response.preferences;
        // Save to storage for future use
        await chrome.storage.sync.set({ preferences: this.preferences });
        console.log('YouTube Speed Controller: Loaded default preferences');
        return;
      }

      // Final fallback to basic preferences if everything fails
      throw new Error('Could not load preferences from any source');
      
    } catch (error) {
      console.error('YouTube Speed Controller: Failed to load preferences:', error);
      // Fallback to basic preferences
      this.preferences = {
        categories: [
          {
            name: "Educational",
            keywords: ["tutorial", "lesson", "learn", "education", "course", "lecture"],
            speed: 1.25,
            description: "Educational content"
          },
          {
            name: "Music",
            keywords: ["music", "song", "album", "artist", "band", "concert"],
            speed: 1.0,
            description: "Music videos and audio content"
          }
        ],
        defaultSpeed: 1.0,
        enabled: true
      };
      console.log('YouTube Speed Controller: Using fallback preferences');
    }
  }

  setupMessageListener() {
    // Listen for messages from popup
    chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
      if (request.action === 'reloadPreferences') {
        this.loadPreferences().then(() => {
          // Reset current video ID to force re-evaluation
          this.currentVideoId = null;
          this.handleCurrentVideo();
          sendResponse({ success: true });
        }).catch((error) => {
          sendResponse({ success: false, error: error.message });
        });
        return true; // Will respond asynchronously
      } else if (request.action === 'getCurrentVideoMetadata') {
        try {
          const metadata = this.extractVideoMetadata();
          if (metadata) {
            sendResponse({ success: true, metadata: metadata });
          } else {
            sendResponse({ success: false, error: 'Unable to extract video metadata' });
          }
        } catch (error) {
          console.error('YouTube Speed Controller: Error getting current video metadata:', error);
          sendResponse({ success: false, error: error.message });
        }
        return false; // Synchronous response
      }
    });
  }

  setupVideoObserver() {
    // Watch for URL changes (YouTube is a SPA)
    console.log('YouTube Speed Controller: Setting up URL change observer...');
    let lastUrl = location.href;
    new MutationObserver(() => {
      const url = location.href;
      if (url !== lastUrl) {
        console.log(`YouTube Speed Controller: URL changed from ${lastUrl} to ${url}`);
        lastUrl = url;
        if (url.includes('/watch')) {
          console.log('YouTube Speed Controller: URL includes /watch, scheduling handleCurrentVideo');
          setTimeout(() => this.handleCurrentVideo(), 1000);
        } else {
          console.log('YouTube Speed Controller: URL does not include /watch, not scheduling handleCurrentVideo');
        }
      }
    }).observe(document, { subtree: true, childList: true });

    // Also watch for video element changes
    console.log('YouTube Speed Controller: Setting up video element observer...');
    this.observer = new MutationObserver((mutations) => {
      mutations.forEach((mutation) => {
        if (mutation.type === 'childList') {
          const videoElement = document.querySelector('video');
          if (videoElement) {
            // Check if this video element has already been processed
            const isAlreadyControlled = videoElement.hasAttribute('data-speed-controlled');
            const currentVideoId = this.extractVideoId();
            const isSameVideo = currentVideoId === this.currentVideoId;
            
            if (!isAlreadyControlled && !isSameVideo) {
              console.log('YouTube Speed Controller: New video element detected, calling handleCurrentVideo.');
              this.handleCurrentVideo();
            } else if (isAlreadyControlled && isSameVideo) {
              // Video is already controlled and it's the same video - no action needed
              // console.log('YouTube Speed Controller: Video element observed, but already controlled and same video.');
            } else if (!isAlreadyControlled && isSameVideo) {
              // Same video but element not marked as controlled - mark it to prevent future triggers
              videoElement.setAttribute('data-speed-controlled', 'true');
              // console.log('YouTube Speed Controller: Same video but element not marked - marking as controlled.');
            }
          }
        }
      });
    });

    this.observer.observe(document.body, {
      childList: true,
      subtree: true
    });
    console.log('YouTube Speed Controller: Video element observer is now active.');

    // Watch for manual speed changes by the user
    // this.setupSpeedChangeDetection(); // This is already called in init, let's ensure it's not the issue by checking its logs if needed later.
  }

  setupSpeedChangeDetection() {
    // Track the last speed we set automatically
    this.lastAutoSpeed = null;
    this.userManuallyChangedSpeed = false;
    
    // Listen for ratechange events on video elements
    document.addEventListener('ratechange', (event) => {
      if (event.target.tagName === 'VIDEO') {
        const currentSpeed = event.target.playbackRate;
        
        // If this speed change wasn't initiated by us, mark as manual change
        if (this.lastAutoSpeed !== null && 
            Math.abs(currentSpeed - this.lastAutoSpeed) > 0.05 &&
            !event.target.hasAttribute('data-speed-controlled-recent')) {
          
          console.log(`YouTube Speed Controller: User manually changed speed to ${currentSpeed}x`);
          this.userManuallyChangedSpeed = true;
          
          // Reset the flag after some time to allow auto-adjustment on new videos
          setTimeout(() => {
            this.userManuallyChangedSpeed = false;
          }, 30000); // 30 seconds
        }
      }
    }, true);
  }

  async handleCurrentVideo() {
    if (this.isVideoBeingProcessed) {
      console.log('YouTube Speed Controller: handleCurrentVideo - Already processing a video. Exiting.');
      return;
    }
    this.isVideoBeingProcessed = true;
    console.log('YouTube Speed Controller: handleCurrentVideo called, processing lock acquired.');

    try {
      if (!this.preferences?.enabled) {
        console.log('YouTube Speed Controller: Extension is disabled in preferences. Exiting handleCurrentVideo.');
        return;
      }
      console.log('YouTube Speed Controller: Extension is enabled.');

      const videoId = this.extractVideoId();
      console.log(`YouTube Speed Controller: Extracted videoId: ${videoId}`);
      
      if (!videoId) {
        console.log('YouTube Speed Controller: No videoId found. Exiting handleCurrentVideo.');
        return;
      }
      
      if (videoId === this.currentVideoId) {
        console.log(`YouTube Speed Controller: videoId ${videoId} is same as currentVideoId ${this.currentVideoId}. Exiting handleCurrentVideo to prevent reprocessing unless forced.`);
        return; 
      }
      console.log(`YouTube Speed Controller: New videoId ${videoId} (was ${this.currentVideoId}). Proceeding...`);

      this.currentVideoId = videoId; 
      this.userManuallyChangedSpeed = false;
      console.log(`YouTube Speed Controller: Set currentVideoId to ${this.currentVideoId}, reset userManuallyChangedSpeed flag.`);
      
      await this.waitForVideoMetadata();
      
      await this.waitForYouTubePlayer();
      console.log('YouTube Speed Controller: YouTube player ready.');
      
      const metadata = this.extractVideoMetadata();
      if (!metadata) {
        console.log('YouTube Speed Controller: Failed to extract metadata (metadata is null). Exiting handleCurrentVideo.');
        return;
      }

      const category = await this.categorizeVideo(metadata);
      
      if (category) {
        const targetSpeed = category.speed;
        console.log(`YouTube Speed Controller: Category "${category.name}" found. Target speed: ${targetSpeed}x`);
        await this.setPlaybackSpeed(targetSpeed);
        console.log(`YouTube Speed Controller: Speed set to ${targetSpeed}x for category "${category.name}"`);
      } else {
        console.log('YouTube Speed Controller: No specific category matched (Stage 1 keyword or Stage 2 LLM). Leaving playback speed unchanged.');
        // Mark video as controlled even when no category matches to prevent repeated processing
        const video = document.querySelector('video');
        if (video) {
          video.setAttribute('data-speed-controlled', 'true');
          console.log('YouTube Speed Controller: Marked video as controlled (no category match).');
        }
      }
    } catch (error) {
      console.error('YouTube Speed Controller: Error in handleCurrentVideo:', error);
    } finally {
      this.isVideoBeingProcessed = false;
      console.log('YouTube Speed Controller: handleCurrentVideo finished, processing lock released.');
    }
  }

  extractVideoId() {
    const urlParams = new URLSearchParams(window.location.search);
    return urlParams.get('v');
  }

  async waitForVideoMetadata() {
    console.log('YouTube Speed Controller: waitForVideoMetadata started.');
    return new Promise((resolve) => {
      let attempts = 0;
      const maxAttempts = 20; // Try for 10 seconds (20 * 500ms)
      const checkMetadata = () => {
        attempts++;
        const titleElement = document.querySelector('h1.ytd-watch-metadata yt-formatted-string, .slim-video-metadata-title, #video-title, .title.ytd-video-primary-info-renderer'); // Added mobile/alternative selectors
        const descriptionElement = document.querySelector('#description-text, #description, .content.ytd-video-secondary-info-renderer'); // Added mobile/alternative selectors
        
        const titleText = titleElement?.textContent?.trim();
        // Description is less critical for initial check, title is usually enough to know page is ready

        if (titleText) {
          console.log(`YouTube Speed Controller: Found title after ${attempts} attempts: "${titleText.substring(0,50)}..."`);
          resolve();
        } else if (attempts >= maxAttempts) {
          console.error('YouTube Speed Controller: Timed out waiting for video metadata (title element not found after 10s).');
          console.log('YouTube Speed Controller: Last checked selectors for title:', 'h1.ytd-watch-metadata yt-formatted-string, .slim-video-metadata-title, #video-title, .title.ytd-video-primary-info-renderer');
          resolve(); // Resolve anyway to prevent blocking, error will be handled by metadata extraction failing
        } else {
          // console.log(`YouTube Speed Controller: Metadata attempt ${attempts} failed. Title: ${titleElement}, Desc: ${descriptionElement}`);
          setTimeout(checkMetadata, 500);
        }
      };
      checkMetadata();
    });
  }

  extractVideoMetadata() {
    console.log('YouTube Speed Controller: extractVideoMetadata called.');
    
    // Modern YouTube title selectors (2024)
    const titleElement = document.querySelector([
      'h1.ytd-watch-metadata yt-formatted-string',
      'h1.style-scope.ytd-watch-metadata yt-formatted-string',
      '#title h1.ytd-watch-metadata',
      '.ytd-watch-metadata h1',
      '.slim-video-metadata-title',
      '#video-title',
      '.title.ytd-video-primary-info-renderer'
    ].join(', '));
    
    // Enhanced description selectors for current YouTube layouts (2024)
    const descriptionElement = document.querySelector([
      // Primary modern selectors
      'ytd-expandable-video-description-body-renderer #description-text',
      'ytd-expandable-video-description-body-renderer .yt-core-attributed-string',
      'ytd-expandable-video-description-body-renderer span[dir="auto"]',
      '#description-inline-expander .yt-core-attributed-string',
      '#description-inline-expander span[dir="auto"]',
      '#description-inline-expander #description-text',
      
      // Alternative selectors
      '#attributed-snippet-text',
      '#description-text',
      '#description',
      '.content.ytd-video-secondary-info-renderer',
      
      // Engagement panel description (when expanded)
      '#panels ytd-engagement-panel-section-list-renderer[target-id="engagement-panel-macro-markers-description-section"] #description_text',
      
      // Fallback selectors
      '.ytd-expandable-video-description-body-renderer',
      '.ytd-video-description-header-renderer',
      '.description-content',
      '[data-content="description"]'
    ].join(', '));

    // Modern channel selectors
    const channelElement = document.querySelector([
      '#channel-name a',
      '#owner #channel-name a',
      '.ytd-channel-name a',
      '#text.ytd-channel-name a',
      '.slim-owner-channel-name',
      '.owner-name'
    ].join(', '));

    const title = titleElement?.textContent?.trim() || '';
    const description = descriptionElement?.textContent?.trim() || '';
    const channel = channelElement?.textContent?.trim() || '';
    const url = window.location.href;

    // Enhanced debugging with element inspection
    console.log('YouTube Speed Controller: DOM Element Debug Info:', {
      titleElement: {
        found: !!titleElement,
        selector: titleElement ? this.getElementSelector(titleElement) : 'none',
        text: title ? title.substring(0, 100) + (title.length > 100 ? '...' : '') : '(not found)'
      },
      descriptionElement: {
        found: !!descriptionElement,
        selector: descriptionElement ? this.getElementSelector(descriptionElement) : 'none',
        text: description ? description.substring(0, 200) + (description.length > 200 ? '...' : '') : '(not found)',
        fullLength: description.length
      },
      channelElement: {
        found: !!channelElement,
        selector: channelElement ? this.getElementSelector(channelElement) : 'none',
        text: channel || '(not found)'
      }
    });

    console.log('YouTube Speed Controller: Extracted Metadata Values:', {
        title: title ? title.substring(0,100) + (title.length > 100 ? '...' : '') : '(not found)',
        titleLength: title.length,
        description: description ? description.substring(0,200) + (description.length > 200 ? '...' : '') : '(not found)',
        descriptionLength: description.length,
        channel: channel || '(not found)',
        channelLength: channel.length,
        url: url
    });
    
    if (!title) {
      console.error('YouTube Speed Controller: CRITICAL - Title could not be extracted. Categorization will likely fail or be inaccurate.');
      return null;
    }

    return {
      title: title,
      description: description,
      channel: channel,
      url: url
    };
  }

  // Helper method to get element selector for debugging
  getElementSelector(element) {
    if (!element) return 'none';
    
    let selector = element.tagName.toLowerCase();
    if (element.id) selector += `#${element.id}`;
    if (element.className) {
      try {
        // Handle different types of className (string, DOMTokenList, etc.)
        const classNames = typeof element.className === 'string' 
          ? element.className 
          : element.className.toString();
        
        const classes = classNames.split(' ').filter(c => c.trim()).slice(0, 3);
        if (classes.length > 0) {
          selector += '.' + classes.join('.');
        }
      } catch (error) {
        // If className processing fails, just skip it
        console.log('YouTube Speed Controller: Could not process className for element:', element.tagName);
      }
    }
    return selector;
  }

  async categorizeVideo(metadata) {
    console.log('YouTube Speed Controller: Starting video categorization (Staged Approach)...');
    console.log('YouTube Speed Controller: Video metadata:', {
      title: metadata.title,
      channel: metadata.channel,
      description: metadata.description ? metadata.description.substring(0, 200) + '...' : '(no description)',
      url: metadata.url
    });

    if (!this.preferences?.categories?.length) {
      console.log('YouTube Speed Controller: No categories configured. Using default speed.');
      return null;
    }

    const videoText = `${metadata.title} ${metadata.description} ${metadata.channel}`.toLowerCase();
    console.log('YouTube Speed Controller: Combined text for matching (first 600 chars):', videoText.substring(0, 600) + (videoText.length > 600 ? '...' : ''));

    // --- Stage 1: Direct Keyword Match ---
    console.log('YouTube Speed Controller: Stage 1 - Attempting Direct Keyword Match...');
    for (const category of this.preferences.categories) {
      if (category.keywords && category.keywords.length > 0) {
        for (const keyword of category.keywords) {
          // Use word boundaries to match whole words only
          const keywordRegex = new RegExp(`\\b${keyword.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i');
          if (keywordRegex.test(videoText)) {
            console.log(`YouTube Speed Controller: ✅ Stage 1 HIT! Keyword "${keyword}" found as whole word for category "${category.name}".`);
            return category;
          }
        }
      }
    }
    console.log('YouTube Speed Controller: Stage 1 - No direct keyword match found.');

    // --- Stage 2: LLM Embedding Categorization ---
    console.log('YouTube Speed Controller: Stage 2 - Proceeding to LLM Embedding...');
    
    // Check if OpenAI API key is available
    if (!this.preferences.openaiApiKey) {
      console.log('YouTube Speed Controller: No OpenAI API key configured. Skipping LLM embedding categorization.');
      return null;
    }

    // Debug API key
    const apiKey = this.preferences.openaiApiKey;
    console.log('YouTube Speed Controller: API Key Debug Info:', {
      hasKey: !!apiKey,
      keyLength: apiKey ? apiKey.length : 0,
      startsWithSk: apiKey ? apiKey.startsWith('sk-') : false,
      firstChars: apiKey ? apiKey.substring(0, 10) + '...' : 'none',
      keyType: typeof apiKey
    });

    try {
      const embeddingMatch = await this.categorizeWithEmbeddings(metadata, videoText);
      if (embeddingMatch) {
        console.log(`YouTube Speed Controller: ✅ Stage 2 HIT! LLM embedding matched category "${embeddingMatch.name}" with similarity ${embeddingMatch.similarity.toFixed(3)}.`);
        return embeddingMatch;
      } else {
        console.log('YouTube Speed Controller: Stage 2 - No LLM embedding match found above threshold.');
      }
    } catch (error) {
      console.error('YouTube Speed Controller: Stage 2 LLM embedding failed:', error);
    }

    console.log('YouTube Speed Controller: Both Stage 1 and Stage 2 failed. No category match found.');
    return null; 
  }

  async categorizeWithEmbeddings(metadata, videoText) {
    console.log('YouTube Speed Controller: Starting LLM embedding categorization...');
    
    // Ensure category embeddings are cached
    await this.ensureCategoryEmbeddings();
    
    // Generate embedding for the video content
    const videoEmbedding = await this.getVideoEmbedding(metadata, videoText);
    if (!videoEmbedding) {
      console.log('YouTube Speed Controller: Failed to generate video embedding.');
      return null;
    }
    
    // Calculate similarities with all categories
    const similarities = [];
    for (const category of this.preferences.categories) {
      if (category.embedding) {
        const similarity = this.cosineSimilarity(videoEmbedding, category.embedding);
        similarities.push({
          category,
          similarity,
          name: category.name
        });
        console.log(`YouTube Speed Controller: Similarity with "${category.name}": ${similarity.toFixed(3)}`);
      }
    }
    
    // Sort by similarity and apply threshold
    similarities.sort((a, b) => b.similarity - a.similarity);
    const threshold = 0.7; // Configurable threshold for similarity matching
    
    const bestMatch = similarities[0];
    if (bestMatch && bestMatch.similarity >= threshold) {
      console.log(`YouTube Speed Controller: Best embedding match: "${bestMatch.name}" (${bestMatch.similarity.toFixed(3)} >= ${threshold})`);
      return bestMatch.category;
    }
    
    console.log(`YouTube Speed Controller: No embedding match above threshold ${threshold}. Best was: "${bestMatch?.name}" (${bestMatch?.similarity.toFixed(3) || 'N/A'})`);
    return null;
  }

  async ensureCategoryEmbeddings() {
    console.log('YouTube Speed Controller: Ensuring category embeddings are cached...');
    
    for (const category of this.preferences.categories) {
      if (!category.embedding) {
        console.log(`YouTube Speed Controller: Generating embedding for category "${category.name}"...`);
        const categoryText = this.buildCategoryText(category);
        category.embedding = await this.getEmbedding(categoryText);
        
        if (category.embedding) {
          console.log(`YouTube Speed Controller: ✅ Generated embedding for "${category.name}"`);
        } else {
          console.log(`YouTube Speed Controller: ❌ Failed to generate embedding for "${category.name}"`);
        }
      }
    }
  }

  buildCategoryText(category) {
    // Create descriptive text for the category that will be embedded
    const parts = [
      `Category: ${category.name}`,
      `Description: ${category.description}`,
      `Keywords: ${category.keywords.join(', ')}`
    ];
    return parts.join('. ');
  }

  async getVideoEmbedding(metadata, videoText) {
    // Create comprehensive text representation of the video
    // Use full title + channel + up to 600 characters of description for better context
    const descriptionText = metadata.description ? metadata.description.substring(0, 600) : '';
    const videoDescription = [
      `Title: ${metadata.title}`,
      `Channel: ${metadata.channel}`,
      `Description: ${descriptionText}`
    ].join('. ');
    
    // Debug logging to show component breakdown
    console.log(`YouTube Speed Controller: Embedding text breakdown:`, {
      titleLength: metadata.title ? metadata.title.length : 0,
      channelLength: metadata.channel ? metadata.channel.length : 0,
      descriptionLength: descriptionText.length,
      totalLength: videoDescription.length,
      title: metadata.title,
      channel: metadata.channel,
      descriptionPreview: descriptionText.substring(0, 100) + (descriptionText.length > 100 ? '...' : '')
    });
    
    console.log(`YouTube Speed Controller: Generating embedding for video: "${metadata.title.substring(0, 50)}..." (${videoDescription.length} chars total)`);
    return await this.getEmbedding(videoDescription);
  }

  async getEmbedding(text) {
    try {
      const response = await fetch('https://api.openai.com/v1/embeddings', {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${this.preferences.openaiApiKey}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          input: text,
          model: 'text-embedding-3-small' // Cost-effective embedding model
        })
      });

      if (!response.ok) {
        const errorData = await response.json().catch(() => ({}));
        throw new Error(`OpenAI API error: ${response.status} - ${errorData.error?.message || response.statusText}`);
      }

      const data = await response.json();
      return data.data[0].embedding;
      
    } catch (error) {
      console.error('YouTube Speed Controller: OpenAI embedding request failed:', error);
      return null;
    }
  }

  cosineSimilarity(vecA, vecB) {
    if (!vecA || !vecB || vecA.length !== vecB.length) {
      return 0;
    }
    
    let dotProduct = 0;
    let normA = 0;
    let normB = 0;
    
    for (let i = 0; i < vecA.length; i++) {
      dotProduct += vecA[i] * vecB[i];
      normA += vecA[i] * vecA[i];
      normB += vecB[i] * vecB[i];
    }
    
    const magnitude = Math.sqrt(normA) * Math.sqrt(normB);
    return magnitude === 0 ? 0 : dotProduct / magnitude;
  }

  // calculateCategoryScore is no longer directly used by the primary categorizeVideo logic with this staged approach.
  // It can be kept for potential future use or removed if deemed obsolete.
  calculateCategoryScore(text, keywords) {
    let score = 0;
    if (!keywords || keywords.length === 0) return 0;
    let totalKeywords = keywords.length;
    let matchedKeywords = [];
    
    for (const keyword of keywords) {
      if (text.includes(keyword.toLowerCase())) {
        const keywordScore = keyword.length / 10;
        score += keywordScore;
        matchedKeywords.push({
          keyword: keyword,
          score: keywordScore.toFixed(3)
        });
      }
    }
    
    const finalScore = totalKeywords > 0 ? score / totalKeywords : 0;
    
    if (matchedKeywords.length > 0) {
      console.log(`YouTube Speed Controller: (calculateCategoryScore) Keyword matches:`, {
        categoryKeywords: keywords,
        totalKeywords: totalKeywords,
        matchedKeywords: matchedKeywords,
        rawScore: score.toFixed(3),
        finalScore: finalScore.toFixed(3)
      });
    }
    
    return finalScore;
  }

  async setPlaybackSpeed(speed) {
    const video = document.querySelector('video');
    if (!video) {
      console.log('YouTube Speed Controller: No video element found in setPlaybackSpeed');
      return;
    }
    // Mark the video as having an attempt to control its speed *before* checks
    // This helps the MutationObserver to ignore it sooner.
    video.setAttribute('data-speed-controlled', 'true'); 
    console.log('YouTube Speed Controller: Marked video with data-speed-controlled.');

    // Check if user manually changed speed recently
    if (this.userManuallyChangedSpeed) {
      console.log(`YouTube Speed Controller: Skipping auto-adjustment - user manually changed speed recently`);
      return;
    }

    const currentSpeed = video.playbackRate;
    console.log(`YouTube Speed Controller: Current speed: ${currentSpeed}x, Target speed: ${speed}x`);

    // Check if current speed is already close to target (tolerance of 0.05)
    if (Math.abs(currentSpeed - speed) < 0.05) {
      console.log(`YouTube Speed Controller: Speed already at target (${currentSpeed}x ≈ ${speed}x)`);
      return;
    }

    // Track that we're making an automatic change
    this.lastAutoSetSpeed = speed;

    let success = false;

    // Method 1: Try YouTube Player API
    try {
      const player = document.querySelector('#movie_player');
      if (player && typeof player.setPlaybackRate === 'function') {
        player.setPlaybackRate(speed);
        console.log(`YouTube Speed Controller: Set speed via Player API to ${speed}x`);
        success = true;
      }
    } catch (error) {
      console.log('YouTube Speed Controller: Player API method failed:', error);
    }

    // Method 2: Try UI interaction (most reliable for syncing)
    if (!success) {
      try {
        const uiSuccess = await this.setSpeedViaUIInteraction(speed);
        if (uiSuccess) {
          console.log(`YouTube Speed Controller: Set speed via UI interaction to ${speed}x`);
          success = true;
        }
      } catch (error) {
        console.log('YouTube Speed Controller: UI interaction method failed:', error);
      }
    }

    // Method 3: Try keyboard shortcuts
    if (!success) {
      try {
        const keyboardSuccess = await this.setSpeedViaKeyboardShortcuts(speed);
        if (keyboardSuccess) {
          console.log(`YouTube Speed Controller: Set speed via keyboard shortcuts to ${speed}x`);
          success = true;
        }
      } catch (error) {
        console.log('YouTube Speed Controller: Keyboard shortcuts method failed:', error);
      }
    }

    // Method 4: Direct video element manipulation (fallback)
    if (!success) {
      try {
        video.playbackRate = speed;
        console.log(`YouTube Speed Controller: Set speed via direct video manipulation to ${speed}x`);
        success = true;
      } catch (error) {
        console.log('YouTube Speed Controller: Direct video manipulation failed:', error);
      }
    }

    // Method 5: Try to sync UI after a delay
    if (success) {
      setTimeout(() => {
        this.syncYouTubeUI(speed);
      }, 500);
    }
  }

  setSpeedViaYouTubeAPI(speed) {
    try {
      // Try to access YouTube's player instance
      const player = window.yt?.player?.getPlayerByElement?.(document.querySelector('video'));
      if (player && typeof player.setPlaybackRate === 'function') {
        player.setPlaybackRate(speed);
        return true;
      }

      // Alternative: Try accessing via ytInitialPlayerResponse
      if (window.ytplayer && window.ytplayer.config) {
        const playerId = window.ytplayer.config.attrs?.id;
        if (playerId) {
          const playerElement = document.getElementById(playerId);
          if (playerElement && typeof playerElement.setPlaybackRate === 'function') {
            playerElement.setPlaybackRate(speed);
            return true;
          }
        }
      }

      // Try the global YT API if available
      if (window.YT && window.YT.get) {
        const players = window.YT.get();
        if (players && players.length > 0) {
          const player = players[0];
          if (typeof player.setPlaybackRate === 'function') {
            player.setPlaybackRate(speed);
            return true;
          }
        }
      }

      return false;
    } catch (error) {
      console.log('YouTube API method failed:', error);
      return false;
    }
  }

  syncYouTubeUI(speed) {
    try {
      // Find the closest standard YouTube speed
      const standardSpeeds = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75, 2];
      const closestSpeed = standardSpeeds.reduce((prev, curr) => 
        Math.abs(curr - speed) < Math.abs(prev - speed) ? curr : prev
      );

      // Store the intended speed for potential UI updates
      sessionStorage.setItem('youtube-speed-controller-speed', speed.toString());
      
      // Try to programmatically interact with YouTube's speed menu
      this.updateSpeedMenuUI(closestSpeed);
      
    } catch (error) {
      console.log('Could not sync YouTube UI:', error);
    }
  }

  updateSpeedMenuUI(speed) {
    // This is a more sophisticated approach to sync the UI
    const settingsButton = document.querySelector('.ytp-settings-button');
    if (!settingsButton) return;

    // Create a custom event to notify about speed change
    const speedChangeEvent = new CustomEvent('youtube-speed-controller-change', {
      detail: { speed: speed }
    });
    document.dispatchEvent(speedChangeEvent);

    // Try to find and update the speed display in the UI
    const speedDisplay = document.querySelector('.ytp-menuitem[role="menuitemradio"] .ytp-menuitem-label');
    if (speedDisplay && speedDisplay.textContent.includes('Speed')) {
      // Update the display text to reflect our speed
      const speedText = speed === 1 ? 'Normal' : `${speed}x`;
      // Note: This is read-only, but we can at least try to indicate the change
    }
  }

  // Enhanced method to wait for YouTube player to be ready
  async waitForYouTubePlayer() {
    console.log('YouTube Speed Controller: waitForYouTubePlayer started.');
    return new Promise((resolve) => {
      let attempts = 0;
      const maxAttempts = 20; // Try for 10 seconds (20 * 500ms, as player should be quicker than metadata)
      const checkPlayer = () => {
        attempts++;
        const videoElement = document.querySelector('video');
        // Check for common YouTube player API objects
        const hasPlayerAPI = window.yt?.player || window.YT?.Player || window.ytplayer?.config || document.getElementById('movie_player');
        
        if (videoElement && hasPlayerAPI) {
          console.log(`YouTube Speed Controller: Found video element and player API after ${attempts} attempts.`);
          resolve();
        } else if (attempts >= maxAttempts) {
          console.error('YouTube Speed Controller: Timed out waiting for YouTube player (video element or player API not found after 10s).');
          if (!videoElement) console.log('YouTube Speed Controller: waitForYouTubePlayer - video element still not found.');
          if (!hasPlayerAPI) console.log('YouTube Speed Controller: waitForYouTubePlayer - player API still not found.');
          resolve(); // Resolve anyway to prevent blocking, subsequent steps might handle the failure.
        } else {
          // console.log(`YouTube Speed Controller: Player attempt ${attempts} failed. Video: ${!!videoElement}, API: ${!!hasPlayerAPI}`);
          setTimeout(checkPlayer, 500);
        }
      };
      checkPlayer();
    });
  }

  async setSpeedViaKeyboardShortcuts(targetSpeed) {
    try {
      const video = document.querySelector('video');
      if (!video) return false;

      const currentSpeed = video.playbackRate;
      const speedDiff = targetSpeed - currentSpeed;
      
      // If already at target speed, return success
      if (Math.abs(speedDiff) < 0.05) return true;
      
      // YouTube's standard speeds: 0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75, 2
      // Each keyboard shortcut changes by one step in this sequence
      const standardSpeeds = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75, 2];
      
      // Find current speed index
      const currentIndex = standardSpeeds.findIndex(speed => Math.abs(speed - currentSpeed) < 0.05);
      const targetIndex = standardSpeeds.findIndex(speed => Math.abs(speed - targetSpeed) < 0.05);
      
      // If either speed is not in standard speeds, fall back to step calculation
      if (currentIndex === -1 || targetIndex === -1) {
        const steps = Math.round(Math.abs(speedDiff) / 0.25);
        const isIncrease = speedDiff > 0;
        return await this.simulateKeyboardSteps(steps, isIncrease, video);
      }
      
      // Calculate exact steps needed
      const steps = Math.abs(targetIndex - currentIndex);
      const isIncrease = targetIndex > currentIndex;
      
      if (steps === 0) return true;
      
      console.log(`YouTube Speed Controller: Using keyboard shortcuts - ${steps} steps ${isIncrease ? 'up' : 'down'} from ${currentSpeed}x to ${targetSpeed}x`);
      
      return await this.simulateKeyboardSteps(steps, isIncrease, video);
      
    } catch (error) {
      console.log('Keyboard shortcut method failed:', error);
      return false;
    }
  }

  async simulateKeyboardSteps(steps, isIncrease, video) {
    try {
      // Focus the video element first
      video.focus();
      
      // Simulate the appropriate number of key presses
      for (let i = 0; i < steps; i++) {
        const key = isIncrease ? '.' : ',';
        const code = isIncrease ? 'Period' : 'Comma';
        const keyCode = isIncrease ? 190 : 188;
        
        // Create proper KeyboardEvent
        const event = new KeyboardEvent('keydown', {
          key: key,
          code: code,
          keyCode: keyCode,
          which: keyCode,
          shiftKey: true,
          bubbles: true,
          cancelable: true,
          composed: true
        });
        
        // Dispatch to both document and video element
        document.dispatchEvent(event);
        video.dispatchEvent(event);
        
        // Small delay between key presses to ensure they register
        if (i < steps - 1) {
          await new Promise(resolve => setTimeout(resolve, 100));
        }
      }
      
      // Wait a bit for the changes to take effect
      await new Promise(resolve => setTimeout(resolve, 200));
      
      return true;
    } catch (error) {
      console.log('Keyboard step simulation failed:', error);
      return false;
    }
  }

  async setSpeedViaUIInteraction(targetSpeed) {
    try {
      const video = document.querySelector('video');
      if (!video) return false;

      const currentSpeed = video.playbackRate;
      
      // If already at target speed, return success
      if (Math.abs(currentSpeed - targetSpeed) < 0.05) return true;

      console.log(`YouTube Speed Controller: Attempting UI interaction from ${currentSpeed}x to ${targetSpeed}x`);

      // Find the settings button (try multiple selectors for different YouTube layouts)
      const settingsButton = document.querySelector('.ytp-settings-button') || 
                           document.querySelector('[aria-label*="Settings"]') ||
                           document.querySelector('[title*="Settings"]');
      
      if (!settingsButton) {
        console.log('YouTube Speed Controller: Settings button not found');
        return false;
      }

      // Click settings to open menu
      settingsButton.click();
      
      // Wait for menu to appear
      await new Promise(resolve => setTimeout(resolve, 200));
      
      // Find the speed/playback rate menu item (try multiple approaches)
      let speedMenuItem = Array.from(document.querySelectorAll('.ytp-menuitem')).find(item => {
        const text = item.textContent.toLowerCase();
        return text.includes('speed') || text.includes('playback') || text.includes('velocidad');
      });

      // Alternative selector for different layouts
      if (!speedMenuItem) {
        speedMenuItem = Array.from(document.querySelectorAll('[role="menuitem"]')).find(item => {
          const text = item.textContent.toLowerCase();
          return text.includes('speed') || text.includes('playback');
        });
      }
      
      if (!speedMenuItem) {
        console.log('YouTube Speed Controller: Speed menu item not found');
        // Close settings menu
        settingsButton.click();
        return false;
      }
      
      console.log('YouTube Speed Controller: Found speed menu item, clicking...');
      
      // Click on speed menu item
      speedMenuItem.click();
      
      // Wait for speed submenu to appear
      await new Promise(resolve => setTimeout(resolve, 200));
      
      // Find the target speed option
      const speedText = targetSpeed === 1 ? 'Normal' : `${targetSpeed}`;
      const alternativeSpeedText = targetSpeed === 1 ? '1' : targetSpeed.toString();
      
      let speedOption = Array.from(document.querySelectorAll('.ytp-menuitem')).find(item => {
        const text = item.textContent.trim();
        return text === speedText || 
               text === alternativeSpeedText || 
               text === `${speedText}x` ||
               text.includes(speedText);
      });

      // Try alternative selectors
      if (!speedOption) {
        speedOption = Array.from(document.querySelectorAll('[role="menuitemradio"]')).find(item => {
          const text = item.textContent.trim();
          return text === speedText || 
                 text === alternativeSpeedText || 
                 text === `${speedText}x` ||
                 text.includes(speedText);
        });
      }
      
      if (speedOption) {
        console.log(`YouTube Speed Controller: Found speed option "${speedOption.textContent.trim()}", clicking...`);
        speedOption.click();
        
        // Wait for the change to take effect
        await new Promise(resolve => setTimeout(resolve, 300));
        
        // Verify the speed was actually changed
        const newSpeed = video.playbackRate;
        if (Math.abs(newSpeed - targetSpeed) < 0.1) {
          console.log(`YouTube Speed Controller: UI interaction successful - speed is now ${newSpeed}x`);
          return true;
        } else {
          console.log(`YouTube Speed Controller: UI interaction may have failed - expected ${targetSpeed}x but got ${newSpeed}x`);
          return false;
        }
      } else {
        console.log(`YouTube Speed Controller: Speed option "${speedText}" not found in menu`);
        // Close the menu if we couldn't find the speed option
        settingsButton.click();
        return false;
      }
      
    } catch (error) {
      console.log('UI interaction method failed:', error);
      // Try to close any open menus
      try {
        const settingsButton = document.querySelector('.ytp-settings-button');
        if (settingsButton) settingsButton.click();
      } catch (e) {
        // Ignore cleanup errors
      }
      return false;
    }
  }
}

// Initialize the controller when the page loads
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', () => {
    new YouTubeSpeedController();
  });
} else {
  new YouTubeSpeedController();
} 
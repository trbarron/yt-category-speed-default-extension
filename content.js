// Youtube Speed Sense Content Script

class YouTubeSpeedController {
  constructor() {
    this.preferences = null;
    this.currentVideoId = null;
    this.observer = null;
    this.isVideoBeingProcessed = false; // Flag to prevent concurrent processing
    this.init();
  }

  async init() {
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
  }

  async loadPreferences() {
    try {
      const result = await chrome.storage.sync.get(['preferences']);
      this.preferences = result.preferences || {
        categories: [
          {
            name: "Educational",
            keywords: ["tutorial", "lesson", "learn", "education", "course", "lecture"],
            speed: 1.25
          },
          {
            name: "Music",
            keywords: ["music", "song", "album", "artist", "band", "concert"],
            speed: 1.0
          }
        ],
        defaultSpeed: 1.0,
        enabled: true
      };
    } catch (error) {
      console.error('Youtube Speed Sense: Error loading preferences:', error);
      this.preferences = {
        categories: [
          {
            name: "Educational",
            keywords: ["tutorial", "lesson", "learn", "education", "course", "lecture"],
            speed: 1.25
          },
          {
            name: "Music",
            keywords: ["music", "song", "album", "artist", "band", "concert"],
            speed: 1.0
          }
        ],
        defaultSpeed: 1.0,
        enabled: true
      };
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
          console.error('Youtube Speed Sense: Error getting current video metadata:', error);
          sendResponse({ success: false, error: error.message });
        }
        return false; // Synchronous response
      }
    });
  }

  setupVideoObserver() {
    // YouTube fires this event when SPA navigation completes - most reliable signal
    window.addEventListener('yt-navigate-finish', () => {
      if (location.href.includes('/watch')) {
        this.handleCurrentVideo();
      }
    });

    // Watch for URL changes as a fallback (YouTube is a SPA)
    let lastUrl = location.href;
    new MutationObserver(() => {
      const url = location.href;
      if (url !== lastUrl) {
        lastUrl = url;
        if (url.includes('/watch')) {
          setTimeout(() => this.handleCurrentVideo(), 1000);
        }
      }
    }).observe(document, { subtree: true, childList: true });

    // Also watch for video element changes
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
              this.handleCurrentVideo();
            } else if (!isAlreadyControlled && isSameVideo) {
              // Same video but element not marked as controlled - mark it to prevent future triggers
              videoElement.setAttribute('data-speed-controlled', 'true');
            }
          }
        }
      });
    });

    this.observer.observe(document.body, {
      childList: true,
      subtree: true
    });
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
          
          console.log(`Youtube Speed Sense: User manually changed speed to ${currentSpeed}x`);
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
      return;
    }
    this.isVideoBeingProcessed = true;

    try {
      if (!this.preferences?.enabled) {
        return;
      }

      const videoId = this.extractVideoId();
      
      if (!videoId) {
        return;
      }
      
      if (videoId === this.currentVideoId) {
        return; 
      }

      this.currentVideoId = videoId; 
      this.userManuallyChangedSpeed = false;
      
      await this.waitForVideoMetadata();
      
      await this.waitForYouTubePlayer();
      
      // Add a small delay to ensure all page elements are fully loaded
      await new Promise(resolve => setTimeout(resolve, 500));
      
      const metadata = this.extractVideoMetadata();
      if (!metadata) {
        return;
      }

      const category = await this.categorizeVideo(metadata);
      
      if (category) {
        const targetSpeed = category.speed;
        console.log(`Youtube Speed Sense: Setting speed to ${targetSpeed}x for category "${category.name}"`);
        await this.setPlaybackSpeed(targetSpeed);
      } else if (typeof this.preferences.defaultSpeed === 'number') {
        console.log(`Youtube Speed Sense: No category matched, applying default speed ${this.preferences.defaultSpeed}x`);
        await this.setPlaybackSpeed(this.preferences.defaultSpeed);
      } else {
        // Mark video as controlled even when no category matches to prevent repeated processing
        const video = document.querySelector('video');
        if (video) {
          video.setAttribute('data-speed-controlled', 'true');
        }
      }
    } catch (error) {
      console.error('Youtube Speed Sense: Error in handleCurrentVideo:', error);
    } finally {
      this.isVideoBeingProcessed = false;
    }
  }

  extractVideoId() {
    const urlParams = new URLSearchParams(window.location.search);
    return urlParams.get('v');
  }

  async waitForVideoMetadata() {
    return new Promise((resolve) => {
      let attempts = 0;
      const maxAttempts = 20; // Try for 10 seconds (20 * 500ms)
      const checkMetadata = () => {
        attempts++;
        const titleElement = document.querySelector('h1.ytd-watch-metadata yt-formatted-string, .slim-video-metadata-title, #video-title, .title.ytd-video-primary-info-renderer');
        
        const titleText = titleElement?.textContent?.trim();

        if (titleText) {
          resolve();
        } else if (attempts >= maxAttempts) {
          console.error('Youtube Speed Sense: Timed out waiting for video metadata');
          resolve(); // Resolve anyway to prevent blocking
        } else {
          setTimeout(checkMetadata, 500);
        }
      };
      checkMetadata();
    });
  }

  extractVideoMetadata() {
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
      // Primary modern selectors (most likely to work)
      'ytd-expandable-video-description-body-renderer #description-text',
      'ytd-expandable-video-description-body-renderer .yt-core-attributed-string',
      'ytd-expandable-video-description-body-renderer span[dir="auto"]',
      '#description-inline-expander .yt-core-attributed-string',
      '#description-inline-expander span[dir="auto"]',
      '#description-inline-expander #description-text',
      
      // New 2024 selectors for description
      '#description-inner #description-text',
      '#description-inner .yt-core-attributed-string',
      'ytd-text-inline-expander #description-text',
      'ytd-text-inline-expander .yt-core-attributed-string',
      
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
      // Primary modern selectors
      '#channel-name a',
      '#owner #channel-name a',
      '.ytd-channel-name a',
      '#text.ytd-channel-name a',
      
      // Additional modern selectors for 2024
      'ytd-video-owner-renderer #channel-name a',
      'ytd-video-owner-renderer .ytd-channel-name a',
      '#owner-container #channel-name a',
      '#upload-info #channel-name a',
      
      // Alternative selectors
      '.slim-owner-channel-name',
      '.owner-name',
      '[href*="/channel/"]',
      '[href*="/@"]'
    ].join(', '));

    // Extract additional metadata
    const viewCountElement = document.querySelector([
      '#info-container #count .view-count',
      '.view-count',
      '#info .view-count',
      'ytd-video-view-count-renderer .view-count'
    ].join(', '));

    const durationElement = document.querySelector([
      '.ytp-time-duration',
      '.video-stream .ytp-time-duration',
      '#movie_player .ytp-time-duration'
    ].join(', '));

    // Try to extract video tags from page source or meta tags
    const metaKeywords = document.querySelector('meta[name="keywords"]');
    const metaDescription = document.querySelector('meta[name="description"]');
    
    // Extract video ID for potential API calls
    const videoId = this.extractVideoId();
    
    // Get thumbnail URL
    const thumbnailUrl = this.extractThumbnailUrl(videoId);

    const title = titleElement?.textContent?.trim() || '';
    let description = '';
    if (descriptionElement) {
      // Try different text extraction methods
      description = descriptionElement.textContent?.trim() || 
                   descriptionElement.innerText?.trim() || 
                   descriptionElement.innerHTML?.replace(/<[^>]*>/g, '').trim() || '';
    }
    
    // If still no description, try to find it in a different way
    if (!description) {
      // Try to find description in script tags or data attributes
      const scriptTags = document.querySelectorAll('script');
      for (const script of scriptTags) {
        if (script.textContent && script.textContent.includes('"description"')) {
          try {
            // Look for description in YouTube's initial data
            const match = script.textContent.match(/"description":\s*"([^"]+)"/);
            if (match && match[1]) {
              description = match[1].replace(/\\n/g, '\n').replace(/\\"/g, '"');
              break;
            }
          } catch (error) {
            // Continue searching
          }
        }
      }
    }
    const channel = channelElement?.textContent?.trim() || '';
    const url = window.location.href;
    const viewCount = viewCountElement?.textContent?.trim() || '';
    const duration = durationElement?.textContent?.trim() || '';
    
    // Only use meta keywords/description if they appear to be relevant to current video
    // Check if meta description contains the video title (indicating it's current)
    let keywords = '';
    let metaDesc = '';
    
    if (metaKeywords?.content && title) {
      const metaKeywordsContent = metaKeywords.content.toLowerCase();
      const titleWords = title.toLowerCase().split(' ').filter(word => word.length > 3);
      const hasRelevantKeywords = titleWords.some(word => metaKeywordsContent.includes(word));
      
      if (hasRelevantKeywords) {
        keywords = metaKeywords.content;
      }
    }
    
    if (metaDescription?.content && title) {
      const metaDescContent = metaDescription.content.toLowerCase();
      const titleWords = title.toLowerCase().split(' ').filter(word => word.length > 3);
      const hasRelevantDesc = titleWords.some(word => metaDescContent.includes(word));
      
      if (hasRelevantDesc) {
        metaDesc = metaDescription.content;
      }
    }
    
    if (!title) {
      console.error('Youtube Speed Sense: Could not extract video title');
      return null;
    }

    return {
      title: title,
      description: description,
      channel: channel,
      url: url,
      videoId: videoId,
      viewCount: viewCount,
      duration: duration,
      keywords: keywords,
      metaDescription: metaDesc,
      thumbnailUrl: thumbnailUrl
    };
  }

  // Helper method to extract thumbnail URL
  extractThumbnailUrl(videoId) {
    if (!videoId) return null;
    
    // Try to find thumbnail from page first
    const thumbnailElement = document.querySelector([
      'meta[property="og:image"]',
      'meta[name="twitter:image"]',
      'link[rel="image_src"]'
    ].join(', '));
    
    if (thumbnailElement) {
      return thumbnailElement.content || thumbnailElement.href;
    }
    
    // Fallback to YouTube thumbnail URL pattern
    return `https://img.youtube.com/vi/${videoId}/maxresdefault.jpg`;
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
        console.log('Youtube Speed Sense: Could not process className for element:', element.tagName);
      }
    }
    return selector;
  }

  async categorizeVideo(metadata) {
    if (!this.preferences?.categories?.length) {
      return null;
    }

    // Enhanced text for matching (built once for all categories)
    const enhancedText = this.buildEnhancedVideoText(metadata);

    // Stage 1: Direct keyword matching (fast, reliable)
    for (const category of this.preferences.categories) {
      if (!category.keywords?.length) continue;

      for (const keyword of category.keywords) {
        // Escape regex special characters so keywords like "c++" don't break the pattern
        const escapedKeyword = keyword.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const keywordRegex = new RegExp(`\\b${escapedKeyword}\\b`, 'i');

        if (keywordRegex.test(enhancedText)) {
          // Debug: Show exactly where the match was found
          console.log(`Youtube Speed Sense: ✅ Stage 1 HIT! Keyword "${keyword}" found for category "${category.name}".`);
          
          // Show which component contains the match
          const titleMatch = metadata.title && keywordRegex.test(metadata.title.toLowerCase());
          const descMatch = metadata.description && keywordRegex.test(metadata.description.toLowerCase());
          const channelMatch = metadata.channel && keywordRegex.test(metadata.channel.toLowerCase());
          const keywordsMatch = metadata.keywords && keywordRegex.test(metadata.keywords.toLowerCase());
          const metaDescMatch = metadata.metaDescription && keywordRegex.test(metadata.metaDescription.toLowerCase());
          
          const matchSources = [];
          if (titleMatch) matchSources.push('title');
          if (descMatch) matchSources.push('description');
          if (channelMatch) matchSources.push('channel');
          if (keywordsMatch) matchSources.push('meta-keywords');
          if (metaDescMatch) matchSources.push('meta-description');
          
          console.log(`Youtube Speed Sense: Match found in: ${matchSources.join(', ')}`);
          
          return category;
        }
      }
    }

    // Stage 2: OpenAI embedding similarity (intelligent, context-aware)
    // The key lives in background storage.local; ask the background whether one is set
    const keyStatus = await chrome.runtime.sendMessage({ action: 'hasApiKey' }).catch(() => null);
    if (keyStatus?.hasKey) {
      const embeddingMatch = await this.categorizeWithEmbeddings(metadata, enhancedText);
      if (embeddingMatch) {
        return embeddingMatch;
      }
    }

    return null;
  }

  // Helper method to build enhanced text for categorization
  buildEnhancedVideoText(metadata) {
    let text = `${metadata.title} ${metadata.description} ${metadata.channel}`;
    
    // Add keywords from meta tags
    if (metadata.keywords) {
      text += ` ${metadata.keywords}`;
    }
    
    // Add meta description
    if (metadata.metaDescription) {
      text += ` ${metadata.metaDescription}`;
    }
    
    return text.toLowerCase();
  }

  async categorizeWithEmbeddings(metadata, videoText) {
    try {
      // Ensure category embeddings are computed
      await this.ensureCategoryEmbeddings();
      
      // Get video embedding
      const videoEmbedding = await this.getVideoEmbedding(metadata, videoText);
      if (!videoEmbedding) {
        return null;
      }
      
      // Calculate similarities
      const similarities = this.preferences.categories.map(category => ({
        name: category.name,
        speed: category.speed,
        similarity: this.cosineSimilarity(videoEmbedding, category.embedding)
      }));
      
      // Sort by similarity and apply threshold
      similarities.sort((a, b) => b.similarity - a.similarity);
      const threshold = this.preferences.embeddingThreshold || 0.4; // Use preference or fallback to 0.4
      
      // Show all categories above threshold
      const aboveThreshold = similarities.filter(s => s.similarity >= threshold);
      if (aboveThreshold.length > 0) {
        console.log(`Youtube Speed Sense: Categories above threshold (${threshold}):`, 
          aboveThreshold.map(s => `"${s.name}": ${s.similarity.toFixed(3)}`).join(', '));
      }
      
      const bestMatch = similarities[0];
      if (bestMatch && bestMatch.similarity >= threshold) {
        if (aboveThreshold.length > 1) {
          console.log(`Youtube Speed Sense: ✅ Multiple matches found! Choosing highest: "${bestMatch.name}" (${bestMatch.similarity.toFixed(3)})`);
        } else {
          console.log(`Youtube Speed Sense: ✅ Single embedding match: "${bestMatch.name}" (${bestMatch.similarity.toFixed(3)} >= ${threshold})`);
        }
        return bestMatch;
      }
      
      return null;
    } catch (error) {
      console.error('Youtube Speed Sense: Error in embedding categorization:', error);
      return null;
    }
  }

  async ensureCategoryEmbeddings() {
    console.log('Youtube Speed Sense: Ensuring category embeddings are cached...');
    
    for (const category of this.preferences.categories) {
      if (!category.embedding) {
        console.log(`Youtube Speed Sense: Generating embedding for category "${category.name}"...`);
        const categoryText = this.buildCategoryText(category);
        category.embedding = await this.getEmbedding(categoryText);
        
        if (category.embedding) {
          console.log(`Youtube Speed Sense: ✅ Generated embedding for "${category.name}"`);
        } else {
          console.log(`Youtube Speed Sense: ❌ Failed to generate embedding for "${category.name}"`);
        }
      }
    }
  }

  buildCategoryText(category) {
    const parts = [
      `Category: ${category.name}`,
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
    console.log(`Youtube Speed Sense: Embedding text breakdown:`, {
      titleLength: metadata.title ? metadata.title.length : 0,
      channelLength: metadata.channel ? metadata.channel.length : 0,
      descriptionLength: descriptionText.length,
      totalLength: videoDescription.length,
      title: metadata.title,
      channel: metadata.channel,
      descriptionPreview: descriptionText.substring(0, 100) + (descriptionText.length > 100 ? '...' : '')
    });
    
    console.log(`Youtube Speed Sense: Generating embedding for video: "${metadata.title.substring(0, 50)}..." (${videoDescription.length} chars total)`);
    return await this.getEmbedding(videoDescription);
  }

  async getEmbedding(text) {
    // Requests are proxied through the background service worker so the
    // API key never enters the page context
    try {
      const response = await chrome.runtime.sendMessage({ action: 'getEmbedding', text });
      if (response?.success) {
        return response.embedding;
      }
      console.error('Youtube Speed Sense: OpenAI embedding request failed:', response?.error);
      return null;
    } catch (error) {
      console.error('Youtube Speed Sense: OpenAI embedding request failed:', error);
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
      console.log(`Youtube Speed Sense: (calculateCategoryScore) Keyword matches:`, {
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
    if (this.userManuallyChangedSpeed) {
      console.log(`Youtube Speed Sense: User manually changed speed recently, skipping auto-adjustment to ${speed}x`);
      return;
    }

    const video = document.querySelector('video');
    if (!video) {
      console.error('Youtube Speed Sense: No video element found');
      return;
    }

    // Check if speed is already set (within tolerance)
    if (Math.abs(video.playbackRate - speed) < 0.05) {
      return;
    }

    try {
      // Method 1: Direct API (most reliable)
      const success = await this.setSpeedViaYouTubeAPI(speed);
      if (success) {
        this.lastAutoSpeed = speed;
        video.setAttribute('data-speed-controlled', 'true');
        video.setAttribute('data-speed-controlled-recent', 'true');
        setTimeout(() => video.removeAttribute('data-speed-controlled-recent'), 1000);
        return;
      }

      // Method 2: UI interaction (fallback)
      const uiSuccess = await this.setSpeedViaUIInteraction(speed);
      if (uiSuccess) {
        this.lastAutoSpeed = speed;
        video.setAttribute('data-speed-controlled', 'true');
        video.setAttribute('data-speed-controlled-recent', 'true');
        setTimeout(() => video.removeAttribute('data-speed-controlled-recent'), 1000);
        return;
      }

      // Method 3: Keyboard shortcuts (fallback)
      const keyboardSuccess = await this.setSpeedViaKeyboardShortcuts(speed);
      if (keyboardSuccess) {
        this.lastAutoSpeed = speed;
        video.setAttribute('data-speed-controlled', 'true');
        video.setAttribute('data-speed-controlled-recent', 'true');
        setTimeout(() => video.removeAttribute('data-speed-controlled-recent'), 1000);
        return;
      }

      // Method 4: Direct video element manipulation (last resort)
      video.playbackRate = speed;
      this.lastAutoSpeed = speed;
      video.setAttribute('data-speed-controlled', 'true');
      video.setAttribute('data-speed-controlled-recent', 'true');
      setTimeout(() => video.removeAttribute('data-speed-controlled-recent'), 1000);
      
      // Try to sync UI after a delay
      setTimeout(() => {
        this.syncYouTubeUI(speed);
      }, 500);

    } catch (error) {
      console.error('Youtube Speed Sense: Error setting playback speed:', error);
    }
  }

  setSpeedViaYouTubeAPI(speed) {
    try {
      const player = document.querySelector('#movie_player');
      if (player && typeof player.setPlaybackRate === 'function') {
        player.setPlaybackRate(speed);
        
        // Verify the speed was actually set
        const video = document.querySelector('video');
        if (video && Math.abs(video.playbackRate - speed) < 0.1) {
          return true;
        }
      }
      return false;
    } catch (error) {
      console.error('Youtube Speed Sense: YouTube API method failed:', error);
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
    return new Promise((resolve) => {
      let attempts = 0;
      const maxAttempts = 20; // Try for 10 seconds (20 * 500ms, as player should be quicker than metadata)
      const checkPlayer = () => {
        attempts++;
        const videoElement = document.querySelector('video');
        // Check for common YouTube player API objects
        const hasPlayerAPI = window.yt?.player || window.YT?.Player || window.ytplayer?.config || document.getElementById('movie_player');
        
        if (videoElement && hasPlayerAPI) {
          resolve();
        } else if (attempts >= maxAttempts) {
          console.error('Youtube Speed Sense: Timed out waiting for YouTube player (video element or player API not found after 10s).');
          if (!videoElement) console.log('Youtube Speed Sense: waitForYouTubePlayer - video element still not found.');
          if (!hasPlayerAPI) console.log('Youtube Speed Sense: waitForYouTubePlayer - player API still not found.');
          resolve(); // Resolve anyway to prevent blocking, subsequent steps might handle the failure.
        } else {
          // console.log(`Youtube Speed Sense: Player attempt ${attempts} failed. Video: ${!!videoElement}, API: ${!!hasPlayerAPI}`);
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
      
      console.log(`Youtube Speed Sense: Keyboard shortcuts debug:`, {
        currentSpeed,
        targetSpeed,
        currentIndex,
        targetIndex,
        speedDiff,
        videoElement: !!video,
        videoPlaybackRate: video.playbackRate,
        standardSpeeds
      });
      
      // Double-check: Let's also verify what YouTube's UI shows
      const speedDisplay = document.querySelector('.ytp-settings-button')?.getAttribute('aria-label') || 
                          document.querySelector('.ytp-menuitem[aria-checked="true"]')?.textContent ||
                          'unknown';
      
      // If either speed is not in standard speeds, fall back to step calculation
      if (currentIndex === -1 || targetIndex === -1) {
        const steps = Math.round(Math.abs(speedDiff) / 0.25);
        const isIncrease = speedDiff > 0;
        return await this.simulateKeyboardSteps(steps, isIncrease, video, targetSpeed);
      }

      // Calculate exact steps needed
      const steps = Math.abs(targetIndex - currentIndex);
      const isIncrease = targetIndex > currentIndex;

      if (steps === 0) return true;

      return await this.simulateKeyboardSteps(steps, isIncrease, video, targetSpeed);
      
    } catch (error) {
      console.log('Keyboard shortcut method failed:', error);
      return false;
    }
  }

  async simulateKeyboardSteps(steps, isIncrease, video, targetSpeed) {
    try {
      // Focus the video element first
      video.focus();

      // Simulate the appropriate number of key presses
      for (let i = 0; i < steps; i++) {
        // Use the correct YouTube keyboard shortcuts: '>' for increase, '<' for decrease
        const key = isIncrease ? '>' : '<';
        const code = isIncrease ? 'Period' : 'Comma';
        const keyCode = isIncrease ? 190 : 188;
        
        // Create a single, clean keyboard event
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
        
        // Dispatch to document only (most reliable for YouTube)
        document.dispatchEvent(event);
        
        // Wait for YouTube to process the keystroke
        await new Promise(resolve => setTimeout(resolve, 200));
      }

      // Wait a bit for final changes to take effect
      await new Promise(resolve => setTimeout(resolve, 100));

      const finalSpeed = video.playbackRate;
      console.log(`Youtube Speed Sense: Final speed after keyboard simulation: ${finalSpeed}x`);

      // Only report success if we actually reached the target speed,
      // otherwise the direct playbackRate fallback never runs
      return typeof targetSpeed === 'number'
        ? Math.abs(finalSpeed - targetSpeed) < 0.05
        : true;

    } catch (error) {
      console.log('Keyboard step simulation failed:', error);
      return false;
    }
  }

  async setSpeedViaUIInteraction(targetSpeed) {
    try {
      // Find and click the settings button
      const settingsButton = document.querySelector('.ytp-settings-button') || 
                            document.querySelector('[aria-label*="Settings"]') ||
                            document.querySelector('[title*="Settings"]');
      
      if (!settingsButton) {
        return false;
      }

      settingsButton.click();
      await new Promise(resolve => setTimeout(resolve, 300));

      // Find and click the playback speed option
      const speedOption = Array.from(document.querySelectorAll('.ytp-menuitem')).find(item => 
        item.textContent?.toLowerCase().includes('playback speed') ||
        item.textContent?.toLowerCase().includes('speed')
      );

      if (!speedOption) {
        return false;
      }

      speedOption.click();
      await new Promise(resolve => setTimeout(resolve, 300));

      // Find and click the target speed (YouTube labels 1x as "Normal")
      const speedItems = document.querySelectorAll('.ytp-menuitem');
      let targetSpeedItem = null;

      for (const item of speedItems) {
        const text = item.textContent?.trim();
        if (!text) continue;
        const isNormal = targetSpeed === 1 && text.toLowerCase() === 'normal';
        const isExactMatch = parseFloat(text) === targetSpeed;
        if (isNormal || isExactMatch) {
          targetSpeedItem = item;
          break;
        }
      }

      if (!targetSpeedItem) {
        return false;
      }

      targetSpeedItem.click();
      await new Promise(resolve => setTimeout(resolve, 200));

      // Verify the speed was actually changed
      const video = document.querySelector('video');
      const newSpeed = video.playbackRate;
      if (Math.abs(newSpeed - targetSpeed) < 0.1) {
        
        // Close the settings menu by clicking the settings button again or pressing Escape
        try {
          // Method 1: Try clicking settings button again to close menu
          const settingsButtonToClose = document.querySelector('.ytp-settings-button') || 
                                       document.querySelector('[aria-label*="Settings"]') ||
                                       document.querySelector('[title*="Settings"]');
          if (settingsButtonToClose) {
            settingsButtonToClose.click();
          } else {
            // Method 2: Press Escape key to close menu
            document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', keyCode: 27 }));
          }
        } catch (closeError) {
          // Menu closing failed, but speed was set successfully
        }
        
        return true;
      }

      return false;
    } catch (error) {
      console.error('Youtube Speed Sense: UI interaction method failed:', error);
      return false;
    }
  }
}

// Initialize the controller when the page loads
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', () => {
    window.youtubeSpeedController = new YouTubeSpeedController();
  });
} else {
  window.youtubeSpeedController = new YouTubeSpeedController();
} 

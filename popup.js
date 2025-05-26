// Popup JavaScript for Youtube Speed Sense

class PopupController {
  constructor() {
    this.preferences = null;
    this.init();
  }

  async init() {
    await this.loadPreferences();
    this.setupEventListeners();
    this.renderUI();
    this.loadCurrentVideoInfo();
  }

  async loadPreferences() {
    try {
      const response = await chrome.runtime.sendMessage({ action: 'getPreferences' });
      this.preferences = response.preferences || await this.getDefaultPreferences();
    } catch (error) {
      console.error('Failed to load preferences:', error);
      this.preferences = await this.getDefaultPreferences();
    }
  }

  async getDefaultPreferences() {
    try {
      const response = await chrome.runtime.sendMessage({ action: 'getDefaultPreferences' });
      return response.preferences || {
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
        enabled: true,
        openaiApiKey: "",
        embeddingThreshold: 0.4
      };
    } catch (error) {
      return {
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
        enabled: true,
        openaiApiKey: "",
        embeddingThreshold: 0.4
      };
    }
  }

  setupEventListeners() {
    // OpenAI API Key input
    const apiKeyInput = document.getElementById('openaiApiKey');
    apiKeyInput.addEventListener('input', (e) => {
      this.preferences.openaiApiKey = e.target.value.trim();
      this.validateApiKey(e.target.value.trim());
    });

    // Add category button
    document.getElementById('addCategoryBtn').addEventListener('click', () => {
      this.addNewCategory();
    });

    // Save button
    document.getElementById('saveBtn').addEventListener('click', () => {
      this.savePreferences();
    });

    // Reset button
    document.getElementById('resetBtn').addEventListener('click', () => {
      this.resetPreferences();
    });

    // Default speed input
    document.getElementById('defaultSpeedInput').addEventListener('change', (e) => {
      const value = parseFloat(e.target.value);
      if (value >= 0.25 && value <= 3) {
        this.preferences.defaultSpeed = value;
      } else {
        e.target.value = this.preferences.defaultSpeed;
      }
    });

    // Embedding threshold input
    document.getElementById('embeddingThresholdInput').addEventListener('change', (e) => {
      const value = parseFloat(e.target.value);
      if (value >= 0.1 && value <= 1.0) {
        this.preferences.embeddingThreshold = value;
      } else {
        e.target.value = this.preferences.embeddingThreshold || 0.4;
      }
    });

    // Refresh current video button
    document.getElementById('refreshVideoBtn').addEventListener('click', () => {
      this.loadCurrentVideoInfo();
    });
  }

  validateApiKey(apiKey) {
    const apiStatus = document.getElementById('apiStatus');
    
    if (!apiKey) {
      apiStatus.style.display = 'none';
      return;
    }

    // Debug logging
    console.log('API Key Validation Debug:', {
      key: apiKey,
      length: apiKey.length,
      startsWithSk: apiKey.startsWith('sk-'),
      afterSk: apiKey.substring(3),
      afterSkLength: apiKey.substring(3).length
    });

    // Basic validation for OpenAI API key format
    // Modern OpenAI keys: sk-proj-... or sk-... with various characters including hyphens and underscores
    const isValidFormat = /^sk-[a-zA-Z0-9\-_]{20,}/.test(apiKey);
    
    console.log('Validation result:', isValidFormat);
    
    if (isValidFormat) {
      apiStatus.textContent = '✓ API key format looks valid';
      apiStatus.className = 'api-status valid';
      apiStatus.style.display = 'block';
    } else {
      apiStatus.textContent = '⚠ Invalid API key format. Should start with "sk-" followed by at least 20 characters';
      apiStatus.className = 'api-status invalid';
      apiStatus.style.display = 'block';
    }
  }

  renderUI() {
    this.renderCategories();
    this.updateDefaultSpeed();
    this.updateEmbeddingThreshold();
    this.updateApiKey();
  }

  updateApiKey() {
    const apiKeyInput = document.getElementById('openaiApiKey');
    apiKeyInput.value = this.preferences.openaiApiKey || '';
    this.validateApiKey(this.preferences.openaiApiKey || '');
  }

  renderCategories() {
    const container = document.getElementById('categoriesList');
    container.innerHTML = '';

    if (!this.preferences.categories || this.preferences.categories.length === 0) {
      container.innerHTML = `
        <div class="empty-state">
          <p>No categories configured yet.</p>
          <p>Click "Add Category" to create your first category.</p>
        </div>
      `;
      return;
    }

    this.preferences.categories.forEach((category, index) => {
      const categoryElement = this.createCategoryElement(category, index);
      container.appendChild(categoryElement);
    });
  }

  createCategoryElement(category, index) {
    const div = document.createElement('div');
    div.className = 'category-item';
    
    div.innerHTML = `
      <div class="category-header">
        <input type="text" class="category-name-input" value="${this.escapeHtml(category.name)}" 
               placeholder="Category name" data-index="${index}" data-field="name">
        <div class="category-actions">
          <button class="btn-small btn-danger" data-index="${index}" data-action="delete">Delete</button>
        </div>
      </div>
      <div class="category-details">
        <div class="form-group">
          <label>Keywords (comma-separated):</label>
          <textarea class="keywords-input" placeholder="tutorial, lesson, learn, education" 
                    data-index="${index}" data-field="keywords">${category.keywords.join(', ')}</textarea>
          <div class="keywords-help">Enter keywords that identify this category. Videos containing these words will use this speed.</div>
        </div>
        <div class="form-group">
          <label>Description:</label>
          <input type="text" class="description-input" placeholder="Brief description of this category" 
                 value="${this.escapeHtml(category.description)}" data-index="${index}" data-field="description">
        </div>
        <div class="form-group">
          <div class="speed-row">
            <label>Playback Speed:</label>
            <input type="number" class="speed-input" min="0.25" max="3" step="0.25" 
                   value="${category.speed}" data-index="${index}" data-field="speed">
            <span style="font-size: 12px; color: #6c757d;">x</span>
          </div>
        </div>
      </div>
    `;

    // Add event listeners for this category
    this.setupCategoryEventListeners(div, index);

    return div;
  }

  setupCategoryEventListeners(categoryElement, index) {
    // Name input
    const nameInput = categoryElement.querySelector('[data-field="name"]');
    nameInput.addEventListener('input', (e) => {
      this.preferences.categories[index].name = e.target.value.trim();
    });

    // Keywords textarea
    const keywordsInput = categoryElement.querySelector('[data-field="keywords"]');
    keywordsInput.addEventListener('input', (e) => {
      const keywords = e.target.value
        .split(',')
        .map(k => k.trim())
        .filter(k => k.length > 0);
      this.preferences.categories[index].keywords = keywords;
    });

    // Description input
    const descriptionInput = categoryElement.querySelector('[data-field="description"]');
    descriptionInput.addEventListener('input', (e) => {
      this.preferences.categories[index].description = e.target.value.trim();
    });

    // Speed input
    const speedInput = categoryElement.querySelector('[data-field="speed"]');
    speedInput.addEventListener('change', (e) => {
      const value = parseFloat(e.target.value);
      if (value >= 0.25 && value <= 3) {
        this.preferences.categories[index].speed = value;
      } else {
        e.target.value = this.preferences.categories[index].speed;
        this.showStatus('Speed must be between 0.25x and 3.0x', 'error');
      }
    });

    // Delete button
    const deleteBtn = categoryElement.querySelector('[data-action="delete"]');
    deleteBtn.addEventListener('click', () => {
      this.deleteCategory(index);
    });
  }

  addNewCategory() {
    const newCategory = {
      name: "New Category",
      keywords: [],
      speed: 1.0,
      description: "New category description"
    };

    this.preferences.categories.push(newCategory);
    this.renderCategories();
    
    // Focus on the new category's name input
    setTimeout(() => {
      const newCategoryElement = document.querySelector(`[data-index="${this.preferences.categories.length - 1}"][data-field="name"]`);
      if (newCategoryElement) {
        newCategoryElement.focus();
        newCategoryElement.select();
      }
    }, 100);
  }

  deleteCategory(index) {
    const category = this.preferences.categories[index];
    if (confirm(`Are you sure you want to delete the "${category.name}" category?`)) {
      this.preferences.categories.splice(index, 1);
      this.renderCategories();
      this.showStatus(`Category "${category.name}" deleted`, 'success');
    }
  }

  updateDefaultSpeed() {
    document.getElementById('defaultSpeedInput').value = this.preferences.defaultSpeed;
  }

  updateEmbeddingThreshold() {
    document.getElementById('embeddingThresholdInput').value = this.preferences.embeddingThreshold || 0.4;
  }

  validatePreferences() {
    const errors = [];

    // Check for empty category names
    this.preferences.categories.forEach((category, index) => {
      if (!category.name || category.name.trim() === '') {
        errors.push(`Category ${index + 1} needs a name`);
      }
      
      if (!category.keywords || category.keywords.length === 0) {
        errors.push(`Category "${category.name}" needs at least one keyword`);
      }
      
      if (category.speed < 0.25 || category.speed > 3) {
        errors.push(`Category "${category.name}" speed must be between 0.25x and 3.0x`);
      }
    });

    // Check for duplicate category names
    const names = this.preferences.categories.map(c => c.name.toLowerCase());
    const duplicates = names.filter((name, index) => names.indexOf(name) !== index);
    if (duplicates.length > 0) {
      errors.push(`Duplicate category names found: ${duplicates.join(', ')}`);
    }

    // Validate API key format if provided
    if (this.preferences.openaiApiKey && !/^sk-[a-zA-Z0-9\-_]{20,}/.test(this.preferences.openaiApiKey)) {
      errors.push('OpenAI API key format is invalid');
    }

    return errors;
  }

  async savePreferences() {
    // Validate before saving
    const errors = this.validatePreferences();
    if (errors.length > 0) {
      this.showStatus(`Please fix these issues: ${errors.join('; ')}`, 'error');
      return;
    }

    try {
      const response = await chrome.runtime.sendMessage({
        action: 'savePreferences',
        preferences: this.preferences
      });

      if (response.success) {
        this.showStatus('Settings saved successfully!', 'success');
        
        // Notify content scripts to reload preferences
        try {
          const tabs = await chrome.tabs.query({ url: '*://*.youtube.com/*' });
          for (const tab of tabs) {
            chrome.tabs.sendMessage(tab.id, { action: 'reloadPreferences' }).catch(() => {
              // Ignore errors for tabs that don't have the content script
            });
          }
        } catch (error) {
          console.log('Could not notify content scripts:', error);
        }
      } else {
        this.showStatus('Failed to save settings: ' + response.error, 'error');
      }
    } catch (error) {
      this.showStatus('Failed to save settings: ' + error.message, 'error');
    }
  }

  async resetPreferences() {
    if (!confirm('Are you sure you want to reset all settings to defaults? This will delete all your custom categories and API key.')) {
      return;
    }

    try {
      const response = await chrome.runtime.sendMessage({ action: 'resetPreferences' });
      
      if (response.success) {
        await this.loadPreferences();
        this.renderUI();
        this.showStatus('Settings reset to defaults!', 'success');
      } else {
        this.showStatus('Failed to reset settings: ' + response.error, 'error');
      }
    } catch (error) {
      this.showStatus('Failed to reset settings: ' + error.message, 'error');
    }
  }

  showStatus(message, type) {
    const statusDiv = document.getElementById('statusMessage');
    statusDiv.textContent = message;
    statusDiv.className = `status-message status-${type}`;
    statusDiv.style.display = 'block';

    // Hide after 4 seconds for errors, 3 seconds for success
    const timeout = type === 'error' ? 4000 : 3000;
    setTimeout(() => {
      statusDiv.style.display = 'none';
    }, timeout);
  }

  escapeHtml(text) {
    const div = document.createElement('div');
    div.textContent = text || '';
    return div.innerHTML;
  }

  async loadCurrentVideoInfo() {
    const videoInfoContainer = document.getElementById('currentVideoInfo');
    
    try {
      // Show loading state
      videoInfoContainer.innerHTML = '<div class="video-loading">Loading current video information...</div>';
      
      // Get the active tab
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      
      if (!tab || !tab.url || !tab.url.includes('youtube.com/watch')) {
        videoInfoContainer.innerHTML = '<div class="video-error">Please navigate to a YouTube video page</div>';
        return;
      }

      // Send message to content script to get current video metadata
      const response = await chrome.tabs.sendMessage(tab.id, { action: 'getCurrentVideoMetadata' });
      
      if (response && response.success && response.metadata) {
        this.displayVideoInfo(response.metadata);
      } else {
        videoInfoContainer.innerHTML = '<div class="video-error">Unable to extract video information. Try refreshing the page.</div>';
      }
    } catch (error) {
      console.error('Error loading current video info:', error);
      videoInfoContainer.innerHTML = '<div class="video-error">Error loading video information. Make sure you\'re on a YouTube video page.</div>';
    }
  }

  displayVideoInfo(metadata) {
    const videoInfoContainer = document.getElementById('currentVideoInfo');
    
    const title = metadata.title || 'Unknown Title';
    const channel = metadata.channel || 'Unknown Channel';
    const description = metadata.description || 'No description available';
    
    // Truncate description to first 300 characters for display
    const truncatedDescription = description.length > 300 
      ? description.substring(0, 300) + '...' 
      : description;
    
    videoInfoContainer.innerHTML = `
      <div class="video-title">${this.escapeHtml(title)}</div>
      <div class="video-channel">by ${this.escapeHtml(channel)}</div>
      <div class="video-description">${this.escapeHtml(truncatedDescription)}</div>
    `;
  }
}

// Initialize when DOM is loaded
document.addEventListener('DOMContentLoaded', () => {
  new PopupController();
}); 
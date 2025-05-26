// Background Service Worker for YouTube Speed Controller

chrome.runtime.onInstalled.addListener(async (details) => {
  if (details.reason === 'install') {
    console.log('YouTube Speed Controller installed');
    
    // Load default preferences on first install
    try {
      const response = await fetch(chrome.runtime.getURL('preferences.json'));
      const defaultPreferences = await response.json();
      await chrome.storage.sync.set({ preferences: defaultPreferences });
      console.log('Default preferences loaded');
    } catch (error) {
      console.error('Failed to load default preferences:', error);
    }
  }
});

// Handle messages from content script or popup
chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
  switch (request.action) {
    case 'getPreferences':
      chrome.storage.sync.get(['preferences']).then(sendResponse);
      return true; // Will respond asynchronously
      
    case 'getDefaultPreferences':
      // Load default preferences and return them
      fetch(chrome.runtime.getURL('preferences.json'))
        .then(response => response.json())
        .then(defaultPreferences => {
          sendResponse({ preferences: defaultPreferences });
        })
        .catch((error) => {
          console.error('Failed to load default preferences:', error);
          sendResponse({ error: error.message });
        });
      return true; // Will respond asynchronously
      
    case 'savePreferences':
      chrome.storage.sync.set({ preferences: request.preferences }).then(() => {
        sendResponse({ success: true });
      }).catch((error) => {
        sendResponse({ success: false, error: error.message });
      });
      return true; // Will respond asynchronously
      
    case 'resetPreferences':
      fetch(chrome.runtime.getURL('preferences.json'))
        .then(response => response.json())
        .then(defaultPreferences => {
          return chrome.storage.sync.set({ preferences: defaultPreferences });
        })
        .then(() => {
          sendResponse({ success: true });
        })
        .catch((error) => {
          sendResponse({ success: false, error: error.message });
        });
      return true; // Will respond asynchronously
  }
});

// Optional: Add context menu for quick access
chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.create({
    id: 'youtube-speed-controller',
    title: 'Configure YouTube Speed Controller',
    contexts: ['page'],
    documentUrlPatterns: ['*://*.youtube.com/*']
  });
});

chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (info.menuItemId === 'youtube-speed-controller') {
    chrome.action.openPopup();
  }
}); 
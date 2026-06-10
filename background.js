// Background Service Worker for Youtube Speed Sense

chrome.runtime.onInstalled.addListener(async (details) => {
  if (details.reason === 'install') {
    console.log('Youtube Speed Sense installed');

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

  if (details.reason === 'update') {
    // Migrate the API key out of synced preferences: secrets must not sync
    // through the user's Google account, so it now lives in storage.local
    try {
      const { preferences } = await chrome.storage.sync.get(['preferences']);
      if (preferences && preferences.openaiApiKey) {
        const { openaiApiKey } = await chrome.storage.local.get(['openaiApiKey']);
        if (!openaiApiKey) {
          await chrome.storage.local.set({ openaiApiKey: preferences.openaiApiKey });
        }
        delete preferences.openaiApiKey;
        await chrome.storage.sync.set({ preferences });
        console.log('Migrated OpenAI API key from synced preferences to local storage');
      }
    } catch (error) {
      console.error('API key migration failed:', error);
    }
  }

  // Recreate the context menu on every install/update (removeAll avoids duplicate-id errors)
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({
      id: 'youtube-speed-controller',
      title: 'Configure Youtube Speed Sense',
      contexts: ['page'],
      documentUrlPatterns: ['*://*.youtube.com/*']
    });
  });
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
          return Promise.all([
            chrome.storage.sync.set({ preferences: defaultPreferences }),
            chrome.storage.local.remove('openaiApiKey')
          ]);
        })
        .then(() => {
          sendResponse({ success: true });
        })
        .catch((error) => {
          sendResponse({ success: false, error: error.message });
        });
      return true; // Will respond asynchronously

    case 'saveApiKey':
      chrome.storage.local.set({ openaiApiKey: request.apiKey || '' }).then(() => {
        sendResponse({ success: true });
      }).catch((error) => {
        sendResponse({ success: false, error: error.message });
      });
      return true; // Will respond asynchronously

    case 'getApiKey':
      chrome.storage.local.get(['openaiApiKey']).then(({ openaiApiKey }) => {
        sendResponse({ apiKey: openaiApiKey || '' });
      });
      return true; // Will respond asynchronously

    case 'hasApiKey':
      chrome.storage.local.get(['openaiApiKey']).then(({ openaiApiKey }) => {
        sendResponse({ hasKey: !!openaiApiKey });
      });
      return true; // Will respond asynchronously

    case 'getEmbedding':
      // Proxy OpenAI requests through the service worker so the API key
      // never enters the page context on youtube.com
      (async () => {
        try {
          const { openaiApiKey } = await chrome.storage.local.get(['openaiApiKey']);
          if (!openaiApiKey) {
            sendResponse({ success: false, error: 'No OpenAI API key configured' });
            return;
          }

          const hasPermission = await chrome.permissions.contains({
            origins: ['https://api.openai.com/*']
          });
          if (!hasPermission) {
            sendResponse({ success: false, error: 'OpenAI access not granted - open the extension popup and click "Save Settings" to grant it' });
            return;
          }

          const response = await fetch('https://api.openai.com/v1/embeddings', {
            method: 'POST',
            headers: {
              'Authorization': `Bearer ${openaiApiKey}`,
              'Content-Type': 'application/json'
            },
            body: JSON.stringify({
              input: request.text,
              model: 'text-embedding-3-small'
            })
          });

          if (!response.ok) {
            const errorData = await response.json().catch(() => ({}));
            throw new Error(`OpenAI API error: ${response.status} - ${errorData.error?.message || response.statusText}`);
          }

          const data = await response.json();
          sendResponse({ success: true, embedding: data.data[0].embedding });
        } catch (error) {
          sendResponse({ success: false, error: error.message });
        }
      })();
      return true; // Will respond asynchronously
  }
});

chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (info.menuItemId === 'youtube-speed-controller') {
    // openPopup can reject (e.g. window not focused); fall back to nothing rather than crash
    Promise.resolve(chrome.action.openPopup()).catch((error) => {
      console.log('Could not open popup from context menu:', error?.message || error);
    });
  }
}); 
# Youtube Speed Sense

A Chrome extension that automatically adjusts YouTube video playback speed based on content categories using intelligent keyword matching.

## Features

- 🎯 **Automatic Speed Control**: Automatically sets playback speed based on video content
- 📝 **Category-Based Matching**: Uses keyword matching to categorize videos
- 🤖 **AI Enhancement (Optional)**: OpenAI integration for intelligent categorization beyond keywords
- 📊 **YouTube API Integration (Optional)**: Access to official video categories and metadata
- ⚙️ **Customizable Settings**: Configure categories and speeds through an intuitive popup interface
- 🔄 **Real-time Updates**: Changes apply immediately without page refresh
- 💾 **Persistent Storage**: Settings sync across devices using Chrome storage
- 🎨 **Modern UI**: Clean, responsive interface for easy configuration

## API Integrations (Optional)

### OpenAI API (Recommended for Enhanced Accuracy)
- **Cost**: Pay-per-use, typically $0.0001 per video (very affordable)
- **Setup**: Simple - just get an API key from OpenAI
- **Benefit**: Dramatically improves categorization accuracy using AI embeddings
- **Usage**: Automatically categorizes videos that don't match your keywords

### YouTube Data API v3 (Advanced Users Only)
- **Cost**: 10,000 free lookups/day, then $0.10 per 100 additional lookups
- **Setup**: Complex - requires Google Cloud Console setup
- **Benefit**: Access to YouTube's official video categories and tags
- **Usage**: Provides additional metadata for categorization

**Recommendation**: Start with just keyword matching, add OpenAI API if you want better accuracy. The YouTube API is only needed for very specific use cases.

## Default Categories

The extension comes with pre-configured categories:

- **Video Essays** (2.0x speed): Analysis, deep dives, educational content
- **Tutorials** (1.25x speed): How-to guides, step-by-step instructions
- **Music** (1.0x speed): Songs, albums, concerts (normal speed)
- **Podcasts** (1.5x speed): Interviews, discussions, conversations

## Installation

### From Source (Development)

1. **Download the Extension**
   ```bash
   git clone <repository-url>
   cd youtubeextension
   ```

2. **Load in Chrome**
   - Open Chrome and navigate to `chrome://extensions/`
   - Enable "Developer mode" (toggle in top right)
   - Click "Load unpacked"
   - Select the extension folder

3. **Verify Installation**
   - You should see the "Youtube Speed Sense" extension in your extensions list
   - The extension icon should appear in your Chrome toolbar

### From Chrome Web Store (Coming Soon)

The extension will be available on the Chrome Web Store once published.

## Usage

### Basic Usage

1. **Navigate to YouTube**: Go to any YouTube video
2. **Automatic Detection**: The extension automatically analyzes the video title, description, and channel
3. **Speed Adjustment**: Playback speed is set based on the best matching category
4. **Visual Feedback**: Check the browser console for speed change notifications

### Configuration

1. **Open Settings**: Click the extension icon in your Chrome toolbar
2. **Toggle Extension**: Use the switch to enable/disable the extension
3. **Adjust Speeds**: Modify the playback speed for each category (0.25x to 3.0x)
4. **Set Default Speed**: Configure the fallback speed for unmatched videos
5. **Save Changes**: Click "Save Settings" to apply your changes

### Advanced Features

- **Real-time Updates**: Changes apply to currently playing videos immediately
- **Reset to Defaults**: Use the "Reset to Defaults" button to restore original settings
- **Category Matching**: The extension uses intelligent keyword matching with configurable thresholds

## How It Works

### Category Matching Algorithm

1. **Content Extraction**: Extracts video title, description, and channel name
2. **Keyword Analysis**: Compares content against category keywords
3. **Scoring System**: Calculates match scores based on keyword presence and length
4. **Best Match Selection**: Selects the category with the highest score above threshold
5. **Speed Application**: Sets the playback speed for the matched category

### Technical Implementation

- **Content Script**: Monitors YouTube pages and handles speed changes
- **Background Service Worker**: Manages extension lifecycle and storage
- **Popup Interface**: Provides user-friendly configuration options
- **Chrome Storage API**: Syncs settings across devices

## File Structure

```
youtubeextension/
├── manifest.json          # Extension configuration
├── content.js            # Main content script for YouTube
├── background.js         # Background service worker
├── popup.html           # Settings popup interface
├── popup.js             # Popup functionality
├── preferences.json     # Default category settings
└── README.md           # This file
```

## Customization

### Adding New Categories

1. Open the extension popup
2. Currently, categories are managed through the preferences.json file
3. Future versions will include an interface to add/remove categories

### Modifying Keywords

Edit the `preferences.json` file to add or modify keywords for existing categories:

```json
{
  "name": "Custom Category",
  "keywords": ["keyword1", "keyword2", "phrase with spaces"],
  "speed": 1.5,
  "description": "Description of when to use this speed"
}
```

### Speed Ranges

- **Minimum Speed**: 0.25x (quarter speed)
- **Maximum Speed**: 3.0x (triple speed)
- **Increment**: 0.25x steps
- **Default**: 1.0x (normal speed)

## Troubleshooting

### Extension Not Working

1. **Check Extension Status**: Ensure the extension is enabled in `chrome://extensions/`
2. **Verify Permissions**: Make sure the extension has access to YouTube
3. **Reload Page**: Refresh the YouTube page after installation
4. **Check Console**: Look for error messages in the browser console (F12)

### Speed Not Changing

1. **Check Settings**: Verify the extension is enabled in the popup
2. **Category Matching**: Ensure video content matches configured keywords
3. **Default Speed**: Check if the default speed is being applied
4. **Browser Compatibility**: Ensure you're using a supported Chrome version

### Settings Not Saving

1. **Storage Permissions**: Verify the extension has storage permissions
2. **Sync Issues**: Try disabling and re-enabling Chrome sync
3. **Reset Settings**: Use the "Reset to Defaults" button

## Privacy & Permissions

### Required Permissions

- **Storage**: Save and sync user preferences
- **Active Tab**: Access current YouTube tab
- **Host Permissions**: Access YouTube.com content

### Data Handling

- **Local Processing**: All video analysis happens locally in your browser
- **No External Requests**: No video data is sent to external servers
- **Chrome Sync**: Settings sync through Chrome's built-in sync service

## Contributing

### Development Setup

1. Clone the repository
2. Make your changes
3. Test thoroughly on various YouTube videos
4. Submit a pull request

### Reporting Issues

Please report bugs or feature requests through the GitHub issues page.

## Future Enhancements

- 🤖 **AI Embeddings**: Integration with actual LLM embeddings for better categorization
- ➕ **Custom Categories**: Interface to add/remove categories
- 📊 **Analytics**: Track speed usage and category accuracy
- 🎛️ **Advanced Settings**: Fine-tune matching thresholds and algorithms
- 🌐 **Multi-language**: Support for non-English content
- 📱 **Mobile Support**: Extension for mobile browsers

## License

This project is licensed under the MIT License - see the LICENSE file for details.

## Version History

- **v1.0.0**: Initial release with basic category matching and speed control 
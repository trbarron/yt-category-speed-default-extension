# Privacy Policy for YouTube Speed Sense

**Last Updated: June 10, 2026**

## Overview

YouTube Speed Sense ("we," "our," or "the extension") is a browser extension that intelligently adjusts YouTube playback speed based on video content using AI-powered categorization. This Privacy Policy explains how we collect, use, and protect your information when you use our extension.

## Information We Collect

### Data Collected Locally
- **User Preferences**: Speed settings, category configurations, and embedding threshold preferences
- **API Keys**: Your OpenAI API key (stored locally in your browser only)
- **Video Metadata**: Title, description, channel name, and other publicly available video information from YouTube pages you visit

### Data We Do NOT Collect
- **Personal Information**: We do not collect names, email addresses, or other personal identifiers
- **Browsing History**: We do not track or store your browsing history
- **Video Viewing Habits**: We do not monitor what videos you watch or for how long
- **User Analytics**: We do not collect usage statistics or analytics data

## How We Use Your Information

### Local Processing
- **Speed Adjustment**: Video metadata is analyzed locally to determine appropriate playback speed
- **Preference Storage**: Your settings are stored locally in your browser's storage
- **Category Matching**: Keywords and AI embeddings are processed to categorize video content

### Third-Party Services
- **OpenAI API**: When AI categorization is enabled, video metadata (title, description, channel) may be sent to OpenAI's API to generate embeddings for content categorization
  - This data is sent only when necessary for AI-powered categorization
  - No personal information is included in these requests
  - OpenAI's privacy policy applies to data sent to their service

## Data Storage and Security

### Local Storage
- All user preferences and API keys are stored locally in your browser
- No data is transmitted to our servers or stored externally
- Data persists only in your browser and can be cleared by uninstalling the extension

### API Key Security
- Your OpenAI API key is stored in your browser's local extension storage on this device only — it is never synced to your Google account or any other device
- The API key is only used by the extension's background service worker to authenticate requests sent directly to OpenAI's API; it is never exposed to web pages
- We never have access to or store your API keys on external servers

## Data Sharing

### We Do Not Share Data
- We do not sell, rent, or share your personal information with third parties
- We do not have access to your locally stored data
- We do not collect or transmit data to our own servers

### Third-Party Services
- **OpenAI**: Video metadata may be sent to OpenAI's API for AI categorization when this feature is enabled
- **YouTube**: The extension interacts with YouTube's interface to adjust playback speed, but does not send data to YouTube beyond normal browser interactions

## Your Rights and Choices

### Control Your Data
- **Disable AI Features**: You can use the extension without AI categorization by not providing an OpenAI API key
- **Clear Data**: Uninstalling the extension removes all locally stored data
- **Modify Settings**: You can change or delete your preferences at any time through the extension popup

### API Key Management
- You can update or remove your OpenAI API key at any time
- Removing the API key disables AI features but preserves keyword-based categorization

## Children's Privacy

This extension is not intended for children under 13. We do not knowingly collect personal information from children under 13. If you are a parent or guardian and believe your child has provided personal information, please contact us.

## Changes to This Policy

We may update this Privacy Policy from time to time. When we do:
- The "Last Updated" date will be revised
- Significant changes will be communicated through extension updates
- Continued use of the extension constitutes acceptance of the updated policy

## Compliance

This extension and privacy policy comply with:
- Chrome Web Store Developer Program Policies
- General Data Protection Regulation (GDPR) principles
- California Consumer Privacy Act (CCPA) requirements

## Contact Information

If you have questions about this Privacy Policy or our data practices:

- **Extension Name**: YouTube Speed Sense
- **Version**: 1.1
- **Contact**: [Your contact information - email or GitHub repository]

## Third-Party Privacy Policies

When using AI features, your data may be subject to third-party privacy policies:
- **OpenAI Privacy Policy**: https://openai.com/privacy/

## Data Retention

- **Local Data**: Retained until you uninstall the extension or clear browser data
- **API Requests**: We do not retain copies of data sent to third-party APIs
- **No Server Data**: We do not operate servers that store user data

## Technical Implementation

### Permissions Explanation
- **activeTab**: Required to detect current YouTube video and adjust playback speed
- **storage**: Required to save your preferences locally in your browser
- **host_permissions (youtube.com)**: Required to interact with YouTube's video player controls
- **optional host permission (api.openai.com)**: Only requested if you provide an OpenAI API key, so the extension's background service worker can request AI embeddings from OpenAI; never requested otherwise

### Data Minimization
- Only necessary video metadata is processed
- No tracking or analytics code is included
- Minimal permissions are requested and used only for stated purposes

---

**By using YouTube Speed Sense, you acknowledge that you have read and understood this Privacy Policy and agree to its terms.** 
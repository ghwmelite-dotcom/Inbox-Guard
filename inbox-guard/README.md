# InboxGuard — AI-Powered Email Manager 🛡️

A Chrome Extension that uses AI to automatically unsubscribe from spam, categorize your inbox, bulk cleanup old emails, and provide analytics — all from within Gmail.

---

## Features

### 1. 🚫 Auto-Unsubscribe
- Scans your inbox for emails with `List-Unsubscribe` headers (RFC 2369)
- Ranks subscriptions by frequency and spam score
- Supports **one-click unsubscribe** (RFC 8058) for instant removal
- Falls back to opening unsubscribe URLs or mailto links
- Batch unsubscribe from multiple senders at once

### 2. 🧠 AI-Powered Categorization
- Uses Claude (Sonnet) to intelligently classify emails into smart categories
- Default categories: Important, Work, Personal, Finance, Shopping, Social, Newsletters, Notifications, Likely Spam
- Creates Gmail labels under `InboxGuard/` for visual organization
- Scheduled auto-categorization (configurable interval)

### 3. 🧹 Bulk Cleanup
- Delete, archive, or trash emails older than X days
- Option to only process read emails (safe mode)
- Configurable age threshold (7 days to 1 year)

### 4. 📊 Dashboard & Analytics
- Real-time inbox statistics (total, unread, spam, trash)
- Track emails unsubscribed and cleaned over time
- Top sender analysis with spam scoring

### 5. 💉 Gmail Integration
- Floating action button inside Gmail for quick access
- Visual badges on email rows for detected subscriptions
- In-Gmail notifications for actions

---

## Setup Instructions

### Prerequisites
- Google Chrome (or Chromium-based browser)
- A Google account with Gmail
- **For AI categorization (optional, all FREE):**
  - **Recommended:** Google Gemini API key from [aistudio.google.com/apikey](https://aistudio.google.com/apikey) — 15 req/min free
  - **Alternative:** Groq API key from [console.groq.com/keys](https://console.groq.com/keys) — 30 req/min free (Llama 3.3 70B)
  - **No API needed:** Smart Rules mode uses built-in keyword matching (works offline)

### Step 1: Create Google Cloud OAuth Credentials

1. Go to [Google Cloud Console](https://console.cloud.google.com/)
2. Create a new project (e.g., "InboxGuard")
3. Go to **APIs & Services > Credentials**
4. Click **Create Credentials > OAuth 2.0 Client ID**
5. Select **Chrome Extension** as the application type
6. Enter your extension ID (get this from `chrome://extensions` after loading unpacked)
7. Copy the **Client ID**

### Step 2: Enable Gmail API

1. In Google Cloud Console, go to **APIs & Services > Library**
2. Search for **Gmail API** and enable it
3. Also enable **Gmail Labels API** if prompted

### Step 3: Configure the Extension

1. Open `manifest.json`
2. Replace `YOUR_GOOGLE_CLIENT_ID.apps.googleusercontent.com` with your actual Client ID
3. Save the file

### Step 4: Load the Extension

1. Open Chrome and go to `chrome://extensions/`
2. Enable **Developer mode** (toggle in top-right)
3. Click **Load unpacked**
4. Select the `inbox-guard/` directory
5. The InboxGuard icon should appear in your extensions bar

### Step 5: Configure AI Features

1. Click the InboxGuard icon in Chrome
2. Click **Connect Gmail Account** and authorize
3. Click the ⚙️ Settings icon
4. Choose your **AI Provider**:
   - **Google Gemini Flash** (recommended) — paste your free key from [aistudio.google.com/apikey](https://aistudio.google.com/apikey)
   - **Groq (Llama 3.3)** — paste your free key from [console.groq.com/keys](https://console.groq.com/keys)
   - **Smart Rules** — no key needed, works immediately
5. Configure scan depth and auto-categorization preferences
6. Click **Save Settings**

---

## Architecture

```
inbox-guard/
├── manifest.json          # Chrome Extension v3 manifest
├── background/
│   └── service-worker.js  # Background service worker (Gmail API, AI, scheduling)
├── content/
│   ├── gmail-inject.js    # Gmail DOM injection (FAB, badges, notifications)
│   └── gmail-inject.css   # Gmail injection styles
├── popup/
│   ├── popup.html         # Dashboard UI
│   ├── popup.css          # Dashboard styles (dark theme)
│   └── popup.js           # Dashboard logic & event handling
├── utils/
│   ├── gmail-api.js       # Gmail API wrapper (auth, messages, labels)
│   └── ai-engine.js       # Claude AI classification engine
├── icons/                 # Extension icons (16, 48, 128px)
└── README.md
```

### Tech Stack
- **Platform:** Chrome Extension (Manifest V3)
- **Gmail API:** OAuth2 authentication, message operations, label management
- **AI Engine:** Google Gemini 2.0 Flash (primary) / Groq Llama 3.3 70B (fallback) / Rule-based (offline)
- **Storage:** Chrome Storage API (settings, stats, categorization history)
- **UI:** Vanilla HTML/CSS/JS (no build step required)
- **Cost:** Completely FREE — all AI providers offer generous free tiers

---

## Privacy & Security

- All data stays in your browser via Chrome's local storage
- Gmail API calls are made directly from your browser to Google's servers
- AI classification sends only email metadata (sender, subject, snippet) to Gemini or Groq
- Smart Rules mode processes everything locally — zero data leaves your browser
- No email body content is ever transmitted to any AI provider
- No analytics or tracking
- You can disconnect your account and clear all data at any time

---

## Customization

### Custom Categories
Edit the `DEFAULT_CATEGORIES` array in `utils/ai-engine.js` to add, remove, or modify email categories. Each category needs:
- `id`: Unique identifier
- `label`: Display name (with emoji)
- `color`: Badge colors `{ bg, text }`
- `description`: AI classification guidance

### Scan Depth
Adjust in Settings > Scan Depth. Higher values find more subscriptions but take longer.

---

## Troubleshooting

| Issue | Solution |
|-------|----------|
| "Authentication failed" | Re-check OAuth Client ID in manifest.json |
| "No AI API key configured" | Add a free Gemini or Groq key in Settings, or switch to Smart Rules mode |
| Gemini API errors | Verify key at aistudio.google.com; check free tier limits (15 req/min) |
| Groq API errors | Verify key at console.groq.com; check daily token limits (131K/day) |
| Extension not loading | Ensure manifest.json is valid JSON; check Chrome DevTools for errors |
| Gmail FAB not showing | Refresh Gmail tab; check content script permissions |
| Labels not created | Ensure Gmail API has modify permissions in OAuth scopes |

---

## License

Personal project. All rights reserved.

---

Built with 🛡️ by InboxGuard

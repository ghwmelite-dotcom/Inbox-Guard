/**
 * InboxGuard Background Service Worker
 * Handles scheduled scans, Gmail API operations, and cross-component messaging
 */

importScripts('../utils/gmail-api.js', '../utils/ai-engine.js');

// Note: In production, use ES module imports. For dev, we use importScripts.
// The utility functions are available globally after importScripts.

// ─── Lifecycle Events ────────────────────────────────────────────

chrome.runtime.onInstalled.addListener(async (details) => {
  console.log('[InboxGuard] Extension installed/updated:', details.reason);

  if (details.reason === 'install') {
    // Set default settings
    const defaults = {
      aiProvider: 'gemini',
      geminiApiKey: '',
      groqApiKey: '',
      categories: [
        { id: 'important', label: '🔴 Important', color: { bg: '#d93025', text: '#ffffff' } },
        { id: 'work', label: '💼 Work', color: { bg: '#1a73e8', text: '#ffffff' } },
        { id: 'personal', label: '💚 Personal', color: { bg: '#0d652d', text: '#ffffff' } },
        { id: 'finance', label: '💰 Finance', color: { bg: '#e37400', text: '#ffffff' } },
        { id: 'shopping', label: '🛒 Shopping', color: { bg: '#9334e6', text: '#ffffff' } },
        { id: 'social', label: '👥 Social', color: { bg: '#e91e63', text: '#ffffff' } },
        { id: 'newsletters', label: '📰 Newsletters', color: { bg: '#00897b', text: '#ffffff' } },
        { id: 'notifications', label: '🔔 Notifications', color: { bg: '#607d8b', text: '#ffffff' } },
        { id: 'spam_candidate', label: '🗑️ Likely Spam', color: { bg: '#b71c1c', text: '#ffffff' } },
      ],
      autoCategorizEnabled: false,
      autoCategorizeInterval: 30,
      autoUnsubscribeEnabled: false,
      unsubscribeThreshold: 5,
      scanDepth: 200,
    };
    await chrome.storage.local.set({ ig_settings: defaults });

    // Initialize stats
    await chrome.storage.local.set({
      ig_stats: {
        totalUnsubscribed: 0,
        totalCategorized: 0,
        totalCleaned: 0,
        lastScanDate: null,
        installDate: Date.now(),
      },
    });
  }
});

// ─── Alarm-based Scheduled Scanning ──────────────────────────────

chrome.alarms.onAlarm.addListener(async (alarm) => {
  if (alarm.name === 'inbox-guard-auto-scan') {
    console.log('[InboxGuard] Running scheduled scan...');
    try {
      await runAutoCategorization();
    } catch (error) {
      console.error('[InboxGuard] Scheduled scan failed:', error);
    }
  }
});

async function setupAutoScan() {
  const { ig_settings } = await chrome.storage.local.get(['ig_settings']);
  if (ig_settings?.autoCategorizEnabled) {
    chrome.alarms.create('inbox-guard-auto-scan', {
      periodInMinutes: ig_settings.autoCategorizeInterval || 30,
    });
    console.log(`[InboxGuard] Auto-scan scheduled every ${ig_settings.autoCategorizeInterval} minutes`);
  } else {
    chrome.alarms.clear('inbox-guard-auto-scan');
  }
}

// ─── Message Handler (Popup & Content Script Communication) ──────

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  handleMessage(message, sender)
    .then(sendResponse)
    .catch((err) => sendResponse({ error: err.message }));
  return true; // Keep channel open for async response
});

async function handleMessage(message, sender) {
  switch (message.action) {
    // ── Authentication ──
    case 'authenticate':
      return authenticate();

    case 'checkAuth':
      return checkAuth();

    case 'logout':
      return logout();

    // ── Scanning ──
    case 'scanSubscriptions':
      return scanSubscriptions(message.maxMessages);

    case 'scanAndCategorize':
      return scanAndCategorize(message.maxMessages);

    // ── Unsubscribe ──
    case 'unsubscribe':
      return performUnsubscribe(message.subscription);

    case 'batchUnsubscribe':
      return batchUnsubscribe(message.subscriptions);

    // ── Cleanup ──
    case 'bulkCleanup':
      return bulkCleanup(message.options);

    case 'trashMessages':
      return trashMessages(message.messageIds);

    // ── Labels ──
    case 'ensureLabels':
      return ensureInboxGuardLabels();

    case 'applyLabel':
      return applyLabel(message.messageId, message.labelId);

    // ── Stats & Analytics ──
    case 'getStats':
      return getStats();

    case 'getInboxStats':
      return getInboxStats();

    // ── Settings ──
    case 'getSettings':
      return getSettingsFromStorage();

    case 'saveSettings':
      await saveSettingsToStorage(message.settings);
      await setupAutoScan();
      return { success: true };

    default:
      return { error: `Unknown action: ${message.action}` };
  }
}

// ─── Authentication ──────────────────────────────────────────────

async function authenticate() {
  try {
    const token = await new Promise((resolve, reject) => {
      chrome.identity.getAuthToken({ interactive: true }, (token) => {
        if (chrome.runtime.lastError) reject(new Error(chrome.runtime.lastError.message));
        else resolve(token);
      });
    });

    // Fetch profile
    const response = await fetch('https://www.googleapis.com/gmail/v1/users/me/profile', {
      headers: { Authorization: `Bearer ${token}` },
    });
    const profile = await response.json();

    return { success: true, email: profile.emailAddress, token };
  } catch (error) {
    return { success: false, error: error.message };
  }
}

async function checkAuth() {
  try {
    const token = await new Promise((resolve, reject) => {
      chrome.identity.getAuthToken({ interactive: false }, (token) => {
        if (chrome.runtime.lastError) reject(new Error(chrome.runtime.lastError.message));
        else resolve(token);
      });
    });
    return { authenticated: !!token };
  } catch {
    return { authenticated: false };
  }
}

async function logout() {
  return new Promise((resolve) => {
    chrome.identity.getAuthToken({ interactive: false }, (token) => {
      if (token) {
        chrome.identity.removeCachedAuthToken({ token }, () => {
          resolve({ success: true });
        });
      } else {
        resolve({ success: true });
      }
    });
  });
}

// ─── Subscription Scanning ───────────────────────────────────────

async function scanSubscriptions(maxMessages = 200) {
  const subscriptions = new Map();
  let pageToken = '';
  let scanned = 0;

  while (scanned < maxMessages) {
    const token = await getToken();
    const params = new URLSearchParams({
      maxResults: Math.min(50, maxMessages - scanned).toString(),
    });
    if (pageToken) params.set('pageToken', pageToken);

    const listResp = await gmailFetch(`/messages?${params}`, token);
    if (!listResp.messages) break;

    for (const msg of listResp.messages) {
      const full = await gmailFetch(
        `/messages/${msg.id}?format=metadata&metadataHeaders=From&metadataHeaders=Subject&metadataHeaders=List-Unsubscribe&metadataHeaders=List-Unsubscribe-Post&metadataHeaders=Date`,
        token
      );

      const headers = full.payload?.headers || [];
      const getH = (n) => headers.find((h) => h.name.toLowerCase() === n.toLowerCase())?.value;

      const from = getH('From') || '';
      const subject = getH('Subject') || '';
      const listUnsub = getH('List-Unsubscribe') || '';
      const listUnsubPost = getH('List-Unsubscribe-Post') || '';

      if (listUnsub) {
        const urls = [];
        const mailtos = [];
        const matches = listUnsub.match(/<([^>]+)>/g) || [];
        matches.forEach((m) => {
          const v = m.slice(1, -1);
          if (v.startsWith('http')) urls.push(v);
          else if (v.startsWith('mailto:')) mailtos.push(v);
        });

        const emailMatch = from.match(/(?:(.+?)\s*)?<([^>]+)>/);
        const senderEmail = emailMatch ? emailMatch[2] : from.trim();
        const senderName = emailMatch ? emailMatch[1]?.trim().replace(/"/g, '') : '';

        if (subscriptions.has(senderEmail)) {
          subscriptions.get(senderEmail).count += 1;
        } else {
          subscriptions.set(senderEmail, {
            messageId: msg.id,
            from: { name: senderName, email: senderEmail },
            subject,
            count: 1,
            hasUnsubscribe: true,
            unsubscribeUrls: urls,
            unsubscribeMailto: mailtos,
            supportsOneClick: listUnsubPost?.includes('One-Click'),
          });
        }
      }
      scanned++;
    }

    pageToken = listResp.nextPageToken;
    if (!pageToken) break;

    // Notify progress
    chrome.runtime.sendMessage({
      type: 'scanProgress',
      scanned,
      total: maxMessages,
    }).catch(() => {}); // Ignore if popup is closed
  }

  const results = Array.from(subscriptions.values()).sort((a, b) => b.count - a.count);

  // Save scan results
  await chrome.storage.local.set({
    ig_lastScan: { subscriptions: results, timestamp: Date.now(), totalScanned: scanned },
  });

  return { subscriptions: results, totalScanned: scanned };
}

// ─── AI Categorization ───────────────────────────────────────────

async function scanAndCategorize(maxMessages = 50) {
  const { ig_settings } = await chrome.storage.local.get(['ig_settings']);
  const provider = ig_settings?.aiProvider || 'gemini';

  // Check if API key is available (rules mode doesn't need one)
  if (provider === 'gemini' && !ig_settings?.geminiApiKey && !ig_settings?.groqApiKey) {
    return { error: 'No AI API key configured. Go to Settings to add a free Gemini or Groq key, or switch to Smart Rules mode.' };
  }

  const token = await getToken();

  // Fetch recent unread messages
  const params = new URLSearchParams({
    maxResults: maxMessages.toString(),
    q: 'is:inbox',
  });

  const listResp = await gmailFetch(`/messages?${params}`, token);
  if (!listResp.messages) return { categorized: [], total: 0 };

  // Get message details
  const emails = [];
  for (const msg of listResp.messages.slice(0, maxMessages)) {
    const full = await gmailFetch(
      `/messages/${msg.id}?format=metadata&metadataHeaders=From&metadataHeaders=Subject`,
      token
    );
    const headers = full.payload?.headers || [];
    const getH = (n) => headers.find((h) => h.name.toLowerCase() === n.toLowerCase())?.value;

    emails.push({
      id: msg.id,
      from: getH('From') || '',
      subject: getH('Subject') || '',
      snippet: full.snippet || '',
    });
  }

  // Classify in batches of 20
  const results = [];
  for (let i = 0; i < emails.length; i += 20) {
    const batch = emails.slice(i, i + 20);
    try {
      const classifications = await classifyEmailsBatchFree(batch, ig_settings);
      for (const cls of classifications) {
        const email = batch[cls.index];
        if (email) {
          results.push({
            ...email,
            category: cls.category,
            confidence: cls.confidence,
          });
        }
      }
    } catch (error) {
      console.error('[InboxGuard] Classification batch failed:', error);
    }
  }

  // Update stats
  const { ig_stats } = await chrome.storage.local.get(['ig_stats']);
  if (ig_stats) {
    ig_stats.totalCategorized += results.length;
    ig_stats.lastScanDate = Date.now();
    await chrome.storage.local.set({ ig_stats });
  }

  return { categorized: results, total: results.length };
}

/**
 * Multi-provider email classifier
 * Falls through: Gemini → Groq → Rules
 */
async function classifyEmailsBatchFree(emails, settings) {
  const provider = settings.aiProvider || 'gemini';
  const categories = settings.categories || [];
  const categoryList = categories.map((c) => `- "${c.id}": ${c.description || c.label}`).join('\n');
  const emailList = emails.map((e, i) => `[${i}] From: ${e.from} | Subject: ${e.subject} | Snippet: ${e.snippet || ''}`).join('\n');

  const systemPrompt = `You are an email classifier. Respond ONLY with valid JSON array. No markdown, no preamble.\n\nCategories:\n${categoryList}\n\nFormat: [{"index":0,"category":"id","confidence":0.9}]`;
  const userPrompt = `Classify:\n${emailList}`;

  const errors = [];

  // ── Try Gemini ──
  if ((provider === 'gemini' || errors.length > 0) && settings.geminiApiKey) {
    try {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key=${settings.geminiApiKey}`;
      const resp = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ parts: [{ text: `${systemPrompt}\n\n${userPrompt}` }] }],
          generationConfig: { temperature: 0.1, maxOutputTokens: 2048, responseMimeType: 'application/json' },
          safetySettings: [
            { category: 'HARM_CATEGORY_HARASSMENT', threshold: 'BLOCK_NONE' },
            { category: 'HARM_CATEGORY_HATE_SPEECH', threshold: 'BLOCK_NONE' },
            { category: 'HARM_CATEGORY_SEXUALLY_EXPLICIT', threshold: 'BLOCK_NONE' },
            { category: 'HARM_CATEGORY_DANGEROUS_CONTENT', threshold: 'BLOCK_NONE' },
          ],
        }),
      });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const data = await resp.json();
      const text = data.candidates?.[0]?.content?.parts?.[0]?.text || '[]';
      return JSON.parse(text.replace(/```json|```/g, '').trim());
    } catch (err) {
      errors.push(err.message);
      console.warn('[InboxGuard] Gemini batch failed:', err.message);
    }
  }

  // ── Try Groq ──
  if ((provider === 'groq' || errors.length > 0) && settings.groqApiKey) {
    try {
      const resp = await fetch('https://api.groq.com/openai/v1/chat/completions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${settings.groqApiKey}` },
        body: JSON.stringify({
          model: 'llama-3.3-70b-versatile',
          messages: [{ role: 'system', content: systemPrompt }, { role: 'user', content: userPrompt }],
          temperature: 0.1,
          max_tokens: 2048,
          response_format: { type: 'json_object' },
        }),
      });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const data = await resp.json();
      const text = data.choices?.[0]?.message?.content || '[]';
      let parsed = JSON.parse(text.replace(/```json|```/g, '').trim());
      if (!Array.isArray(parsed)) {
        const key = Object.keys(parsed).find((k) => Array.isArray(parsed[k]));
        parsed = key ? parsed[key] : [];
      }
      return parsed;
    } catch (err) {
      errors.push(err.message);
      console.warn('[InboxGuard] Groq batch failed:', err.message);
    }
  }

  // ── Rule-based fallback ──
  return classifyWithRulesLocal(emails);
}

/**
 * Rule-based classifier (embedded in service worker for offline fallback)
 */
function classifyWithRulesLocal(emails) {
  const rules = {
    finance: { from: ['bank', 'paypal', 'stripe', 'wise', 'mtn', 'vodafone', 'flutterwave', 'paystack', 'visa', 'gcb', 'ecobank'], subject: ['transaction', 'payment', 'receipt', 'invoice', 'bank', 'transfer', 'deposit', 'statement', 'balance', 'debit', 'credit', 'refund', 'billing', 'salary'], w: 0.95 },
    shopping: { from: ['amazon', 'ebay', 'jumia', 'aliexpress', 'shopify', 'ups', 'fedex', 'dhl'], subject: ['order', 'shipped', 'delivered', 'tracking', 'shipment', 'purchase', 'package'], w: 0.9 },
    work: { from: ['.gov', '.edu', 'slack', 'notion', 'jira', 'zoom', 'teams', 'ohcs'], subject: ['meeting', 'standup', 'review', 'agenda', 'project', 'quarterly', 'memo', 'report', 'proposal', 'directive'], w: 0.85 },
    social: { from: ['facebook', 'twitter', 'instagram', 'linkedin', 'tiktok', 'discord', 'youtube', 'x.com'], subject: ['liked your', 'commented', 'mentioned', 'follower', 'friend request', 'tagged'], w: 0.85 },
    newsletters: { from: ['substack', 'mailchimp', 'convertkit', 'beehiiv', 'ghost.io'], subject: ['newsletter', 'digest', 'weekly roundup', 'issue #', 'edition'], w: 0.8 },
    notifications: { from: ['noreply', 'no-reply', 'notifications', 'alerts'], subject: ['notification', 'alert', 'reminder', 'verify', 'confirm', 'security', 'password', 'otp', 'sign-in'], w: 0.75 },
    spam_candidate: { from: ['promo', 'marketing', 'deals', 'offers', 'info@'], subject: ['sale', 'discount', 'coupon', 'promo', 'limited time', 'act now', 'exclusive', 'free trial', 'win', 'claim your', "don't miss", 'last chance'], w: 0.7 },
    important: { from: [], subject: ['urgent', 'asap', 'important', 'action required', 'critical', 'deadline', 'emergency'], w: 1.0 },
    personal: { from: ['gmail.com', 'yahoo.com', 'hotmail.com', 'outlook.com', 'icloud.com'], subject: ['hey', 'hi', 'hello', 'birthday', 'wedding', 'dinner', 'coffee', 'weekend', 'family'], w: 0.6 },
  };

  return emails.map((email, index) => {
    const f = (typeof email.from === 'string' ? email.from : '').toLowerCase();
    const s = (email.subject || '').toLowerCase();
    let best = 'notifications', bestScore = 0;
    for (const [cat, r] of Object.entries(rules)) {
      let score = 0;
      for (const p of r.from) if (f.includes(p)) score += 3;
      for (const k of r.subject) if (s.includes(k)) score += 2;
      if (score * r.w > bestScore) { bestScore = score * r.w; best = cat; }
    }
    return { index, category: best, confidence: Math.min(0.95, Math.max(0.3, bestScore / 10)) };
  });
}

// ─── Unsubscribe Actions ─────────────────────────────────────────

async function performUnsubscribe(subscription) {
  const results = { success: false, method: null };

  // Method 1: One-click unsubscribe (preferred, RFC 8058)
  if (subscription.supportsOneClick && subscription.unsubscribeUrls.length > 0) {
    try {
      const resp = await fetch(subscription.unsubscribeUrls[0], {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: 'List-Unsubscribe=One-Click',
      });
      if (resp.ok) {
        results.success = true;
        results.method = 'one-click';
      }
    } catch (e) {
      console.log('[InboxGuard] One-click failed, trying URL method...');
    }
  }

  // Method 2: Open unsubscribe URL in new tab
  if (!results.success && subscription.unsubscribeUrls.length > 0) {
    chrome.tabs.create({ url: subscription.unsubscribeUrls[0], active: false });
    results.success = true;
    results.method = 'url-opened';
  }

  // Method 3: Mailto unsubscribe
  if (!results.success && subscription.unsubscribeMailto.length > 0) {
    chrome.tabs.create({ url: subscription.unsubscribeMailto[0], active: false });
    results.success = true;
    results.method = 'mailto';
  }

  // Update stats
  if (results.success) {
    const { ig_stats } = await chrome.storage.local.get(['ig_stats']);
    if (ig_stats) {
      ig_stats.totalUnsubscribed += 1;
      await chrome.storage.local.set({ ig_stats });
    }

    // Save to unsubscribe history
    const { ig_unsubHistory } = await chrome.storage.local.get(['ig_unsubHistory']);
    const history = ig_unsubHistory || [];
    history.push({
      email: subscription.from.email,
      name: subscription.from.name,
      method: results.method,
      timestamp: Date.now(),
    });
    await chrome.storage.local.set({ ig_unsubHistory: history.slice(-500) });
  }

  return results;
}

async function batchUnsubscribe(subscriptions) {
  const results = [];
  for (const sub of subscriptions) {
    const result = await performUnsubscribe(sub);
    results.push({ email: sub.from.email, ...result });
    // Small delay between unsubscribes to avoid rate limiting
    await new Promise((r) => setTimeout(r, 500));
  }
  return { results, total: results.length, successful: results.filter((r) => r.success).length };
}

// ─── Bulk Cleanup ────────────────────────────────────────────────

async function bulkCleanup(options = {}) {
  const {
    olderThanDays = 30,
    onlyRead = true,
    categories = ['spam_candidate', 'notifications'],
    action = 'trash', // 'trash', 'archive', 'delete'
  } = options;

  const token = await getToken();
  const date = new Date();
  date.setDate(date.getDate() - olderThanDays);
  const dateStr = date.toISOString().split('T')[0].replace(/-/g, '/');

  let query = `before:${dateStr}`;
  if (onlyRead) query += ' is:read';

  const listResp = await gmailFetch(`/messages?maxResults=500&q=${encodeURIComponent(query)}`, token);
  if (!listResp.messages) return { cleaned: 0 };

  const messageIds = listResp.messages.map((m) => m.id);

  if (action === 'trash') {
    await gmailFetch('/messages/batchModify', token, {
      method: 'POST',
      body: JSON.stringify({ ids: messageIds, addLabelIds: ['TRASH'], removeLabelIds: ['INBOX'] }),
    });
  } else if (action === 'archive') {
    await gmailFetch('/messages/batchModify', token, {
      method: 'POST',
      body: JSON.stringify({ ids: messageIds, removeLabelIds: ['INBOX'] }),
    });
  } else if (action === 'delete') {
    await gmailFetch('/messages/batchDelete', token, {
      method: 'POST',
      body: JSON.stringify({ ids: messageIds }),
    });
  }

  // Update stats
  const { ig_stats } = await chrome.storage.local.get(['ig_stats']);
  if (ig_stats) {
    ig_stats.totalCleaned += messageIds.length;
    await chrome.storage.local.set({ ig_stats });
  }

  return { cleaned: messageIds.length, action };
}

async function trashMessages(messageIds) {
  const token = await getToken();
  await gmailFetch('/messages/batchModify', token, {
    method: 'POST',
    body: JSON.stringify({ ids: messageIds, addLabelIds: ['TRASH'], removeLabelIds: ['INBOX'] }),
  });
  return { success: true, count: messageIds.length };
}

// ─── Label Management ────────────────────────────────────────────

async function ensureInboxGuardLabels() {
  const token = await getToken();
  const labelsResp = await gmailFetch('/labels', token);
  const existing = labelsResp.labels || [];

  const { ig_settings } = await chrome.storage.local.get(['ig_settings']);
  const categories = ig_settings?.categories || [];

  const createdLabels = {};

  for (const cat of categories) {
    const labelName = `InboxGuard/${cat.label.replace(/[^\w\s]/g, '').trim()}`;
    const exists = existing.find((l) => l.name === labelName);

    if (exists) {
      createdLabels[cat.id] = exists.id;
    } else {
      try {
        const newLabel = await gmailFetch('/labels', token, {
          method: 'POST',
          body: JSON.stringify({
            name: labelName,
            labelListVisibility: 'labelShow',
            messageListVisibility: 'show',
            color: { textColor: cat.color?.text || '#ffffff', backgroundColor: cat.color?.bg || '#607d8b' },
          }),
        });
        createdLabels[cat.id] = newLabel.id;
      } catch (e) {
        console.error(`[InboxGuard] Failed to create label ${labelName}:`, e);
      }
    }
  }

  await chrome.storage.local.set({ ig_labelMap: createdLabels });
  return createdLabels;
}

async function applyLabel(messageId, labelId) {
  const token = await getToken();
  await gmailFetch(`/messages/${messageId}/modify`, token, {
    method: 'POST',
    body: JSON.stringify({ addLabelIds: [labelId] }),
  });
  return { success: true };
}

// ─── Stats ───────────────────────────────────────────────────────

async function getStats() {
  const { ig_stats } = await chrome.storage.local.get(['ig_stats']);
  return ig_stats || {
    totalUnsubscribed: 0,
    totalCategorized: 0,
    totalCleaned: 0,
    lastScanDate: null,
  };
}

async function getInboxStats() {
  const token = await getToken();
  const [inbox, unread, spam, trash] = await Promise.all([
    gmailFetch('/labels/INBOX', token),
    gmailFetch('/labels/UNREAD', token),
    gmailFetch('/labels/SPAM', token),
    gmailFetch('/labels/TRASH', token),
  ]);

  return {
    totalInbox: inbox.messagesTotal || 0,
    unreadInbox: inbox.messagesUnread || 0,
    totalUnread: unread.messagesTotal || 0,
    totalSpam: spam.messagesTotal || 0,
    totalTrash: trash.messagesTotal || 0,
  };
}

// ─── Helper Functions ────────────────────────────────────────────

async function getToken() {
  return new Promise((resolve, reject) => {
    chrome.identity.getAuthToken({ interactive: false }, (token) => {
      if (chrome.runtime.lastError) reject(new Error(chrome.runtime.lastError.message));
      else resolve(token);
    });
  });
}

async function gmailFetch(endpoint, token, options = {}) {
  const url = `https://www.googleapis.com/gmail/v1/users/me${endpoint}`;
  const resp = await fetch(url, {
    ...options,
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      ...options.headers,
    },
  });
  if (!resp.ok) throw new Error(`Gmail API ${resp.status}: ${await resp.text()}`);
  if (resp.status === 204) return {};
  return resp.json();
}

async function getSettingsFromStorage() {
  const { ig_settings } = await chrome.storage.local.get(['ig_settings']);
  return ig_settings;
}

async function saveSettingsToStorage(settings) {
  await chrome.storage.local.set({ ig_settings: settings });
}

async function runAutoCategorization() {
  const result = await scanAndCategorize(30);
  if (result.categorized?.length > 0) {
    chrome.notifications.create({
      type: 'basic',
      iconUrl: '../icons/icon-128.png',
      title: 'InboxGuard',
      message: `Auto-categorized ${result.total} emails`,
    });
  }
}

// Initialize auto-scan on service worker start
setupAutoScan();

/**
 * AI Email Categorization Engine — FREE AI Providers
 * 
 * Primary:  Google Gemini 2.0 Flash (free tier: 15 RPM, 1M TPM)
 * Fallback: Groq Cloud (free tier: Llama 3.3 70B, 30 RPM)
 * Backup:   Rule-based classifier (no API needed)
 * 
 * Get your FREE keys:
 *   Gemini  → https://aistudio.google.com/apikey
 *   Groq    → https://console.groq.com/keys
 */

// ─── API Endpoints ───────────────────────────────────────────────

const GEMINI_API_URL = 'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent';
const GROQ_API_URL = 'https://api.groq.com/openai/v1/chat/completions';

// ─── Default Categories ──────────────────────────────────────────

export const DEFAULT_CATEGORIES = [
  { id: 'important', label: '🔴 Important', color: { bg: '#d93025', text: '#ffffff' }, description: 'Urgent or high-priority messages requiring immediate attention' },
  { id: 'work', label: '💼 Work', color: { bg: '#1a73e8', text: '#ffffff' }, description: 'Professional, colleagues, clients, business communication' },
  { id: 'personal', label: '💚 Personal', color: { bg: '#0d652d', text: '#ffffff' }, description: 'Friends, family, personal matters' },
  { id: 'finance', label: '💰 Finance', color: { bg: '#e37400', text: '#ffffff' }, description: 'Bank alerts, transactions, invoices, payments, receipts' },
  { id: 'shopping', label: '🛒 Shopping', color: { bg: '#9334e6', text: '#ffffff' }, description: 'Order confirmations, shipping updates, deals, promotions' },
  { id: 'social', label: '👥 Social', color: { bg: '#e91e63', text: '#ffffff' }, description: 'Social media notifications, community updates' },
  { id: 'newsletters', label: '📰 Newsletters', color: { bg: '#00897b', text: '#ffffff' }, description: 'Newsletter subscriptions, blogs, digests worth reading' },
  { id: 'notifications', label: '🔔 Notifications', color: { bg: '#607d8b', text: '#ffffff' }, description: 'Automated system notifications, alerts, service updates' },
  { id: 'spam_candidate', label: '🗑️ Likely Spam', color: { bg: '#b71c1c', text: '#ffffff' }, description: 'Unsolicited marketing, promotions, suspected spam' },
];

// ─── Provider Configuration ──────────────────────────────────────

export const AI_PROVIDERS = {
  gemini: {
    name: 'Google Gemini Flash',
    description: 'Free tier: 15 req/min, 1M tokens/min',
    keyUrl: 'https://aistudio.google.com/apikey',
    keyPrefix: 'AIza',
    keyPlaceholder: 'AIzaSy...',
  },
  groq: {
    name: 'Groq (Llama 3.3 70B)',
    description: 'Free tier: 30 req/min, 131K tokens/day',
    keyUrl: 'https://console.groq.com/keys',
    keyPrefix: 'gsk_',
    keyPlaceholder: 'gsk_...',
  },
  rules: {
    name: 'Smart Rules (No API)',
    description: 'Built-in keyword & pattern matching — works offline',
    keyUrl: null,
    keyPrefix: null,
    keyPlaceholder: null,
  },
};

// ─── Settings Management ─────────────────────────────────────────

export async function getSettings() {
  return new Promise((resolve) => {
    chrome.storage.local.get(['ig_settings'], (result) => {
      resolve(result.ig_settings || {
        aiProvider: 'gemini',
        geminiApiKey: '',
        groqApiKey: '',
        categories: DEFAULT_CATEGORIES,
        autoCategorizEnabled: false,
        autoCategorizeInterval: 30,
        autoUnsubscribeEnabled: false,
        unsubscribeThreshold: 5,
        scanDepth: 200,
      });
    });
  });
}

export async function saveSettings(settings) {
  return new Promise((resolve) => {
    chrome.storage.local.set({ ig_settings: settings }, resolve);
  });
}

// ─── Unified Classification Dispatcher ───────────────────────────

/**
 * Classify emails using the configured AI provider with automatic fallback
 * Provider chain: Gemini → Groq → Rules
 */
export async function classifyEmails(emails, settings, categories = DEFAULT_CATEGORIES) {
  const provider = settings.aiProvider || 'gemini';
  const errors = [];

  // Try primary provider
  if (provider === 'gemini' && settings.geminiApiKey) {
    try {
      return await classifyWithGemini(emails, settings.geminiApiKey, categories);
    } catch (err) {
      console.warn('[InboxGuard] Gemini failed, trying fallback:', err.message);
      errors.push(`Gemini: ${err.message}`);
    }
  }

  if ((provider === 'groq' || errors.length > 0) && settings.groqApiKey) {
    try {
      return await classifyWithGroq(emails, settings.groqApiKey, categories);
    } catch (err) {
      console.warn('[InboxGuard] Groq failed, falling back to rules:', err.message);
      errors.push(`Groq: ${err.message}`);
    }
  }

  // Final fallback: rule-based classifier (always works)
  console.log('[InboxGuard] Using rule-based classifier');
  return classifyWithRules(emails, categories);
}

// ─── Google Gemini Flash Classifier ──────────────────────────────

async function classifyWithGemini(emails, apiKey, categories) {
  if (!apiKey) throw new Error('Gemini API key not configured');

  const categoryList = categories.map((c) => `- "${c.id}": ${c.description}`).join('\n');
  const emailList = emails.map((e, i) =>
    `[${i}] From: ${e.from} | Subject: ${e.subject} | Snippet: ${e.snippet || ''}`
  ).join('\n');

  const prompt = `You are an email classification AI. Classify each email into exactly one category.

Available categories:
${categoryList}

Emails to classify:
${emailList}

Rules:
- Assign the SINGLE most appropriate category to each email
- Confidence should be 0.0 to 1.0
- If unsure, use "notifications" as fallback
- Marketing/promotional emails → "spam_candidate"
- Financial transactions, bank alerts → "finance"
- Order confirmations, shipping → "shopping"

Respond ONLY with a valid JSON array, no markdown fences, no preamble:
[{"index": 0, "category": "category_id", "confidence": 0.95}, ...]`;

  const url = `${GEMINI_API_URL}?key=${apiKey}`;

  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [{ parts: [{ text: prompt }] }],
      generationConfig: {
        temperature: 0.1,
        maxOutputTokens: 2048,
        responseMimeType: 'application/json',
      },
      safetySettings: [
        { category: 'HARM_CATEGORY_HARASSMENT', threshold: 'BLOCK_NONE' },
        { category: 'HARM_CATEGORY_HATE_SPEECH', threshold: 'BLOCK_NONE' },
        { category: 'HARM_CATEGORY_SEXUALLY_EXPLICIT', threshold: 'BLOCK_NONE' },
        { category: 'HARM_CATEGORY_DANGEROUS_CONTENT', threshold: 'BLOCK_NONE' },
      ],
    }),
  });

  if (!response.ok) {
    const errBody = await response.json().catch(() => ({}));
    const errMsg = errBody.error?.message || `HTTP ${response.status}`;
    throw new Error(errMsg);
  }

  const data = await response.json();
  const text = data.candidates?.[0]?.content?.parts?.[0]?.text || '[]';

  try {
    const cleaned = text.replace(/```json|```/g, '').trim();
    const results = JSON.parse(cleaned);
    if (!Array.isArray(results)) throw new Error('Not an array');
    return results.map((r) => ({
      index: r.index ?? 0,
      category: categories.find((c) => c.id === r.category) ? r.category : 'notifications',
      confidence: Math.min(1, Math.max(0, r.confidence ?? 0.5)),
    }));
  } catch (parseErr) {
    console.error('[InboxGuard] Gemini parse error:', text);
    throw new Error('Failed to parse Gemini response');
  }
}

// ─── Groq (Llama 3.3 70B) Classifier ────────────────────────────

async function classifyWithGroq(emails, apiKey, categories) {
  if (!apiKey) throw new Error('Groq API key not configured');

  const categoryList = categories.map((c) => `- "${c.id}": ${c.description}`).join('\n');
  const emailList = emails.map((e, i) =>
    `[${i}] From: ${e.from} | Subject: ${e.subject} | Snippet: ${e.snippet || ''}`
  ).join('\n');

  const response = await fetch(GROQ_API_URL, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model: 'llama-3.3-70b-versatile',
      messages: [
        {
          role: 'system',
          content: `You are an email classifier. Respond ONLY with valid JSON array. No markdown, no preamble, no explanation.

Categories:
${categoryList}

Format: [{"index":0,"category":"id","confidence":0.9}]

Rules:
- ONE category per email
- Marketing/promotional → "spam_candidate"
- Bank/payment alerts → "finance"
- Order/shipping → "shopping"
- Default if unsure → "notifications"`,
        },
        {
          role: 'user',
          content: `Classify these emails:\n\n${emailList}`,
        },
      ],
      temperature: 0.1,
      max_tokens: 2048,
      response_format: { type: 'json_object' },
    }),
  });

  if (!response.ok) {
    const errBody = await response.json().catch(() => ({}));
    throw new Error(errBody.error?.message || `HTTP ${response.status}`);
  }

  const data = await response.json();
  const text = data.choices?.[0]?.message?.content || '[]';

  try {
    const cleaned = text.replace(/```json|```/g, '').trim();
    let parsed = JSON.parse(cleaned);

    // Groq with json_object mode might wrap in an object
    if (!Array.isArray(parsed)) {
      const arrayKey = Object.keys(parsed).find((k) => Array.isArray(parsed[k]));
      parsed = arrayKey ? parsed[arrayKey] : [];
    }

    return parsed.map((r) => ({
      index: r.index ?? 0,
      category: categories.find((c) => c.id === r.category) ? r.category : 'notifications',
      confidence: Math.min(1, Math.max(0, r.confidence ?? 0.5)),
    }));
  } catch (parseErr) {
    console.error('[InboxGuard] Groq parse error:', text);
    throw new Error('Failed to parse Groq response');
  }
}

// ─── Rule-Based Classifier (Offline Fallback) ────────────────────

/**
 * Smart keyword & pattern matching classifier
 * Works without any API key — always available as final fallback
 */
function classifyWithRules(emails, categories) {
  const rules = {
    important: {
      fromPatterns: [],
      subjectKeywords: ['urgent', 'asap', 'important', 'action required', 'immediate', 'critical', 'deadline', 'emergency', 'time-sensitive', 'priority'],
      weight: 1.0,
    },
    finance: {
      fromPatterns: ['bank', 'paypal', 'stripe', 'wise', 'mtn', 'vodafone', 'chipper', 'flutterwave', 'paystack', 'visa', 'mastercard', 'chase', 'wells', 'citi', 'capitalone', 'revolut', 'venmo', 'cashapp', 'gcb', 'ecobank', 'stanbic', 'absa', 'fidelity'],
      subjectKeywords: ['transaction', 'payment', 'receipt', 'invoice', 'bank', 'transfer', 'deposit', 'withdrawal', 'statement', 'balance', 'debit', 'credit', 'refund', 'billing', 'tax', 'salary', 'wire', 'mobile money', 'momo'],
      weight: 0.95,
    },
    shopping: {
      fromPatterns: ['amazon', 'ebay', 'jumia', 'aliexpress', 'shopify', 'etsy', 'walmart', 'ups', 'fedex', 'dhl', 'usps', 'royalmail', 'tonaton', 'jiji'],
      subjectKeywords: ['order', 'shipped', 'delivered', 'tracking', 'shipment', 'dispatch', 'purchase', 'cart', 'return', 'exchange', 'package', 'out for delivery', 'confirmed your order'],
      weight: 0.9,
    },
    work: {
      fromPatterns: ['.gov', '.edu', '.org', 'slack', 'notion', 'jira', 'confluence', 'asana', 'trello', 'monday.com', 'zoom', 'teams', 'meet', 'ohcs', 'gov.gh'],
      subjectKeywords: ['meeting', 'standup', 'sprint', 'review', 'agenda', 'minutes', 'project', 'milestone', 'onboarding', 'performance', 'quarterly', 'weekly update', 'memo', 'report', 'proposal', 'directive', 'circular'],
      weight: 0.85,
    },
    social: {
      fromPatterns: ['facebook', 'twitter', 'instagram', 'linkedin', 'tiktok', 'snapchat', 'whatsapp', 'telegram', 'discord', 'reddit', 'youtube', 'x.com', 'threads'],
      subjectKeywords: ['liked your', 'commented on', 'mentioned you', 'new follower', 'friend request', 'tagged you', 'invitation to connect', 'endorsed', 'reacted to', 'new message from'],
      weight: 0.85,
    },
    newsletters: {
      fromPatterns: ['substack', 'mailchimp', 'convertkit', 'beehiiv', 'revue', 'buttondown', 'ghost.io', 'sendinblue', 'brevo'],
      subjectKeywords: ['newsletter', 'digest', 'weekly roundup', 'this week in', 'issue #', 'edition', 'brief', 'dispatch', 'the latest', 'top stories'],
      weight: 0.8,
    },
    notifications: {
      fromPatterns: ['noreply', 'no-reply', 'donotreply', 'notifications', 'alerts', 'mailer-daemon', 'postmaster'],
      subjectKeywords: ['notification', 'alert', 'reminder', 'verify', 'confirm', 'security', 'password', 'login', 'two-factor', '2fa', 'otp', 'one-time', 'verify your', 'confirm your', 'sign-in', 'new device', 'update available'],
      weight: 0.75,
    },
    spam_candidate: {
      fromPatterns: ['promo', 'marketing', 'deals', 'offers', 'sales', 'info@', 'hello@', 'news@'],
      subjectKeywords: ['unsubscribe', 'sale', 'discount', 'coupon', 'promo', 'limited time', 'act now', 'exclusive offer', 'free trial', 'win', 'congratulations', 'claim your', 'special offer', "don't miss", 'last chance', 'hurry', "you've been selected", 'click here', 'earn money', 'free gift', 'bonus', 'giveaway'],
      weight: 0.7,
    },
    personal: {
      fromPatterns: ['gmail.com', 'yahoo.com', 'hotmail.com', 'outlook.com', 'icloud.com', 'protonmail.com', 'aol.com'],
      subjectKeywords: ['hey', 'hi', 'hello', 'miss you', 'how are', 'catching up', 'birthday', 'wedding', 'party', 'dinner', 'lunch', 'coffee', 'weekend', 'vacation', 'trip', 'photos', 'family'],
      weight: 0.6,
    },
  };

  return emails.map((email, index) => {
    const fromLower = (typeof email.from === 'string' ? email.from : '').toLowerCase();
    const subjectLower = (email.subject || '').toLowerCase();
    const snippetLower = (email.snippet || '').toLowerCase();

    let bestCategory = 'notifications';
    let bestScore = 0;

    for (const [categoryId, rule] of Object.entries(rules)) {
      let score = 0;

      for (const pattern of rule.fromPatterns) {
        if (fromLower.includes(pattern)) { score += 3; }
      }
      for (const keyword of rule.subjectKeywords) {
        if (subjectLower.includes(keyword)) { score += 2; }
      }
      for (const keyword of rule.subjectKeywords) {
        if (snippetLower.includes(keyword)) { score += 1; }
      }

      const finalScore = score * rule.weight;
      if (finalScore > bestScore) {
        bestScore = finalScore;
        bestCategory = categoryId;
      }
    }

    const confidence = Math.min(0.95, Math.max(0.3, bestScore / 10));

    return {
      index,
      category: bestCategory,
      confidence: Math.round(confidence * 100) / 100,
    };
  });
}

// ─── Spam Score Calculator ───────────────────────────────────────

export function calculateSpamScore(senderData) {
  let score = 0;
  if (senderData.count > 20) score += 30;
  else if (senderData.count > 10) score += 20;
  else if (senderData.count > 5) score += 10;
  if (senderData.hasUnsubscribe) score += 15;
  if (senderData.openRate === 0) score += 25;
  const spamKeywords = ['unsubscribe', 'sale', 'discount', 'offer', 'deal', 'free', 'limited time', 'act now', 'exclusive', 'promo', 'coupon'];
  const subjectLower = (senderData.subject || '').toLowerCase();
  for (const keyword of spamKeywords) {
    if (subjectLower.includes(keyword)) { score += 5; break; }
  }
  if (senderData.from?.email?.includes('noreply') || senderData.from?.email?.includes('no-reply')) score += 10;
  return Math.min(100, score);
}

// ─── Analytics Generator ─────────────────────────────────────────

export function generateAnalytics(categorizedEmails, subscriptions) {
  const analytics = {
    totalScanned: categorizedEmails.length,
    categoryBreakdown: {},
    topSenders: {},
    spamCandidates: 0,
    unsubscribable: subscriptions.length,
    dailyVolume: {},
    avgEmailsPerDay: 0,
  };

  for (const email of categorizedEmails) {
    const cat = email.category || 'uncategorized';
    analytics.categoryBreakdown[cat] = (analytics.categoryBreakdown[cat] || 0) + 1;
    const sender = email.from || 'unknown';
    analytics.topSenders[sender] = (analytics.topSenders[sender] || 0) + 1;
    if (email.date) {
      const day = new Date(email.date).toISOString().split('T')[0];
      analytics.dailyVolume[day] = (analytics.dailyVolume[day] || 0) + 1;
    }
    if (cat === 'spam_candidate') analytics.spamCandidates++;
  }

  analytics.topSenders = Object.entries(analytics.topSenders)
    .sort(([, a], [, b]) => b - a).slice(0, 15)
    .reduce((obj, [key, val]) => ({ ...obj, [key]: val }), {});

  const days = Object.keys(analytics.dailyVolume).length || 1;
  analytics.avgEmailsPerDay = Math.round(analytics.totalScanned / days);
  return analytics;
}

// ─── Categorization History ──────────────────────────────────────

export async function saveCategorization(messageId, category) {
  return new Promise((resolve) => {
    chrome.storage.local.get(['ig_categorizations'], (result) => {
      const data = result.ig_categorizations || {};
      data[messageId] = { category, timestamp: Date.now() };
      const entries = Object.entries(data);
      if (entries.length > 5000) {
        const sorted = entries.sort(([, a], [, b]) => b.timestamp - a.timestamp);
        chrome.storage.local.set({ ig_categorizations: Object.fromEntries(sorted.slice(0, 5000)) }, resolve);
      } else {
        chrome.storage.local.set({ ig_categorizations: data }, resolve);
      }
    });
  });
}

export async function getCategorization(messageId) {
  return new Promise((resolve) => {
    chrome.storage.local.get(['ig_categorizations'], (result) => {
      resolve(result.ig_categorizations?.[messageId] || null);
    });
  });
}

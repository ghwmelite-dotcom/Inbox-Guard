/**
 * Gmail API Utility Module
 * Handles OAuth2 authentication and all Gmail API interactions
 */

const GMAIL_API_BASE = 'https://www.googleapis.com/gmail/v1/users/me';

// ─── Authentication ──────────────────────────────────────────────

export async function getAuthToken(interactive = true) {
  return new Promise((resolve, reject) => {
    chrome.identity.getAuthToken({ interactive }, (token) => {
      if (chrome.runtime.lastError) {
        reject(new Error(chrome.runtime.lastError.message));
      } else {
        resolve(token);
      }
    });
  });
}

export async function revokeAuthToken() {
  const token = await getAuthToken(false);
  return new Promise((resolve) => {
    chrome.identity.removeCachedAuthToken({ token }, () => {
      resolve();
    });
  });
}

// ─── Core API Request ────────────────────────────────────────────

async function gmailRequest(endpoint, options = {}) {
  const token = await getAuthToken(false);
  const url = `${GMAIL_API_BASE}${endpoint}`;

  const response = await fetch(url, {
    ...options,
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      ...options.headers,
    },
  });

  if (response.status === 401) {
    // Token expired — refresh and retry once
    await revokeAuthToken();
    const newToken = await getAuthToken(true);
    const retryResponse = await fetch(url, {
      ...options,
      headers: {
        Authorization: `Bearer ${newToken}`,
        'Content-Type': 'application/json',
        ...options.headers,
      },
    });
    if (!retryResponse.ok) throw new Error(`Gmail API error: ${retryResponse.status}`);
    return retryResponse.json();
  }

  if (!response.ok) throw new Error(`Gmail API error: ${response.status}`);
  return response.json();
}

// ─── Message Operations ──────────────────────────────────────────

/**
 * List messages with optional query filter
 * @param {string} query - Gmail search query (e.g., "is:unread", "from:newsletter@")
 * @param {number} maxResults - Max messages to return
 * @param {string} pageToken - Pagination token
 */
export async function listMessages(query = '', maxResults = 50, pageToken = '') {
  const params = new URLSearchParams({ maxResults: maxResults.toString() });
  if (query) params.set('q', query);
  if (pageToken) params.set('pageToken', pageToken);
  return gmailRequest(`/messages?${params}`);
}

/**
 * Get full message details including headers
 * @param {string} messageId
 * @param {string} format - 'full', 'metadata', 'minimal'
 */
export async function getMessage(messageId, format = 'metadata') {
  return gmailRequest(`/messages/${messageId}?format=${format}`);
}

/**
 * Get message with specific metadata headers only
 */
export async function getMessageHeaders(messageId) {
  const params = new URLSearchParams({
    format: 'metadata',
    metadataHeaders: ['From', 'Subject', 'List-Unsubscribe', 'List-Unsubscribe-Post', 'Date', 'To'].join('&metadataHeaders='),
  });
  return gmailRequest(`/messages/${messageId}?format=metadata&metadataHeaders=From&metadataHeaders=Subject&metadataHeaders=List-Unsubscribe&metadataHeaders=List-Unsubscribe-Post&metadataHeaders=Date`);
}

/**
 * Batch get multiple messages (up to 100)
 */
export async function batchGetMessages(messageIds, format = 'metadata') {
  const token = await getAuthToken(false);
  const boundary = 'batch_inbox_guard';

  const batchBody = messageIds.map((id) =>
    `--${boundary}\r\nContent-Type: application/http\r\n\r\nGET /gmail/v1/users/me/messages/${id}?format=${format}\r\n`
  ).join('') + `--${boundary}--`;

  const response = await fetch('https://www.googleapis.com/batch/gmail/v1', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': `multipart/mixed; boundary=${boundary}`,
    },
    body: batchBody,
  });

  return response.text(); // Batch responses need special parsing
}

/**
 * Modify message labels (add/remove)
 */
export async function modifyMessage(messageId, addLabelIds = [], removeLabelIds = []) {
  return gmailRequest(`/messages/${messageId}/modify`, {
    method: 'POST',
    body: JSON.stringify({ addLabelIds, removeLabelIds }),
  });
}

/**
 * Trash a message
 */
export async function trashMessage(messageId) {
  return gmailRequest(`/messages/${messageId}/trash`, { method: 'POST' });
}

/**
 * Batch modify multiple messages
 */
export async function batchModifyMessages(messageIds, addLabelIds = [], removeLabelIds = []) {
  return gmailRequest('/messages/batchModify', {
    method: 'POST',
    body: JSON.stringify({ ids: messageIds, addLabelIds, removeLabelIds }),
  });
}

/**
 * Batch delete messages (permanent — use with caution)
 */
export async function batchDeleteMessages(messageIds) {
  return gmailRequest('/messages/batchDelete', {
    method: 'POST',
    body: JSON.stringify({ ids: messageIds }),
  });
}

// ─── Label Operations ────────────────────────────────────────────

export async function listLabels() {
  return gmailRequest('/labels');
}

export async function createLabel(name, color = null) {
  const body = {
    name,
    labelListVisibility: 'labelShow',
    messageListVisibility: 'show',
  };
  if (color) {
    body.color = color; // { textColor: "#ffffff", backgroundColor: "#4285f4" }
  }
  return gmailRequest('/labels', {
    method: 'POST',
    body: JSON.stringify(body),
  });
}

export async function deleteLabel(labelId) {
  return gmailRequest(`/labels/${labelId}`, { method: 'DELETE' });
}

// ─── Profile & Stats ─────────────────────────────────────────────

export async function getProfile() {
  return gmailRequest('/profile');
}

/**
 * Get inbox statistics
 */
export async function getInboxStats() {
  const [inbox, unread, spam, trash] = await Promise.all([
    gmailRequest('/labels/INBOX'),
    gmailRequest('/labels/UNREAD'),
    gmailRequest('/labels/SPAM'),
    gmailRequest('/labels/TRASH'),
  ]);

  return {
    totalInbox: inbox.messagesTotal || 0,
    unreadInbox: inbox.messagesUnread || 0,
    totalUnread: unread.messagesTotal || 0,
    totalSpam: spam.messagesTotal || 0,
    totalTrash: trash.messagesTotal || 0,
  };
}

// ─── Unsubscribe Detection ──────────────────────────────────────

/**
 * Extract unsubscribe info from message headers
 */
export function extractUnsubscribeInfo(message) {
  const headers = message.payload?.headers || [];
  const getHeader = (name) => headers.find((h) => h.name.toLowerCase() === name.toLowerCase())?.value;

  const from = getHeader('From') || '';
  const subject = getHeader('Subject') || '';
  const listUnsubscribe = getHeader('List-Unsubscribe') || '';
  const listUnsubscribePost = getHeader('List-Unsubscribe-Post') || '';
  const date = getHeader('Date') || '';

  // Parse List-Unsubscribe header for URLs and mailto links
  const unsubscribeUrls = [];
  const unsubscribeMailto = [];

  if (listUnsubscribe) {
    const matches = listUnsubscribe.match(/<([^>]+)>/g) || [];
    matches.forEach((match) => {
      const value = match.slice(1, -1);
      if (value.startsWith('http')) {
        unsubscribeUrls.push(value);
      } else if (value.startsWith('mailto:')) {
        unsubscribeMailto.push(value);
      }
    });
  }

  // Check for one-click unsubscribe support (RFC 8058)
  const supportsOneClick = listUnsubscribePost?.includes('List-Unsubscribe=One-Click');

  return {
    messageId: message.id,
    from: parseEmailAddress(from),
    subject,
    date,
    hasUnsubscribe: unsubscribeUrls.length > 0 || unsubscribeMailto.length > 0,
    unsubscribeUrls,
    unsubscribeMailto,
    supportsOneClick,
  };
}

/**
 * Parse email address from "Name <email@example.com>" format
 */
function parseEmailAddress(raw) {
  const match = raw.match(/(?:(.+?)\s*)?<([^>]+)>/);
  if (match) {
    return { name: match[1]?.trim().replace(/"/g, '') || '', email: match[2] };
  }
  return { name: '', email: raw.trim() };
}

/**
 * Perform one-click unsubscribe (RFC 8058)
 */
export async function oneClickUnsubscribe(unsubscribeUrl) {
  try {
    const response = await fetch(unsubscribeUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: 'List-Unsubscribe=One-Click',
    });
    return { success: response.ok, status: response.status };
  } catch (error) {
    return { success: false, error: error.message };
  }
}

/**
 * Scan inbox for emails with unsubscribe headers
 */
export async function scanForSubscriptions(maxMessages = 200) {
  const subscriptions = new Map(); // Keyed by sender email

  let pageToken = '';
  let scanned = 0;

  while (scanned < maxMessages) {
    const batch = await listMessages('', Math.min(50, maxMessages - scanned), pageToken);
    if (!batch.messages) break;

    for (const msg of batch.messages) {
      const full = await getMessageHeaders(msg.id);
      const info = extractUnsubscribeInfo(full);

      if (info.hasUnsubscribe) {
        const key = info.from.email;
        if (subscriptions.has(key)) {
          subscriptions.get(key).count += 1;
        } else {
          subscriptions.set(key, { ...info, count: 1 });
        }
      }
      scanned++;
    }

    pageToken = batch.nextPageToken;
    if (!pageToken) break;
  }

  return Array.from(subscriptions.values()).sort((a, b) => b.count - a.count);
}

/**
 * InboxGuard Popup Script
 * Handles UI interactions and communicates with background service worker
 */

// ─── State ───────────────────────────────────────────────────────

let currentTab = 'overview';
let subscriptions = [];
let selectedSubs = new Set();
let settings = {};

let isScanning = false;
let isCategorizing = false;
let isCleaning = false;

// ─── DOM Helpers ─────────────────────────────────────────────────

const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => document.querySelectorAll(sel);

function showLoading(text = 'Processing...') {
  $('#loadingText').textContent = text;
  $('#loadingOverlay').style.display = 'flex';
}

function hideLoading() {
  $('#loadingOverlay').style.display = 'none';
}

function showToast(message, type = 'success', duration = 3000) {
  const toast = $('#toast');
  toast.textContent = message;
  toast.className = `toast ${type}`;
  toast.style.display = 'block';
  setTimeout(() => { toast.style.display = 'none'; }, duration);
}

async function sendMessage(action, data = {}) {
  return new Promise((resolve) => {
    chrome.runtime.sendMessage({ action, ...data }, (response) => {
      if (chrome.runtime.lastError) {
        resolve({ error: chrome.runtime.lastError.message });
      } else {
        resolve(response || {});
      }
    });
  });
}

// ─── Initialization ──────────────────────────────────────────────

document.addEventListener('DOMContentLoaded', async () => {
  // Check auth status
  const authStatus = await sendMessage('checkAuth');
  if (authStatus.authenticated) {
    await showDashboard();
  } else {
    showAuthScreen();
  }

  // Wire up event listeners
  setupEventListeners();
});

function showAuthScreen() {
  $('#authScreen').style.display = 'flex';
  $('#mainDashboard').style.display = 'none';
  $('#settingsPanel').style.display = 'none';
}

async function showDashboard() {
  $('#authScreen').style.display = 'none';
  $('#mainDashboard').style.display = 'block';
  $('#settingsPanel').style.display = 'none';
  await loadDashboardData();
}

function showSettings() {
  $('#authScreen').style.display = 'none';
  $('#mainDashboard').style.display = 'none';
  $('#settingsPanel').style.display = 'block';
  loadSettingsUI();
}

// ─── Event Listeners ─────────────────────────────────────────────

function setupEventListeners() {
  // Auth
  $('#authBtn').addEventListener('click', handleAuth);

  // Navigation
  $('#settingsBtn').addEventListener('click', showSettings);
  $('#backFromSettings').addEventListener('click', showDashboard);

  // Tabs
  $$('.tab-btn').forEach((btn) => {
    btn.addEventListener('click', () => switchTab(btn.dataset.tab));
  });

  // Quick actions
  $('#quickScan').addEventListener('click', () => {
    switchTab('unsubscribe');
    handleScan();
  });
  $('#quickCategorize').addEventListener('click', () => {
    switchTab('categorize');
    handleCategorize();
  });
  $('#quickCleanup').addEventListener('click', () => switchTab('cleanup'));

  // Unsubscribe tab
  $('#scanBtn').addEventListener('click', handleScan);
  $('#batchUnsubBtn')?.addEventListener('click', handleBatchUnsubscribe);

  // Categorize tab
  $('#categorizeBtn').addEventListener('click', handleCategorize);

  // Cleanup tab
  $('#cleanupBtn').addEventListener('click', handleCleanup);

  // Settings
  $('#saveSettingsBtn').addEventListener('click', handleSaveSettings);
  $('#disconnectBtn').addEventListener('click', handleDisconnect);

  // Listen for scan progress from background
  chrome.runtime.onMessage.addListener((message) => {
    if (message.type === 'scanProgress') {
      updateScanProgress(message.scanned, message.total);
    }
  });
}

function switchTab(tabName) {
  currentTab = tabName;
  $$('.tab-btn').forEach((b) => b.classList.remove('active'));
  $$(`.tab-btn[data-tab="${tabName}"]`).forEach((b) => b.classList.add('active'));
  $$('.tab-content').forEach((c) => c.classList.remove('active'));
  $(`#tab-${tabName}`).classList.add('active');
}

// ─── Authentication ──────────────────────────────────────────────

async function handleAuth() {
  $('#authBtn').disabled = true;
  $('#authBtn').innerHTML = '<span class="spinner" style="width:16px;height:16px;border-width:2px"></span> Connecting...';

  const result = await sendMessage('authenticate');

  if (result.success) {
    showToast(`Connected as ${result.email}`, 'success');
    await showDashboard();
  } else {
    showToast(`Authentication failed: ${result.error}`, 'error');
    $('#authBtn').disabled = false;
    $('#authBtn').innerHTML = `<svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor"><path d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92a5.06 5.06 0 0 1-2.2 3.32v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.1z" fill="#4285F4"/><path d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" fill="#34A853"/><path d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z" fill="#FBBC05"/><path d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z" fill="#EA4335"/></svg> Connect Gmail Account`;
  }
}

async function handleDisconnect() {
  await sendMessage('logout');
  showToast('Disconnected', 'info');
  showAuthScreen();
}

// ─── Dashboard Data ──────────────────────────────────────────────

async function loadDashboardData() {
  try {
    const [inboxStats, appStats] = await Promise.all([
      sendMessage('getInboxStats'),
      sendMessage('getStats'),
    ]);

    $('#statInbox').textContent = formatNumber(inboxStats.totalInbox);
    $('#statUnread').textContent = formatNumber(inboxStats.unreadInbox);
    $('#statUnsubscribed').textContent = formatNumber(appStats.totalUnsubscribed);
    $('#statCleaned').textContent = formatNumber(appStats.totalCleaned);

    // Load last scan if exists
    chrome.storage.local.get(['ig_lastScan'], (result) => {
      if (result.ig_lastScan?.subscriptions?.length > 0) {
        const scan = result.ig_lastScan;
        $('#lastScanSection').style.display = 'block';
        $('#lastScanMeta').textContent = `${scan.subscriptions.length} subscriptions found · ${timeAgo(scan.timestamp)}`;
        renderLastScanResults(scan.subscriptions.slice(0, 5));
      }
    });
  } catch (error) {
    console.error('Failed to load dashboard:', error);
  }
}

function renderLastScanResults(subs) {
  const container = $('#lastScanResults');
  container.innerHTML = subs.map((sub) => `
    <div class="result-item">
      <div class="result-info">
        <div class="result-name">${escapeHtml(sub.from.name || sub.from.email)}</div>
        <div class="result-meta">
          <span>${escapeHtml(sub.from.email)}</span>
          <span class="count-badge">${sub.count}</span>
        </div>
      </div>
    </div>
  `).join('');
}

// ─── Subscription Scanning ───────────────────────────────────────

async function handleScan() {
  if (isScanning) return;
  isScanning = true;

  const scanBtn = $('#scanBtn');
  scanBtn.disabled = true;

  $('#scanProgress').style.display = 'block';
  $('#progressFill').style.width = '0%';
  $('#progressText').textContent = 'Starting scan...';

  settings = await sendMessage('getSettings') || {};
  const maxMessages = settings.scanDepth || 200;

  const result = await sendMessage('scanSubscriptions', { maxMessages });

  scanBtn.disabled = false;
  $('#scanProgress').style.display = 'none';

  if (result.error) {
    showToast(result.error, 'error');
    return;
  }

  subscriptions = result.subscriptions || [];
  renderSubscriptions(subscriptions);

  if (subscriptions.length === 0) {
    showToast('No subscriptions found!', 'info');
  } else {
    showToast(`Found ${subscriptions.length} subscriptions in ${result.totalScanned} emails`, 'success');
  }

  isScanning = false;
}

function updateScanProgress(scanned, total) {
  const pct = Math.round((scanned / total) * 100);
  $('#progressFill').style.width = `${pct}%`;
  $('#progressText').textContent = `Scanning... ${scanned}/${total} emails`;
}

function renderSubscriptions(subs) {
  const container = $('#subscriptionsList');
  selectedSubs.clear();
  updateBatchActions();

  if (subs.length === 0) {
    container.innerHTML = '<div class="empty-state"><p>No subscriptions found. Try scanning with a larger depth.</p></div>';
    return;
  }

  container.innerHTML = subs.map((sub, i) => {
    const spamScore = calculateSpamScore(sub);
    const scoreClass = spamScore > 60 ? 'high' : spamScore > 30 ? 'medium' : 'low';

    return `
      <div class="result-item" data-index="${i}">
        <input type="checkbox" class="result-checkbox sub-checkbox" data-index="${i}">
        <div class="result-info">
          <div class="result-name">${escapeHtml(sub.from.name || sub.from.email)}</div>
          <div class="result-meta">
            <span>${escapeHtml(sub.from.email)}</span>
            <span class="count-badge">${sub.count} emails</span>
            <span class="spam-score ${scoreClass}">${spamScore}%</span>
          </div>
        </div>
        <div class="result-action">
          <button class="btn btn-danger btn-sm unsub-btn" data-index="${i}">
            Unsub
          </button>
        </div>
      </div>
    `;
  }).join('');

  // Wire up individual unsubscribe buttons
  container.querySelectorAll('.unsub-btn').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      const idx = parseInt(e.target.dataset.index);
      handleSingleUnsubscribe(idx);
    });
  });

  // Wire up checkboxes
  container.querySelectorAll('.sub-checkbox').forEach((cb) => {
    cb.addEventListener('change', (e) => {
      const idx = parseInt(e.target.dataset.index);
      if (e.target.checked) selectedSubs.add(idx);
      else selectedSubs.delete(idx);
      updateBatchActions();
    });
  });
}

function updateBatchActions() {
  const batchEl = $('#batchActions');
  if (selectedSubs.size > 0) {
    batchEl.style.display = 'flex';
    $('#selectedCount').textContent = `${selectedSubs.size} selected`;
  } else {
    batchEl.style.display = 'none';
  }
}

function calculateSpamScore(sub) {
  let score = 0;
  if (sub.count > 20) score += 30;
  else if (sub.count > 10) score += 20;
  else if (sub.count > 5) score += 10;

  if (sub.hasUnsubscribe) score += 15;

  const spamKeywords = ['sale', 'discount', 'offer', 'deal', 'free', 'limited', 'exclusive'];
  const subjectLower = (sub.subject || '').toLowerCase();
  for (const kw of spamKeywords) {
    if (subjectLower.includes(kw)) { score += 5; break; }
  }

  if (sub.from?.email?.includes('noreply') || sub.from?.email?.includes('no-reply')) score += 10;

  return Math.min(100, score);
}

async function handleSingleUnsubscribe(index) {
  const sub = subscriptions[index];
  if (!sub) return;

  const btn = $(`.unsub-btn[data-index="${index}"]`);
  btn.disabled = true;
  btn.textContent = '...';

  const result = await sendMessage('unsubscribe', { subscription: sub });

  if (result.success) {
    btn.textContent = '✓ Done';
    btn.style.background = '#2ED573';
    showToast(`Unsubscribed from ${sub.from.name || sub.from.email} (${result.method})`, 'success');
  } else {
    btn.textContent = 'Failed';
    btn.disabled = false;
    showToast('Failed to unsubscribe', 'error');
  }
}

async function handleBatchUnsubscribe() {
  const selected = Array.from(selectedSubs).map((i) => subscriptions[i]).filter(Boolean);
  if (selected.length === 0) return;

  showLoading(`Unsubscribing from ${selected.length} senders...`);

  const result = await sendMessage('batchUnsubscribe', { subscriptions: selected });

  hideLoading();
  showToast(`Unsubscribed from ${result.successful}/${result.total} senders`, 'success');

  // Refresh dashboard
  await loadDashboardData();
}

// ─── AI Categorization ───────────────────────────────────────────

async function handleCategorize() {
  if (isCategorizing) return;
  isCategorizing = true;

  const btn = $('#categorizeBtn');
  btn.disabled = true;
  showLoading('Running AI categorization...');

  const result = await sendMessage('scanAndCategorize', { maxMessages: 30 });

  hideLoading();
  btn.disabled = false;

  if (result.error) {
    showToast(result.error, 'error');
    return;
  }

  renderCategorizedEmails(result.categorized || []);
  showToast(`Categorized ${result.total} emails`, 'success');

  isCategorizing = false;
}

function renderCategorizedEmails(emails) {
  const container = $('#categorizationResults');

  if (emails.length === 0) {
    container.innerHTML = '<div class="empty-state"><p>No emails to categorize.</p></div>';
    return;
  }

  // Group by category
  const groups = {};
  emails.forEach((e) => {
    const cat = e.category || 'uncategorized';
    if (!groups[cat]) groups[cat] = [];
    groups[cat].push(e);
  });

  container.innerHTML = Object.entries(groups).map(([cat, emails]) => `
    <div style="margin-bottom: 12px;">
      <div style="display:flex;align-items:center;gap:8px;margin-bottom:8px;">
        <span class="result-badge badge-${cat}">${cat.replace('_', ' ')}</span>
        <span style="font-size:11px;color:var(--text-muted)">${emails.length} emails</span>
      </div>
      ${emails.slice(0, 5).map((e) => `
        <div class="result-item" style="margin-left: 0; margin-bottom: 4px;">
          <div class="result-info">
            <div class="result-name">${escapeHtml(e.subject || '(No Subject)')}</div>
            <div class="result-meta">
              <span>${escapeHtml(typeof e.from === 'string' ? e.from : e.from?.email || '')}</span>
              <span style="font-family:var(--font-mono);font-size:10px;">${Math.round((e.confidence || 0) * 100)}%</span>
            </div>
          </div>
        </div>
      `).join('')}
      ${emails.length > 5 ? `<div style="padding:6px 12px;font-size:11px;color:var(--text-muted)">+${emails.length - 5} more</div>` : ''}
    </div>
  `).join('');
}

// ─── Bulk Cleanup ────────────────────────────────────────────────

async function handleCleanup() {
  if (isCleaning) return;
  isCleaning = true;

  const olderThanDays = parseInt($('#cleanupAge').value);
  const action = $('#cleanupAction').value;
  const onlyRead = $('#cleanupOnlyRead').checked;

  if (action === 'delete') {
    if (!confirm('⚠️ Permanently delete emails? This cannot be undone!')) return;
  }

  showLoading(`Cleaning up emails older than ${olderThanDays} days...`);

  const result = await sendMessage('bulkCleanup', {
    options: { olderThanDays, action, onlyRead }
  });

  hideLoading();

  if (result.error) {
    showToast(result.error, 'error');
  } else {
    showToast(`${result.action === 'delete' ? 'Deleted' : result.action === 'archive' ? 'Archived' : 'Trashed'} ${result.cleaned} emails`, 'success');
    $('#cleanupResults').style.display = 'block';
    $('#cleanupResults').innerHTML = `
      <div class="result-item" style="justify-content:center;text-align:center;">
        <div>
          <div style="font-size:28px;font-weight:700;color:var(--accent);margin-bottom:4px">${result.cleaned}</div>
          <div style="font-size:12px;color:var(--text-muted)">emails ${result.action}ed</div>
        </div>
      </div>
    `;
    await loadDashboardData();
  }

  isCleaning = false;
}

// ─── Settings ────────────────────────────────────────────────────

async function loadSettingsUI() {
  settings = await sendMessage('getSettings') || {};

  // Provider selection
  const providerSelect = $('#aiProviderSelect');
  providerSelect.value = settings.aiProvider || 'gemini';
  updateProviderUI(providerSelect.value);

  providerSelect.addEventListener('change', (e) => {
    updateProviderUI(e.target.value);
  });

  // API keys
  $('#geminiKeyInput').value = settings.geminiApiKey || '';
  $('#groqKeyInput').value = settings.groqApiKey || '';

  // Other settings
  $('#autoCategEnabled').checked = settings.autoCategorizEnabled || false;
  $('#scanInterval').value = (settings.autoCategorizeInterval || 30).toString();
  $('#scanDepth').value = (settings.scanDepth || 200).toString();

  // Show connected email
  const auth = await sendMessage('checkAuth');
  if (auth.authenticated) {
    const profile = await sendMessage('authenticate');
    if (profile.email) {
      $('#connectedEmail').textContent = profile.email;
    }
  }
}

function updateProviderUI(provider) {
  $('#geminiKeyGroup').style.display = provider === 'gemini' ? 'flex' : 'none';
  $('#groqKeyGroup').style.display = provider === 'groq' ? 'flex' : 'none';
  $('#rulesInfo').style.display = provider === 'rules' ? 'block' : 'none';
}

async function handleSaveSettings() {
  const newSettings = {
    ...settings,
    aiProvider: $('#aiProviderSelect').value,
    geminiApiKey: $('#geminiKeyInput').value.trim(),
    groqApiKey: $('#groqKeyInput').value.trim(),
    autoCategorizEnabled: $('#autoCategEnabled').checked,
    autoCategorizeInterval: parseInt($('#scanInterval').value),
    scanDepth: parseInt($('#scanDepth').value),
  };

  await sendMessage('saveSettings', { settings: newSettings });
  showToast('Settings saved!', 'success');
}

// ─── Utilities ───────────────────────────────────────────────────

function escapeHtml(str) {
  const div = document.createElement('div');
  div.textContent = str;
  return div.innerHTML;
}

function formatNumber(num) {
  if (num >= 1000000) return (num / 1000000).toFixed(1) + 'M';
  if (num >= 1000) return (num / 1000).toFixed(1) + 'K';
  return (num || 0).toString();
}

function timeAgo(timestamp) {
  const seconds = Math.floor((Date.now() - timestamp) / 1000);
  if (seconds < 60) return 'just now';
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m ago`;
  if (seconds < 86400) return `${Math.floor(seconds / 3600)}h ago`;
  return `${Math.floor(seconds / 86400)}d ago`;
}

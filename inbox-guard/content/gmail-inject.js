/**
 * InboxGuard Gmail Content Script
 * Injects visual indicators and quick-action buttons into the Gmail interface
 */

(function () {
  'use strict';

  const BADGE_CLASS = 'ig-badge';
  const INJECTED_ATTR = 'data-ig-injected';

  let processTimeout = null;
  function debouncedProcessRows() {
    if (processTimeout) clearTimeout(processTimeout);
    processTimeout = setTimeout(processNewEmailRows, 300);
  }

  // ─── Observer: Watch for Gmail DOM changes ──────────────────

  let observer = null;

  function init() {
    // Wait for Gmail to fully load
    const check = setInterval(() => {
      if (document.querySelector('div[role="main"]')) {
        clearInterval(check);
        startObserver();
        injectToolbar();
      }
    }, 1000);
  }

  function startObserver() {
    observer = new MutationObserver((mutations) => {
      for (const mutation of mutations) {
        if (mutation.addedNodes.length > 0) {
          debouncedProcessRows();
          break;
        }
      }
    });

    const target = document.querySelector('div[role="main"]');
    if (target) {
      observer.observe(target, { childList: true, subtree: true });
    }

    // Initial scan
    processNewEmailRows();
  }

  // ─── Inject Toolbar ─────────────────────────────────────────

  function injectToolbar() {
    // Add a floating action button for InboxGuard
    const fab = document.createElement('div');
    fab.className = 'ig-fab';
    fab.innerHTML = `
      <button class="ig-fab-btn" title="InboxGuard - AI Email Manager">
        <svg width="22" height="22" viewBox="0 0 28 28" fill="none">
          <path d="M7 11L14 7L21 11V17L14 21L7 17V11Z" stroke="white" stroke-width="1.8" fill="none"/>
          <path d="M14 15L14 21M7 11L14 15L21 11" stroke="white" stroke-width="1.8"/>
          <circle cx="14" cy="12" r="2" fill="white"/>
        </svg>
      </button>
      <div class="ig-fab-menu" style="display:none">
        <button class="ig-fab-item" data-action="scan">🔍 Scan Subscriptions</button>
        <button class="ig-fab-item" data-action="categorize">📂 AI Categorize</button>
        <button class="ig-fab-item" data-action="cleanup">🗑️ Quick Cleanup</button>
        <button class="ig-fab-item" data-action="open">⚙️ Open Dashboard</button>
      </div>
    `;

    document.body.appendChild(fab);

    // Toggle menu
    fab.querySelector('.ig-fab-btn').addEventListener('click', () => {
      const menu = fab.querySelector('.ig-fab-menu');
      menu.style.display = menu.style.display === 'none' ? 'flex' : 'none';
    });

    // Handle menu actions
    fab.querySelectorAll('.ig-fab-item').forEach((item) => {
      item.addEventListener('click', () => {
        const action = item.dataset.action;
        fab.querySelector('.ig-fab-menu').style.display = 'none';

        switch (action) {
          case 'scan':
            chrome.runtime.sendMessage({ action: 'scanSubscriptions', maxMessages: 100 }, (result) => {
              if (chrome.runtime.lastError || !result) {
                showGmailNotification('InboxGuard: Could not connect. Try opening the extension popup first.');
                return;
              }
              showGmailNotification(`Found ${result.subscriptions?.length || 0} subscriptions. Open InboxGuard to manage them.`);
            });
            break;
          case 'categorize':
            chrome.runtime.sendMessage({ action: 'scanAndCategorize', maxMessages: 30 }, (result) => {
              if (chrome.runtime.lastError || !result) {
                showGmailNotification('InboxGuard: Could not connect. Try opening the extension popup first.');
                return;
              }
              if (result.error) showGmailNotification(result.error);
              else showGmailNotification(`Categorized ${result.total} emails!`);
            });
            break;
          case 'cleanup':
            chrome.runtime.sendMessage({ action: 'bulkCleanup', options: { olderThanDays: 30, onlyRead: true, action: 'archive' } }, (result) => {
              if (chrome.runtime.lastError || !result) {
                showGmailNotification('InboxGuard: Could not connect. Try opening the extension popup first.');
                return;
              }
              if (result.error) showGmailNotification(result.error);
              else showGmailNotification(`Archived ${result.cleaned} old emails.`);
            });
            break;
          case 'open':
            chrome.runtime.sendMessage({ action: 'openPopup' });
            break;
        }
      });
    });

    // Close menu on outside click
    document.addEventListener('click', (e) => {
      if (!fab.contains(e.target)) {
        fab.querySelector('.ig-fab-menu').style.display = 'none';
      }
    });
  }

  // ─── Process Email Rows ─────────────────────────────────────

  function processNewEmailRows() {
    const rows = document.querySelectorAll('tr[id]:not([data-ig-injected])');

    rows.forEach((row) => {
      row.setAttribute(INJECTED_ATTR, 'true');

      // Try to find the sender element
      const senderEl = row.querySelector('.yX.xY .yW span[email]');
      if (!senderEl) return;

      const email = senderEl.getAttribute('email');
      if (!email) return;

      // Check if this sender is in our subscription list
      chrome.storage.local.get(['ig_lastScan'], (result) => {
        const subs = result.ig_lastScan?.subscriptions || [];
        const match = subs.find((s) => s.from?.email === email);

        if (match) {
          // Add visual indicator
          const badge = document.createElement('span');
          badge.className = BADGE_CLASS;
          badge.title = `InboxGuard: ${match.count} emails from this sender. Click to unsubscribe.`;
          badge.textContent = '📧';
          badge.style.cssText = 'cursor:pointer;margin-left:4px;font-size:12px;opacity:0.7;';

          badge.addEventListener('click', (e) => {
            e.stopPropagation();
            e.preventDefault();

            if (confirm(`Unsubscribe from ${match.from.name || email}?\n\nThis sender has sent you ${match.count} emails.`)) {
              chrome.runtime.sendMessage({ action: 'unsubscribe', subscription: match }, (result) => {
                if (chrome.runtime.lastError || !result) {
                  showGmailNotification('Could not reach InboxGuard. Try opening the extension popup first.');
                  return;
                }
                if (result.success) {
                  badge.textContent = '✅';
                  badge.title = 'Unsubscribed!';
                  showGmailNotification(`Unsubscribed from ${match.from.name || email}`);
                } else {
                  showGmailNotification('Failed to unsubscribe. Try from the InboxGuard dashboard.');
                }
              });
            }
          });

          // Insert badge after sender name
          const container = senderEl.closest('.yW');
          if (container && !container.querySelector(`.${BADGE_CLASS}`)) {
            container.appendChild(badge);
          }
        }
      });
    });
  }

  // ─── Gmail Notification ─────────────────────────────────────

  function showGmailNotification(message) {
    // Remove any existing notification
    const existing = document.querySelector('.ig-notification');
    if (existing) existing.remove();

    const notif = document.createElement('div');
    notif.className = 'ig-notification';
    notif.innerHTML = `
      <div class="ig-notif-icon">
        <svg width="18" height="18" viewBox="0 0 28 28" fill="none">
          <path d="M7 11L14 7L21 11V17L14 21L7 17V11Z" stroke="#00C9A7" stroke-width="1.8" fill="none"/>
          <circle cx="14" cy="12" r="2" fill="#00C9A7"/>
        </svg>
      </div>
      <span class="ig-notif-text"></span>
      <button class="ig-notif-close">✕</button>
    `;
    notif.querySelector('.ig-notif-text').textContent = message;

    document.body.appendChild(notif);

    notif.querySelector('.ig-notif-close').addEventListener('click', () => notif.remove());

    // Auto remove after 5 seconds
    setTimeout(() => {
      if (notif.parentNode) {
        notif.style.opacity = '0';
        notif.style.transform = 'translateY(20px)';
        setTimeout(() => notif.remove(), 300);
      }
    }, 5000);
  }

  // ─── Start ──────────────────────────────────────────────────

  init();
})();

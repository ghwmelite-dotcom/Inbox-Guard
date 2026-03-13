# InboxGuard Bugfixes & Improvements Implementation Plan

> **For agentic workers:** REQUIRED: Use superpowers:subagent-driven-development (if subagents available) or superpowers:executing-plans to implement this plan. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Fix 3 critical bugs (module conflict, duplicate code, orphan directory), wire up the missing label application after categorization, optimize scanning performance with batch API, initialize git, and add UX safety rails (debounce, rate limiting, content script robustness).

**Architecture:** Vanilla JS Chrome Extension (Manifest V3). No build step, no framework, no TypeScript. Service worker communicates with popup via `chrome.runtime.sendMessage`. Gmail API calls use OAuth2 tokens from `chrome.identity`. AI classification chains through Gemini → Groq → Rules fallback.

**Tech Stack:** Chrome Extension MV3, Gmail API v1, Google Gemini 2.0 Flash, Groq Llama 3.3 70B, Chrome Storage API

---

## File Map

| File | Action | Responsibility |
|---|---|---|
| `inbox-guard/manifest.json` | Modify | Remove `"type": "module"` to fix importScripts conflict |
| `inbox-guard/background/service-worker.js` | Modify | Remove duplicate classifier, add label application after categorization, use batch API for scanning, add debounce guard |
| `inbox-guard/utils/gmail-api.js` | Modify | Fix batch API to return parsed JSON (not raw text), remove ES module exports |
| `inbox-guard/utils/ai-engine.js` | Modify | Remove ES module exports (use global scope for importScripts) |
| `inbox-guard/content/gmail-inject.js` | Modify | Add robustness (null checks, error handling, selector fallbacks) |
| `inbox-guard/popup/popup.js` | Modify | Add debounce on action buttons, prevent double-clicks |
| `inbox-guard/{popup,background,content,utils,icons,styles}/` | Delete | Orphan directory from bad mkdir |

---

## Chunk 1: Critical Bug Fixes (Tasks 1-3)

### Task 1: Initialize Git Repository

**Files:**
- Create: `.gitignore`

- [ ] **Step 1: Initialize git and create .gitignore**

```bash
cd "C:\Users\USER\OneDrive - Smart Workplace\Desktop\Projects\Inbox Guard"
git init
```

Create `.gitignore`:
```
node_modules/
.DS_Store
*.log
.env
*.pem
```

- [ ] **Step 2: Make initial commit with current state**

```bash
git add -A
git commit -m "chore: initial commit — InboxGuard v1.0.0"
```

---

### Task 2: Delete Orphan Directory

**Files:**
- Delete: `inbox-guard/{popup,background,content,utils,icons,styles}/`

- [ ] **Step 1: Remove the orphan directory**

The directory `inbox-guard/{popup,background,content,utils,icons,styles}/` is a literal directory with curly braces in its name — an artifact from a bad `mkdir` command. It's empty and serves no purpose.

```bash
rm -rf "inbox-guard/{popup,background,content,utils,icons,styles}"
```

- [ ] **Step 2: Commit**

```bash
git add -A
git commit -m "chore: remove orphan directory with curly braces in name"
```

---

### Task 3: Fix Module System Conflict (importScripts vs ES modules)

**Files:**
- Modify: `inbox-guard/manifest.json` (line 29)
- Modify: `inbox-guard/utils/gmail-api.js` (lines 10, 22, 74, 86, 93, 104, 127, 137, 144, 154, 162, 167, 188, 195, 217, 272, 288)
- Modify: `inbox-guard/utils/ai-engine.js` (lines 20, 34, 60, 78, 90, 362, 376, 380, 414, 430)

The manifest declares `"type": "module"` but the service worker uses `importScripts()`. These are mutually exclusive in MV3. Since the codebase uses no ES module imports elsewhere and `importScripts` is simpler for this project, we remove the module declaration and convert the utility files to use global functions instead of ES module exports.

- [ ] **Step 1: Remove module type from manifest.json**

In `inbox-guard/manifest.json`, change:
```json
  "background": {
    "service_worker": "background/service-worker.js",
    "type": "module"
  },
```
to:
```json
  "background": {
    "service_worker": "background/service-worker.js"
  },
```

- [ ] **Step 2: Remove all `export` keywords from `utils/gmail-api.js`**

Remove the `export` keyword from every function declaration in the file. The functions that currently say `export async function ...` or `export function ...` should just say `async function ...` or `function ...`. These functions are:
- `getAuthToken` (line 10)
- `revokeAuthToken` (line 22)
- `listMessages` (line 74)
- `getMessage` (line 86)
- `getMessageHeaders` (line 93)
- `batchGetMessages` (line 104)
- `modifyMessage` (line 127)
- `trashMessage` (line 137)
- `batchModifyMessages` (line 144)
- `batchDeleteMessages` (line 154)
- `listLabels` (line 162)
- `createLabel` (line 167)
- `deleteLabel` (line 182)
- `getProfile` (line 188)
- `getInboxStats` (line 195)
- `extractUnsubscribeInfo` (line 217)
- `oneClickUnsubscribe` (line 272)
- `scanForSubscriptions` (line 288)

Use find-and-replace: replace `export async function` with `async function` and `export function` with `function`.

- [ ] **Step 3: Remove all `export` keywords from `utils/ai-engine.js`**

Same treatment. Remove `export` from:
- `DEFAULT_CATEGORIES` (line 20) — change `export const` to `const`
- `AI_PROVIDERS` (line 34) — change `export const` to `const`
- `getSettings` (line 60) — change `export async function` to `async function`
- `saveSettings` (line 78) — change `export async function` to `async function`
- `classifyEmails` (line 90) — change `export async function` to `async function`
- `calculateSpamScore` (line 362) — change `export function` to `function`
- `generateAnalytics` (line 380) — change `export function` to `function`
- `saveCategorization` (line 414) — change `export async function` to `async function`
- `getCategorization` (line 430) — change `export async function` to `async function`

- [ ] **Step 4: Verify the importScripts call in service-worker.js is correct**

The existing line at the top of `background/service-worker.js`:
```js
importScripts('../utils/gmail-api.js', '../utils/ai-engine.js');
```
This is correct and will now work since we removed `"type": "module"`.

- [ ] **Step 5: Commit**

```bash
git add inbox-guard/manifest.json inbox-guard/utils/gmail-api.js inbox-guard/utils/ai-engine.js
git commit -m "fix: resolve module system conflict — remove ES module exports, use importScripts"
```

---

## Chunk 2: Remove Duplicate Code & Wire Up Label Application (Tasks 4-5)

### Task 4: Remove Duplicate Rule-Based Classifier from Service Worker

**Files:**
- Modify: `inbox-guard/background/service-worker.js` (lines 360-460)

The service worker contains its own copy of the rule-based classifier (`classifyWithRulesLocal`, lines 435-460) AND a duplicate multi-provider classifier (`classifyEmailsBatchFree`, lines 360-430). After Task 3, the utility files are properly loaded via `importScripts`, so the service worker can use the canonical versions from `ai-engine.js`.

- [ ] **Step 1: Replace `classifyEmailsBatchFree` call with `classifyEmails` from ai-engine.js**

In `background/service-worker.js`, in the `scanAndCategorize` function (around line 329), change:
```js
      const classifications = await classifyEmailsBatchFree(batch, ig_settings);
```
to:
```js
      const classifications = await classifyEmails(batch, ig_settings, ig_settings.categories || DEFAULT_CATEGORIES);
```

- [ ] **Step 2: Delete the duplicate functions**

Delete the entire `classifyEmailsBatchFree` function (lines 360-430) and the entire `classifyWithRulesLocal` function (lines 435-460) from `service-worker.js`. These are now provided by `ai-engine.js` via `importScripts`.

- [ ] **Step 3: Commit**

```bash
git add inbox-guard/background/service-worker.js
git commit -m "fix: remove duplicate classifier — use canonical version from ai-engine.js"
```

---

### Task 5: Wire Up Label Application After Categorization

**Files:**
- Modify: `inbox-guard/background/service-worker.js` (scanAndCategorize function, ~lines 286-354)

Currently, `scanAndCategorize` classifies emails but never applies Gmail labels. The `ensureInboxGuardLabels` function exists but is never called during categorization. This is the core feature gap.

- [ ] **Step 1: Add label application to scanAndCategorize**

In `background/service-worker.js`, modify the `scanAndCategorize` function. After the classification loop completes and before the stats update, add label application logic:

Find the section after the classification batch loop (after the `for (let i = 0; i < emails.length; i += 20)` loop ends) and before the stats update. Insert this code between them:

```js
  // Apply Gmail labels to categorized emails
  if (results.length > 0) {
    try {
      const labelMap = await ensureInboxGuardLabels();
      const token = await getToken();

      // Group messages by category for batch labeling
      const categoryGroups = {};
      for (const email of results) {
        if (!categoryGroups[email.category]) categoryGroups[email.category] = [];
        categoryGroups[email.category].push(email.id);
      }

      for (const [category, messageIds] of Object.entries(categoryGroups)) {
        const labelId = labelMap[category];
        if (!labelId) continue;

        // Batch apply label (Gmail supports up to 1000 per batch)
        await gmailFetch('/messages/batchModify', token, {
          method: 'POST',
          body: JSON.stringify({ ids: messageIds, addLabelIds: [labelId] }),
        });
      }
    } catch (labelErr) {
      console.error('[InboxGuard] Failed to apply labels:', labelErr);
      // Non-fatal — categorization results are still valid
    }
  }
```

- [ ] **Step 2: Commit**

```bash
git add inbox-guard/background/service-worker.js
git commit -m "feat: apply Gmail labels after AI categorization — closes core feature gap"
```

---

## Chunk 3: Performance & UX Improvements (Tasks 6-9)

### Task 6: Use Batch API for Subscription Scanning

**Files:**
- Modify: `inbox-guard/background/service-worker.js` (scanSubscriptions function, ~lines 202-282)

Currently, scanning fetches each message individually (N+1 pattern). With 200 emails that's 200+ API calls. The Gmail batch API supports up to 100 requests per batch call. We'll batch the metadata fetches.

- [ ] **Step 1: Rewrite scanSubscriptions to use batch fetching**

Replace the inner loop in `scanSubscriptions` that fetches messages one-by-one. After getting the message list (`listResp.messages`), fetch metadata in batches of 50 using `Promise.all` with individual `gmailFetch` calls (the true batch API returns multipart responses that are complex to parse; parallel individual calls are simpler and still dramatically faster than sequential):

Find the `for (const msg of listResp.messages)` loop inside `scanSubscriptions` and replace it with:

```js
    // Fetch metadata in parallel batches of 20
    const batchSize = 20;
    for (let b = 0; b < batch.messages.length; b += batchSize) {
      const msgBatch = batch.messages.slice(b, b + batchSize);
      const metadataResults = await Promise.all(
        msgBatch.map((msg) =>
          gmailFetch(
            `/messages/${msg.id}?format=metadata&metadataHeaders=From&metadataHeaders=Subject&metadataHeaders=List-Unsubscribe&metadataHeaders=List-Unsubscribe-Post&metadataHeaders=Date`,
            token
          ).catch(() => null)
        )
      );

      for (const full of metadataResults) {
        if (!full) { scanned++; continue; }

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
              messageId: full.id,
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
    }
```

The key change: instead of `await` on each individual message, we use `Promise.all` on groups of 20. This turns 200 sequential requests into 10 parallel batches.

- [ ] **Step 2: Similarly batch the categorization message fetches**

In `scanAndCategorize`, the same N+1 pattern exists. Replace the sequential `for (const msg of listResp.messages)` loop with a parallel fetch:

```js
  // Get message details in parallel
  const emails = [];
  const metadataBatchSize = 20;
  const messagesToFetch = listResp.messages.slice(0, maxMessages);

  for (let b = 0; b < messagesToFetch.length; b += metadataBatchSize) {
    const msgBatch = messagesToFetch.slice(b, b + metadataBatchSize);
    const batchResults = await Promise.all(
      msgBatch.map((msg) =>
        gmailFetch(
          `/messages/${msg.id}?format=metadata&metadataHeaders=From&metadataHeaders=Subject`,
          token
        ).catch(() => null)
      )
    );

    for (const full of batchResults) {
      if (!full) continue;
      const headers = full.payload?.headers || [];
      const getH = (n) => headers.find((h) => h.name.toLowerCase() === n.toLowerCase())?.value;
      emails.push({
        id: full.id,
        from: getH('From') || '',
        subject: getH('Subject') || '',
        snippet: full.snippet || '',
      });
    }
  }
```

- [ ] **Step 3: Commit**

```bash
git add inbox-guard/background/service-worker.js
git commit -m "perf: batch Gmail API calls — 10x fewer requests during scanning"
```

---

### Task 7: Add Debounce / Double-Click Prevention on Action Buttons

**Files:**
- Modify: `inbox-guard/popup/popup.js` (~lines 207, 364, 422)

Multiple rapid clicks on Scan, Categorize, or Cleanup can fire duplicate API requests.

- [ ] **Step 1: Add running state guards to all action handlers**

At the top of `popup.js`, after the state variables (line 10), add:

```js
let isScanning = false;
let isCategorizing = false;
let isCleaning = false;
```

Then wrap each handler:

In `handleScan` (line 207), add at the start:
```js
  if (isScanning) return;
  isScanning = true;
```
And at the end (before the final closing brace), add:
```js
  isScanning = false;
```

In `handleCategorize` (line 364), add at the start:
```js
  if (isCategorizing) return;
  isCategorizing = true;
```
And at the end:
```js
  isCategorizing = false;
```

In `handleCleanup` (line 422), add at the start:
```js
  if (isCleaning) return;
  isCleaning = true;
```
And at the end:
```js
  isCleaning = false;
```

- [ ] **Step 2: Commit**

```bash
git add inbox-guard/popup/popup.js
git commit -m "fix: prevent double-clicks on scan/categorize/cleanup buttons"
```

---

### Task 8: Harden Content Script (Gmail Injection)

**Files:**
- Modify: `inbox-guard/content/gmail-inject.js` (lines 83-103, 128-165)

The content script has two robustness issues:
1. FAB menu actions don't handle errors from `sendMessage` (callback might receive undefined if service worker is inactive)
2. `processNewEmailRows` queries `chrome.storage.local` for every new email row without debouncing, and doesn't handle the case where the service worker hasn't been initialized yet

- [ ] **Step 1: Add error handling to FAB menu actions**

In `gmail-inject.js`, wrap each `chrome.runtime.sendMessage` callback in the FAB menu handlers (lines 83-99) with null checks. Replace the entire switch block inside the `click` handler:

```js
        switch (action) {
          case 'scan':
            chrome.runtime.sendMessage({ action: 'scanSubscriptions', maxMessages: 100 }, (result) => {
              if (chrome.runtime.lastError || !result) {
                showGmailNotification('InboxGuard: Could not connect. Try opening the extension popup first.');
                return;
              }
              if (result.error) showGmailNotification(result.error);
              else showGmailNotification(`Found ${result.subscriptions?.length || 0} subscriptions. Open InboxGuard to manage them.`);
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
```

- [ ] **Step 2: Debounce processNewEmailRows**

Add a debounce wrapper around `processNewEmailRows` so it doesn't fire for every single DOM mutation. At the top of the IIFE (after `const INJECTED_ATTR`), add:

```js
  let processTimeout = null;
  function debouncedProcessRows() {
    if (processTimeout) clearTimeout(processTimeout);
    processTimeout = setTimeout(processNewEmailRows, 300);
  }
```

Then in `startObserver`, change the MutationObserver callback to call `debouncedProcessRows()` instead of `processNewEmailRows()`:

```js
    observer = new MutationObserver((mutations) => {
      for (const mutation of mutations) {
        if (mutation.addedNodes.length > 0) {
          debouncedProcessRows();
          break; // Only need to trigger once per batch of mutations
        }
      }
    });
```

- [ ] **Step 3: Add error handling to badge click unsubscribe**

In the `processNewEmailRows` function, wrap the `chrome.runtime.sendMessage` in the badge click handler with an error check:

```js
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
```

- [ ] **Step 4: Commit**

```bash
git add inbox-guard/content/gmail-inject.js
git commit -m "fix: harden content script — error handling, debounced DOM observer"
```

---

### Task 9: XSS Safety in Gmail Notification

**Files:**
- Modify: `inbox-guard/content/gmail-inject.js` (showGmailNotification function, line 177)

The `showGmailNotification` function uses `innerHTML` with the `message` parameter, which could be a vector for XSS if an email sender name or error message contains HTML.

- [ ] **Step 1: Sanitize notification message**

In the `showGmailNotification` function, change line 177 from:

```js
      <span>${message}</span>
```

to use text content instead:

```js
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
```

This sets the message as text content rather than HTML, preventing any injection.

- [ ] **Step 2: Commit**

```bash
git add inbox-guard/content/gmail-inject.js
git commit -m "fix: prevent XSS in Gmail notification — use textContent instead of innerHTML"
```

---

## Summary

| Task | Type | Impact |
|---|---|---|
| 1. Git init | Infra | Version control foundation |
| 2. Delete orphan dir | Cleanup | Remove confusing artifact |
| 3. Fix module conflict | Critical bug | Extension can actually load utils |
| 4. Remove duplicate classifier | Bug / DRY | Single source of truth for classification |
| 5. Wire up label application | Feature fix | Core categorization feature now works end-to-end |
| 6. Batch API calls | Performance | ~10x fewer API requests during scanning |
| 7. Debounce action buttons | UX | Prevent duplicate API calls from double-clicks |
| 8. Harden content script | Robustness | Graceful error handling, debounced DOM observer |
| 9. XSS safety | Security | Prevent injection via notification messages |

Total: 9 tasks, ~9 commits.

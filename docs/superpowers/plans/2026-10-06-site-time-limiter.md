# Site Time Limiter Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build an unpacked Manifest V3 extension for Chrome and Arc that counts focused active-tab time per configured domain and strictly blocks exhausted sites until the next local day.

**Architecture:** Keep deterministic domain, state, and blocking-rule logic in small ES modules with no Chrome dependency. A Manifest V3 service worker adapts Chrome tab/window/alarm/storage/DNR events to those modules; popup, options, and blocked pages read or mutate state through typed message commands.

**Tech Stack:** Manifest V3, plain HTML/CSS/JavaScript ES modules, Chrome Extensions APIs, Node.js built-in test runner (`node --test`), no runtime dependencies.

**Spec:** `docs/superpowers/specs/2026-10-06-site-time-limiter-design.md`

## Global Constraints

- Support Google Chrome and Arc Browser with Manifest V3 extension support.
- Keep all settings and usage in `chrome.storage.local`; make no external network requests.
- Use a Russian-language UI and no runtime libraries.
- Count time only for an HTTP(S) site in the active tab of the focused normal browser window.
- Apply a rule to its exact domain and all subdomains; reject duplicate and overlapping rules.
- Enforce limits from 1 to 1440 minutes and reset on the computer's local calendar day.
- Provide no snooze, temporary unlock, or continue action on the blocked page.
- Defer increases and deletions of already-blocked rules until the next local day; apply decreases immediately.
- Treat DNR dynamic rules as derived state and rebuild them from stored state.

## Review Focus

- Internationalized domains: Unicode input must normalize to the same ASCII hostname Chrome matches, or fail with a Russian validation message.
- Service-worker restart during an active session: elapsed time must resume from a persisted checkpoint without double counting.
- Local clock/timezone movement in either direction: reconciliation must produce one current date bucket and never negative usage.
- Concurrent options pages: mutations must reload the latest state before writing so a stale page cannot erase another edit.
- DNR/storage failure: the UI must report an operation error and the worker must not claim a rule is unblocked when its browser rule remains installed.

---

## File Map

- `package.json` — project metadata and verification scripts.
- `manifest.json` — Manifest V3 entry points and permissions.
- `src/core/domain.js` — hostname normalization, matching, and overlap validation.
- `src/core/state.js` — versioned state creation, daily rollover, usage accrual, and strict mutations.
- `src/core/blocking.js` — deterministic DNR rule generation and diffing.
- `src/shared/chrome-api.js` — Promise-based storage, tab/window, alarm, and DNR adapters.
- `src/shared/messages.js` — message command constants and response helpers.
- `src/background/service-worker.js` — event orchestration and serialized state transactions.
- `src/ui/format.js` — Russian time/date/status formatting shared by pages.
- `src/ui/popup.{html,css,js}` — current-day overview.
- `src/ui/options.{html,css,js}` — add/edit/delete settings workflow.
- `src/ui/blocked.{html,css,js}` — strict block screen keyed by rule ID.
- `src/ui/theme.css` — shared tokens, accessibility, and light/dark styling.
- `tests/*.test.js` — Node tests for every pure module and manifest integrity.
- `README.md` — install, use, permissions, strictness boundary, and manual acceptance steps.

### Task 1: Project shell and domain rules

**Files:**
- Create: `package.json`
- Create: `src/core/domain.js`
- Create: `tests/domain.test.js`

**Interfaces:**
- Produces: `normalizeDomain(input: string): string`, `hostnameMatches(hostname: string, domain: string): boolean`, `domainsOverlap(a: string, b: string): boolean`, `validateNewDomain(input: string, existingDomains: string[]): { ok: true, domain: string } | { ok: false, code: string }`.

- [ ] **Step 1: Create the Node test shell and failing normalization tests**

Add `package.json` with `"type": "module"` and `"test": "node --test tests/*.test.js"`. In `tests/domain.test.js`, assert protocol/path/port/credentials/`www.` cleanup, lowercase, trailing-dot cleanup, Unicode-to-punycode normalization, malformed hostname rejection, label boundary matching, duplicate rejection, and parent/child overlap rejection.

- [ ] **Step 2: Run the domain test and verify RED**

Run: `npm test -- --test-name-pattern="domain|hostname|overlap"`
Expected: FAIL because `src/core/domain.js` does not exist.

- [ ] **Step 3: Implement the domain interfaces**

Use the built-in `URL` parser, normalize through `URL.hostname`, reject non-HTTP(S) explicit schemes, IP addresses, localhost, empty labels, labels over 63 characters, and hostnames over 253 characters. Matching must be `hostname === domain || hostname.endsWith('.' + domain)`.

- [ ] **Step 4: Run the complete suite and verify GREEN**

Run: `npm test`
Expected: all domain tests PASS with zero failures.

- [ ] **Step 5: Commit**

```bash
git add package.json src/core/domain.js tests/domain.test.js
git commit -m "feat: add domain validation core"
```

### Task 2: Daily usage and strict state transitions

**Files:**
- Create: `src/core/state.js`
- Create: `tests/state.test.js`

**Interfaces:**
- Consumes: `normalizeDomain`, `domainsOverlap` from Task 1.
- Produces: `createState(dateKey: string): ExtensionState`, `localDateKey(timestampMs: number): string`, `reconcileDate(state: ExtensionState, nowMs: number): ExtensionState`, `accrueUsage(state: ExtensionState, ruleId: string, elapsedMs: number): ExtensionState`, `addRule(state, { id, domain, limitSeconds }): MutationResult`, `editRule(state, ruleId, { domain, limitSeconds }): MutationResult`, `deleteRule(state, ruleId): MutationResult`, `findMatchingRule(state, url): Rule | null`, `isRuleBlocked(rule): boolean`.
- State schema: `{ version: 1, dateKey, rules: Array<{ id, domain, limitSeconds, usedSeconds, pending: null | { type: 'edit', domain, limitSeconds } | { type: 'delete' } }> }`.

- [ ] **Step 1: Write failing state tests**

Assert: only matching rule accrues; usage is non-negative and capped at the limit; unsupported URLs do not match; rollover resets usage and applies pending changes; backward clock movement does not create negative time; decrease applies immediately; increase/deletion of a blocked rule becomes pending; unblocked edits/deletes apply immediately; a Unicode/ASCII equivalent or parent/child domain cannot be added.

- [ ] **Step 2: Run state tests and verify RED**

Run: `node --test tests/state.test.js`
Expected: FAIL because `src/core/state.js` does not exist.

- [ ] **Step 3: Implement the state interfaces**

Keep every transition immutable. Validate integer seconds in `60..86400`. Generate local date keys from local `Date` parts, not UTC. `reconcileDate` treats any different key as a rollover, applies pending mutations, and returns one current bucket.

- [ ] **Step 4: Run the complete suite and verify GREEN**

Run: `npm test`
Expected: domain and state tests PASS with zero failures.

- [ ] **Step 5: Commit**

```bash
git add src/core/state.js tests/state.test.js
git commit -m "feat: add daily limit state machine"
```

### Task 3: Derived DNR blocking rules

**Files:**
- Create: `src/core/blocking.js`
- Create: `tests/blocking.test.js`

**Interfaces:**
- Consumes: `isRuleBlocked(rule)` from Task 2.
- Produces: `dnrRuleId(ruleId: string): number`, `buildBlockingRules(state: ExtensionState, blockedPageBaseUrl: string): chrome.declarativeNetRequest.Rule[]`, `diffBlockingRules(currentRules, desiredRules): { removeRuleIds: number[], addRules: Rule[] }`.

- [ ] **Step 1: Write failing blocking-rule tests**

Assert one stable positive numeric ID per stable rule ID, no rule for available sites, a `main_frame` redirect for an exhausted exact domain plus subdomains, an absolute blocked-page URL containing an encoded `rule` query parameter, safe ASCII `urlFilter`, and a diff that replaces changed rules without touching unrelated IDs.

- [ ] **Step 2: Run blocking tests and verify RED**

Run: `node --test tests/blocking.test.js`
Expected: FAIL because `src/core/blocking.js` does not exist.

- [ ] **Step 3: Implement blocking-rule construction and diffing**

Use a deterministic 31-bit hash with collision detection across the desired set. Build each redirect URL from `chrome.runtime.getURL('src/ui/blocked.html')` supplied by the caller, then append `?rule=<encoded id>`. Use DNR domain anchoring and `resourceTypes: ['main_frame']`.

- [ ] **Step 4: Run the complete suite and verify GREEN**

Run: `npm test`
Expected: all tests PASS with zero failures.

- [ ] **Step 5: Commit**

```bash
git add src/core/blocking.js tests/blocking.test.js
git commit -m "feat: derive browser blocking rules"
```

### Task 4: Chrome adapters and background tracker

**Files:**
- Create: `src/shared/chrome-api.js`
- Create: `src/shared/messages.js`
- Create: `src/background/service-worker.js`
- Create: `tests/tracker.test.js`

**Interfaces:**
- Consumes: state and blocking interfaces from Tasks 2–3.
- Produces from `service-worker.js`: `createTracker(adapter): Tracker`, where `Tracker` exposes `handleActivityEvent(nowMs?: number): Promise<void>`, `handleAlarm(alarm): Promise<void>`, `handleMessage(message, sender): Promise<MessageResponse>`, and `initialize(): Promise<void>`; the production module instantiates it with the Chrome adapter.
- Message commands: `GET_STATE`, `ADD_RULE`, `EDIT_RULE`, `DELETE_RULE`; every response is `{ ok: true, data }` or `{ ok: false, error: { code, message } }`.

- [ ] **Step 1: Write failing tracker tests around an injected fake Chrome adapter**

Assert: focused normal window + active matching HTTP(S) tab starts a checkpoint; tab switch, URL change, focus loss, and alarm close exactly one elapsed interval; unfocused time is excluded; restart resumes from persisted checkpoint without double counting; local-date change reconciles before accrual; simultaneous events serialize; every mutation reloads current storage before writing; storage failure leaves DNR untouched; DNR failure rolls storage back to its prior state, retries the prior DNR projection, persists a visible `lastError`, and returns an error response.

- [ ] **Step 2: Run tracker tests and verify RED**

Run: `node --test tests/tracker.test.js`
Expected: FAIL because the background modules do not exist.

- [ ] **Step 3: Implement Promise adapters and serialized transactions**

Wrap `chrome.storage.local`, `chrome.tabs`, `chrome.windows`, `chrome.alarms`, and `chrome.declarativeNetRequest`. Keep a module-level transaction promise chain. Persist `{ ruleId, startedAtMs, checkpointAtMs } | null` and `lastError: null | { code, message, occurredAtMs }` alongside state, checkpoint at a one-minute alarm, and reconcile storage first. For mutations, save desired state, synchronize DNR atomically, clear `lastError`, and only then acknowledge; if DNR fails, restore prior state and prior DNR projection, persist `lastError`, and reject the mutation.

- [ ] **Step 4: Register Chrome events and initialization**

Register `runtime.onInstalled`, `runtime.onStartup`, `tabs.onActivated`, `tabs.onUpdated`, `windows.onFocusChanged`, `alarms.onAlarm`, and `runtime.onMessage`. On initialization create the periodic alarm, reconcile state, rebuild DNR rules, and inspect current focus/tab state.

- [ ] **Step 5: Run the complete suite and verify GREEN**

Run: `npm test`
Expected: all tests PASS with zero failures and no unhandled rejection output.

- [ ] **Step 6: Commit**

```bash
git add src/shared/chrome-api.js src/shared/messages.js src/background/service-worker.js tests/tracker.test.js
git commit -m "feat: track focused browsing time"
```

### Task 5: Settings page

**Files:**
- Create: `src/ui/theme.css`
- Create: `src/ui/format.js`
- Create: `src/ui/options.html`
- Create: `src/ui/options.css`
- Create: `src/ui/options.js`
- Create: `tests/format.test.js`
- Create: `tests/options-view.test.js`

**Interfaces:**
- Consumes: background message commands from Task 4.
- Produces: `formatDuration(seconds): string`, `formatEffectiveDate(dateKey): string`, `ruleFormToCommand(formData, existingRule?): Message`, `optionsViewModel(state): OptionsViewModel`.

- [ ] **Step 1: Write failing formatting and view-model tests**

Assert Russian singular/plural time output, 1- and 1440-minute boundaries, blocked/available labels, pending edit/delete labels with next-day date, initial rendering model, invalid domain/duplicate/overlap message mapping, and an operation failure that remains visible without clearing the form.

- [ ] **Step 2: Run UI model tests and verify RED**

Run: `node --test tests/format.test.js tests/options-view.test.js`
Expected: FAIL because UI modules do not exist.

- [ ] **Step 3: Implement formatting, semantic HTML, and controller**

Build a labelled domain/hours/minutes form and rules table/cards. Use message responses as the authority, reload after each successful mutation, preserve user input on errors, show pending effective dates, and provide keyboard-visible focus and `aria-live` feedback.

- [ ] **Step 4: Implement responsive light/dark styling**

Put color/spacing/focus tokens in `theme.css`; keep settings-specific layout in `options.css`. Do not communicate state by color alone.

- [ ] **Step 5: Run the complete suite and verify GREEN**

Run: `npm test`
Expected: all tests PASS with zero failures.

- [ ] **Step 6: Commit**

```bash
git add src/ui/theme.css src/ui/format.js src/ui/options.html src/ui/options.css src/ui/options.js tests/format.test.js tests/options-view.test.js
git commit -m "feat: add strict limit settings UI"
```

### Task 6: Popup and blocked page

**Files:**
- Create: `src/ui/popup.html`
- Create: `src/ui/popup.css`
- Create: `src/ui/popup.js`
- Create: `src/ui/blocked.html`
- Create: `src/ui/blocked.css`
- Create: `src/ui/blocked.js`
- Create: `tests/pages-view.test.js`

**Interfaces:**
- Consumes: `GET_STATE`, formatting helpers, and stored rule IDs.
- Produces: `popupViewModel(state): PopupViewModel`, `blockedViewModel(state, ruleId, nowMs): BlockedViewModel`.

- [ ] **Step 1: Write failing page view-model tests**

Assert popup progress and `used / limit` text, empty-state copy, blocked state text, sorting by domain, blocked page domain/allowance/next local midnight, safe fallback when the rule query is missing or stale, and absence of any bypass action.

- [ ] **Step 2: Run page tests and verify RED**

Run: `node --test tests/pages-view.test.js`
Expected: FAIL because popup/blocked modules do not exist.

- [ ] **Step 3: Implement popup and blocked page controllers**

Popup fetches state, renders status/progress, and opens the options page. Blocked page reads `rule` through `URLSearchParams`, fetches current state, and renders the rule or the generic strict-block fallback. Neither page mutates limits.

- [ ] **Step 4: Implement accessible responsive styling**

Reuse `theme.css`; size popup for a narrow toolbar surface and blocked page for a centered full tab. Progress uses text plus a native or ARIA-labelled indicator.

- [ ] **Step 5: Run the complete suite and verify GREEN**

Run: `npm test`
Expected: all tests PASS with zero failures.

- [ ] **Step 6: Commit**

```bash
git add src/ui/popup.html src/ui/popup.css src/ui/popup.js src/ui/blocked.html src/ui/blocked.css src/ui/blocked.js tests/pages-view.test.js
git commit -m "feat: add usage and block screens"
```

### Task 7: Manifest, package integrity, and user documentation

**Files:**
- Create: `manifest.json`
- Create: `tests/manifest.test.js`
- Create: `README.md`
- Modify: `package.json`

**Interfaces:**
- Consumes: all extension entry points from Tasks 4–6.
- Produces: an installable unpacked extension root and `npm run verify`.

- [ ] **Step 1: Write failing manifest integrity tests**

Assert Manifest V3, module service worker, popup/options entry points, `storage`, `tabs`, `alarms`, and `declarativeNetRequestWithHostAccess` permissions, HTTP(S) host permissions, web-accessible blocked page, existence of every referenced file, no remote script/style URLs, and parseable local HTML module references.

- [ ] **Step 2: Run manifest tests and verify RED**

Run: `node --test tests/manifest.test.js`
Expected: FAIL because `manifest.json` does not exist.

- [ ] **Step 3: Create the manifest and verification script**

Set the service worker to `src/background/service-worker.js` with `type: "module"`, configure action popup and options page, expose only the blocked-page resources needed by DNR, and add `"verify": "npm test"` to `package.json`.

- [ ] **Step 4: Document install, operation, permissions, and strictness boundary**

Write Russian instructions for Chrome and Arc unpacked installation, adding a site, interpreting pending changes, the local-data promise, how to uninstall, and the explicit fact that browser settings can disable the extension. Include the manual acceptance checklist from the spec.

- [ ] **Step 5: Run automated verification**

Run: `npm run verify`
Expected: all tests PASS with zero failures and no warnings.

- [ ] **Step 6: Load the unpacked extension and run manual acceptance checks**

In Chrome or Arc: load the repository root, add a one-minute rule, confirm focused-only accrual, switch tabs/windows, reach the limit, verify exact/subdomain redirects and no suffix false positive, restart the browser, inspect popup/options/blocked pages in light and dark mode, and use a temporary date-controlled test hook only in the unpacked build to exercise rollover. Record results in the final handoff; remove any test hook before commit.

- [ ] **Step 7: Inspect final diff and commit**

Run: `git diff --check && git status --short`
Expected: no whitespace errors; only intended manifest, documentation, and any final verified fixes are uncommitted.

```bash
git add manifest.json package.json tests/manifest.test.js README.md
git commit -m "docs: package and explain site limiter"
```

- [ ] **Step 8: Final verification**

Run: `npm run verify && git status --short`
Expected: all tests PASS; working tree is clean.

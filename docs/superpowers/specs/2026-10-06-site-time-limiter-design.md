# Site Time Limiter — Design Specification

## Goal

Build a local Chrome/Arc extension that limits daily time on configured websites. Time counts only while a matching site is open in the active tab of the focused browser window. Once a site's daily allowance is exhausted, the extension blocks that domain and its subdomains until the next local calendar day.

The block is strict inside the product: there is no snooze, temporary unlock, or continue button. A user can still disable or remove the extension through browser settings; preventing that would require device-level administration or a native application and is outside this project's scope.

## Supported Environment

- Google Chrome and Arc Browser with Manifest V3 extension support.
- Local, unpacked installation for the first version.
- Russian-language interface.
- No server, account, analytics, or external network requests.
- Incognito windows are outside the first version unless the user explicitly enables extension access in browser settings.

## User Experience

### Popup

The toolbar popup shows every configured site with:

- domain;
- time used and daily allowance, for example `32 из 45 мин`;
- a visual progress indicator;
- `Доступен` or `Заблокирован` status;
- a link to the settings page.

### Settings

The settings page provides:

- a form with domain, hours, and minutes;
- a list of configured rules;
- edit and delete controls;
- inline validation messages;
- a visible effective date for deferred changes.

Input is normalized by removing the protocol, credentials, port, path, query, fragment, leading `www.`, trailing dot, and surrounding whitespace. The stored rule is a lower-case hostname. Invalid hostnames, duplicate normalized domains, and limits outside 1–1440 minutes are rejected.

A rule applies to the exact domain and all of its subdomains. For example, `youtube.com` also covers `www.youtube.com` and `music.youtube.com`, but not `notyoutube.com`.

### Blocked Page

When a limit is exhausted, navigation to that site is redirected to an extension-owned blocked page. It shows:

- the blocked domain;
- the exhausted daily allowance;
- the next access time, at the start of the next local day.

The page has no bypass or continuation control.

### Strict Changes

Before a site becomes blocked, rule edits and deletion apply immediately. Once a rule is blocked for the current day:

- decreasing its limit applies immediately;
- increasing its limit is saved as a pending change and applies at the next local day;
- deletion is saved as a pending deletion and applies at the next local day.

Pending changes are displayed clearly in settings. Creating a broader or overlapping domain rule as a way to override an existing blocked rule is not supported; overlapping rules are rejected with an explanation.

## Architecture

The extension uses plain HTML, CSS, and JavaScript without runtime dependencies.

### Background Service Worker

The Manifest V3 background service worker:

- listens for tab activation and URL changes;
- listens for browser-window focus changes;
- maintains the current active tracking session;
- periodically checkpoints elapsed time through `chrome.alarms`;
- updates stored daily usage;
- detects limit exhaustion and synchronizes blocking rules;
- rolls state forward when the local date changes;
- rebuilds derived blocking rules after installation, startup, or service-worker restart.

Elapsed time is attributed only when all of these conditions hold:

1. a normal browser window is focused;
2. its active tab has an HTTP or HTTPS URL;
3. that URL matches a configured domain rule;
4. the rule is not already exhausted.

Only one site can accrue time at once. Events close the previous tracking interval before starting a new one. Alarm checkpoints bound the amount of time that can be lost if the browser or service worker stops unexpectedly. Sub-second precision is not a requirement.

### Storage

`chrome.storage.local` stores a versioned state object containing:

- configured rules and stable rule identifiers;
- limit in seconds;
- usage in seconds for the current local date;
- pending next-day edits or deletion;
- the date key used for daily rollover;
- the last safely persisted tracking checkpoint when applicable.

Usage and settings remain on the device. Blocking-rule identifiers are derived from stable rule identifiers so they can be recreated deterministically.

### Blocking

`chrome.declarativeNetRequest` dynamic rules redirect top-level HTTP and HTTPS navigations for exhausted domains and their subdomains to the extension's blocked page. Dynamic rules are treated as derived state: the service worker recreates them from storage rather than using them as the source of truth.

On daily rollover, the service worker:

1. closes any active interval at the date boundary;
2. resets usage for the new date;
3. applies pending edits and deletions;
4. removes obsolete blocking rules;
5. starts a new tracking interval if the current tab remains eligible.

## Data and State Rules

- Dates use the computer's local timezone and a local `YYYY-MM-DD` key.
- A local clock or timezone change triggers the same rollover reconciliation as other events.
- Usage never becomes negative and is capped at the configured limit for display and blocking decisions.
- If several rules could match a hostname, configuration validation rejects the overlap rather than relying on priority semantics.
- Unsupported URLs such as `chrome://`, `arc://`, extension pages, and local files never accrue usage.
- Storage or permission failures leave the existing known blocking state intact where possible and surface an error in the extension UI instead of silently discarding configuration.

## Visual Design

The UI is compact, calm, and functional:

- system font stack;
- accessible contrast and visible keyboard focus;
- semantic labels and buttons;
- layouts that work in a narrow popup and a wider settings page;
- automatic light and dark themes through `prefers-color-scheme`;
- progress communicates status with both color and text.

## Testing Strategy

Pure domain and state-transition logic is isolated from Chrome APIs and tested with Node's built-in test runner. Tests cover:

- domain normalization and rejection of invalid input;
- exact-domain and subdomain matching without suffix false positives;
- duplicate and overlapping-rule detection;
- focused active-tab time accrual;
- no accrual while the browser is unfocused;
- interval closing on tab, URL, and focus changes;
- limit exhaustion;
- local-day rollover;
- immediate decreases and deferred increases/deletions;
- reconstruction of derived blocking rules.

Integration-oriented checks validate that:

- `manifest.json` is valid Manifest V3 configuration;
- every referenced extension file exists;
- required permissions are declared;
- extension pages load without missing local resources;
- no remote scripts or services are required.

Manual acceptance checks in Chrome or Arc verify popup rendering, settings persistence, focused-time tracking, subdomain blocking, the blocked page, browser restart recovery, dark mode, and next-day rollover behavior.

## Acceptance Criteria

The first version is complete when a user can install the unpacked extension, configure a domain with a daily limit, see usage increase only while that site is the active tab in the focused browser window, and be redirected to a strict blocked page after the limit is consumed. The block must survive extension service-worker suspension and browser restart, then clear on the next local day while applying any deferred change.

## Out of Scope

- Password-protected or administrator-enforced settings.
- Protection against disabling, removing, or modifying the extension.
- Cloud synchronization or multi-device limits.
- Per-week schedules, category lists, pomodoro sessions, temporary bypasses, and usage history beyond the current day.
- Firefox or Safari packaging.
- Native applications or operating-system-level blocking.

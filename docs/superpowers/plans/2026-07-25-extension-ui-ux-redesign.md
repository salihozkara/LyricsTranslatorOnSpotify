# Lyrics Translator on Spotify UI/UX Redesign Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Deliver a polished, accessible Chrome and Firefox extension that translates Spotify lyrics, exposes clear action states, and manages languages safely from one source tree.

**Architecture:** Keep the extension framework-free and split pure state/validation logic, browser API adaptation, Spotify-page translation, popup presentation, and language management into focused classic scripts. Replace popup script injection with a content-script message contract, then produce Chrome and Firefox distributions by merging small manifest overlays with the loadable root manifest.

**Tech Stack:** Manifest V3, HTML, CSS, browser JavaScript, Chrome/Firefox WebExtension APIs, dependency-free Node.js build scripts, Node.js built-in test runner.

## Global Constraints

- Preserve Chrome and Firefox support from one source tree; do not use browser-specific branches.
- Keep the existing storage keys `defaultTargetLanguage`, `lyricsColor`, `autoTranslate`, `disabledLanguages`, and `customLanguages`.
- Do not automatically remove or rewrite existing stored custom languages.
- Keep all product copy in English.
- Do not add React unless framework-free modules become demonstrably unclear; this plan does not require React.
- Insert translated and user-entered content with DOM APIs and `textContent`, never interpolated `innerHTML`.
- Keep the existing Google Translate endpoint; replacing the translation backend is out of scope.
- Generated `dist/chrome` and `dist/firefox` artifacts must not be committed.
- All interactive controls must be keyboard accessible, have visible focus, and be at least 40 pixels tall.

## File Structure

- `app-core.js`: pure settings, language, URL, validation, filtering, and result-summary functions; browser global plus CommonJS export for tests.
- `platform.js`: Promise-based adapter over callback-style `chrome` and Promise-style `browser` WebExtension APIs.
- `common.js`: Spotify lyric DOM discovery and translation operations; exports functions for Node tests and exposes browser globals for the content script.
- `content.js`: lyric observer plus the popup/content message bridge.
- `popup.html`, `styles.css`, `popup.js`: popup semantics, visual system, rendering, persistence, and action orchestration.
- `editLanguages.html`, `editLanguages.css`, `editLanguages.js`: searchable language-management screen and safe custom-language editing.
- `manifest.json`: shared, Chrome-loadable manifest.
- `manifests/chrome.json`, `manifests/firefox.json`: browser-specific manifest overlays.
- `scripts/build.mjs`: dependency-free distribution builder.
- `tests/*.test.js`: Node tests for pure logic, adapter behavior, translation responses, and manifest output.
- `README.md`: product, permissions, development, browser loading, and packaging documentation.
- `.gitignore`: generated distribution exclusion.

---

### Task 1: Shared application core and test foundation

**Files:**
- Create: `package.json`
- Create: `app-core.js`
- Create: `tests/app-core.test.js`

**Interfaces:**
- Produces: `globalThis.AppCore` and `module.exports` with:
  - `DEFAULT_SETTINGS: { defaultTargetLanguage: string, lyricsColor: string, autoTranslate: boolean, disabledLanguages: string[], customLanguages: Array<{name: string, code: string}> }`
  - `normalizeLanguageCode(value: unknown): string`
  - `normalizeSettings(raw: object, browserLanguage?: string): object`
  - `validateCustomLanguage(draft, existing, originalCode?): { valid: boolean, value?: {name: string, code: string}, error?: string }`
  - `filterLanguages(items, query): Array<object>`
  - `getAvailableLanguages(builtIn, custom, disabled): Array<object>`
  - `isSpotifyUrl(url: string): boolean`
  - `summarizeTranslationResults(results): { translated: number, skipped: number, failed: number, total: number, state: string }`

- [ ] **Step 1: Add the Node test command and write failing core tests**

Create `package.json`:

```json
{
  "name": "lyrics-translator-on-spotify",
  "version": "1.2.2",
  "private": true,
  "scripts": {
    "test": "node --test",
    "build": "node scripts/build.mjs",
    "check": "npm test && npm run build"
  },
  "engines": {
    "node": ">=20"
  }
}
```

Create `tests/app-core.test.js` with Node assertions covering these exact cases:

```js
const test = require("node:test");
const assert = require("node:assert/strict");
const {
  normalizeSettings,
  validateCustomLanguage,
  filterLanguages,
  getAvailableLanguages,
  isSpotifyUrl,
  summarizeTranslationResults,
} = require("../app-core.js");

test("normalizes missing settings without discarding existing custom languages", () => {
  const legacy = [{ name: "Legacy", code: "legacy_code" }];
  const result = normalizeSettings({ customLanguages: legacy }, "tr-TR");
  assert.equal(result.defaultTargetLanguage, "tr");
  assert.equal(result.lyricsColor, "#a78bfa");
  assert.equal(result.autoTranslate, false);
  assert.deepEqual(result.customLanguages, legacy);
  assert.deepEqual(result.disabledLanguages, []);
});

test("validates and normalizes a new language while rejecting duplicates", () => {
  assert.deepEqual(
    validateCustomLanguage({ name: "  Klingon  ", code: " TLH " }, []),
    { valid: true, value: { name: "Klingon", code: "tlh" } }
  );
  assert.equal(
    validateCustomLanguage(
      { name: "Turkish copy", code: "TR" },
      [{ name: "Türkçe", code: "tr" }]
    ).error,
    "That language code already exists."
  );
});

test("allows an existing custom language to retain its own code while editing", () => {
  const result = validateCustomLanguage(
    { name: "Klingon updated", code: "tlh" },
    [{ name: "Klingon", code: "tlh" }],
    "tlh"
  );
  assert.equal(result.valid, true);
});

test("filters by name and code without case sensitivity", () => {
  const items = [{ name: "Türkçe", code: "tr" }, { name: "English", code: "en" }];
  assert.deepEqual(filterLanguages(items, " EN "), [items[1]]);
  assert.deepEqual(filterLanguages(items, "türk"), [items[0]]);
});

test("merges enabled built-in and custom languages without duplicate codes", () => {
  const result = getAvailableLanguages(
    [{ name: "English", code: "en" }, { name: "Türkçe", code: "tr" }],
    [{ name: "English custom", code: "EN" }, { name: "Klingon", code: "tlh" }],
    ["tr"]
  );
  assert.deepEqual(result, [
    { name: "English", code: "en" },
    { name: "Klingon", code: "tlh", isCustom: true },
  ]);
});

test("recognizes only http and https open.spotify.com pages", () => {
  assert.equal(isSpotifyUrl("https://open.spotify.com/lyrics"), true);
  assert.equal(isSpotifyUrl("http://open.spotify.com/track/1"), true);
  assert.equal(isSpotifyUrl("https://example.com/?next=open.spotify.com"), false);
  assert.equal(isSpotifyUrl("chrome://extensions"), false);
});

test("summarizes translated, skipped, and failed lyric lines", () => {
  assert.deepEqual(
    summarizeTranslationResults(["translated", "skipped", "failed", "translated"]),
    { translated: 2, skipped: 1, failed: 1, total: 4, state: "partial" }
  );
  assert.equal(summarizeTranslationResults([]).state, "empty");
  assert.equal(summarizeTranslationResults(["skipped"]).state, "unchanged");
});
```

- [ ] **Step 2: Run the tests and verify the missing-module failure**

Run: `npm test`

Expected: FAIL because `../app-core.js` does not exist.

- [ ] **Step 3: Implement the pure application core**

Implement `app-core.js` as an IIFE that returns the listed API, assigns it to `globalThis.AppCore`, and assigns `module.exports` when CommonJS is present.

Use these concrete rules:

```js
const DEFAULT_SETTINGS = Object.freeze({
  defaultTargetLanguage: "en",
  lyricsColor: "#a78bfa",
  autoTranslate: false,
  disabledLanguages: [],
  customLanguages: [],
});

function normalizeLanguageCode(value) {
  return String(value ?? "").trim().toLowerCase();
}

function normalizeSettings(raw = {}, browserLanguage = "en") {
  const browserCode = normalizeLanguageCode(browserLanguage).split("-")[0] || "en";
  return {
    defaultTargetLanguage:
      normalizeLanguageCode(raw.defaultTargetLanguage) || browserCode,
    lyricsColor:
      typeof raw.lyricsColor === "string" && /^#[0-9a-f]{6}$/i.test(raw.lyricsColor)
        ? raw.lyricsColor
        : DEFAULT_SETTINGS.lyricsColor,
    autoTranslate: raw.autoTranslate === true,
    disabledLanguages: Array.isArray(raw.disabledLanguages)
      ? [...raw.disabledLanguages]
      : [],
    customLanguages: Array.isArray(raw.customLanguages)
      ? [...raw.customLanguages]
      : [],
  };
}
```

Use `/^[a-z][a-z0-9-]{0,14}$/i` for newly saved language codes. Empty name/code, invalid code, and case-insensitive duplicates must return respectively:

```text
Enter a language name.
Enter a language code.
Use a valid language code, such as en, pt-BR, or tlh.
That language code already exists.
```

`summarizeTranslationResults` state precedence is `empty`, `failed`, `partial`, `translated`, then `unchanged`.

- [ ] **Step 4: Run the core tests**

Run: `npm test`

Expected: 7 tests pass and 0 fail.

- [ ] **Step 5: Commit the core**

```powershell
git add -- package.json app-core.js tests/app-core.test.js
git commit -m "test: add extension core and validation"
```

---

### Task 2: Translation engine and content-script message contract

**Files:**
- Modify: `common.js`
- Modify: `content.js`
- Modify: `manifest.json`
- Create: `tests/common.test.js`

**Interfaces:**
- Consumes: `AppCore.summarizeTranslationResults`.
- Produces from `common.js`:
  - `translateText(text, targetLanguage, fetchImpl?): Promise<string>`
  - `translateLyrics(element, targetLanguage, lyricsColor, translateImpl?): Promise<"translated"|"skipped"|"failed">`
  - `translateSongLyrics(targetLanguage, lyricsColor, root?): Promise<TranslationSummary>`
  - `resetSongLyrics(root?): Promise<TranslationSummary>`
  - `changeColor(color, root?): Promise<TranslationSummary>`
- Produces message requests:
  - `{ type: "lyrics:translate", targetLanguage: string, lyricsColor: string }`
  - `{ type: "lyrics:reset" }`
  - `{ type: "lyrics:color", lyricsColor: string }`
- Produces message response: `{ ok: true, summary }` or `{ ok: false, error: string }`.

- [ ] **Step 1: Write failing translation response tests**

Create `tests/common.test.js`:

```js
const test = require("node:test");
const assert = require("node:assert/strict");
global.AppCore = require("../app-core.js");
const { translateText } = require("../common.js");

test("joins Google translation response fragments", async () => {
  const fetchImpl = async () => ({
    ok: true,
    json: async () => [[["Merhaba", "Hello"], [" dünya", " world"]]],
  });
  assert.equal(await translateText("Hello world", "tr", fetchImpl), "Merhaba dünya");
});

test("throws an actionable error for a failed response", async () => {
  const fetchImpl = async () => ({ ok: false, status: 429 });
  await assert.rejects(
    () => translateText("Hello", "tr", fetchImpl),
    /Translation service returned 429/
  );
});

test("throws when the response has no translated text", async () => {
  const fetchImpl = async () => ({ ok: true, json: async () => [] });
  await assert.rejects(
    () => translateText("Hello", "tr", fetchImpl),
    /Translation service returned no text/
  );
});
```

- [ ] **Step 2: Run the translation tests and verify failure**

Run: `node --test tests/common.test.js`

Expected: FAIL because `common.js` does not export the testable translation API and does not reject non-OK responses.

- [ ] **Step 3: Refactor translation behavior to return structured outcomes**

In `common.js`:

- keep `SongLyricsSelector` and the current Google endpoint;
- check `response.ok` before parsing;
- parse response fragments safely and throw if no text is returned;
- create inserted translations with `document.createElement("p")`, `className = "lyrics-translator-line"`, `textContent`, and `style.color`;
- use a `data-lyrics-translator-language` attribute on the lyric container;
- remove that attribute when a translation fails so the line can be retried;
- return one of the three line result strings from `translateLyrics`;
- aggregate line results through `AppCore.summarizeTranslationResults`;
- expose the functions as browser globals and as `module.exports` for Node.

Do not call `.toString()` on a missing translation. Treat an identical translated string as `skipped`.

- [ ] **Step 4: Replace popup injection dependencies with a message listener**

In `content.js`, retain mutation observation but register:

```js
const extensionRuntime =
  globalThis.browser?.runtime ?? globalThis.chrome?.runtime;

extensionRuntime.onMessage.addListener((message, _sender, sendResponse) => {
  const run = async () => {
    switch (message?.type) {
      case "lyrics:translate":
        return translateSongLyrics(message.targetLanguage, message.lyricsColor);
      case "lyrics:reset":
        return resetSongLyrics();
      case "lyrics:color":
        return changeColor(message.lyricsColor);
      default:
        throw new Error("Unsupported extension action.");
    }
  };

  run()
    .then((summary) => sendResponse({ ok: true, summary }))
    .catch((error) => sendResponse({ ok: false, error: error.message }));
  return true;
});
```

Update auto-translation to use normalized defaults and catch failures without stopping future mutation handling.

Update `manifest.json` so `content_scripts[0].js` is exactly:

```json
["app-core.js", "common.js", "content.js"]
```

Remove the no-longer-required `scripting` permission. Keep `activeTab` and `storage`.

- [ ] **Step 5: Run translation and core tests**

Run: `npm test`

Expected: 10 tests pass and 0 fail.

- [ ] **Step 6: Commit the message-based translation engine**

```powershell
git add -- common.js content.js manifest.json tests/common.test.js
git commit -m "refactor: add reliable lyric translation messaging"
```

---

### Task 3: Cross-browser API adapter

**Files:**
- Create: `platform.js`
- Create: `tests/platform.test.js`
- Modify: `popup.html`
- Modify: `editLanguages.html`

**Interfaces:**
- Produces `globalThis.ExtensionPlatform.create(apiRoot?)`.
- Adapter methods:
  - `getSettings(keys): Promise<object>`
  - `setSettings(values): Promise<void>`
  - `getActiveTab(): Promise<{id?: number, url?: string}>`
  - `sendTabMessage(tabId, message): Promise<object>`
  - `openPage(path): Promise<void>`

- [ ] **Step 1: Write failing callback and Promise adapter tests**

Create `tests/platform.test.js` with two fake API roots. The callback fake must set `runtime.lastError` during a failed message and verify rejection with that message. The Promise fake must return promises directly.

Use these assertions:

```js
const test = require("node:test");
const assert = require("node:assert/strict");
const { create } = require("../platform.js");

test("wraps callback-style Chrome storage and tabs", async () => {
  const calls = [];
  const chrome = {
    runtime: { lastError: null, getURL: (path) => `chrome-extension://id/${path}` },
    storage: {
      sync: {
        get: (keys, done) => done({ autoTranslate: true }),
        set: (values, done) => { calls.push(values); done(); },
      },
    },
    tabs: {
      query: (_query, done) => done([{ id: 7, url: "https://open.spotify.com/" }]),
      sendMessage: (_id, _message, done) => done({ ok: true }),
      create: ({ url }, done) => done({ url }),
    },
  };
  const api = create({ chrome });
  assert.deepEqual(await api.getSettings(["autoTranslate"]), { autoTranslate: true });
  await api.setSettings({ autoTranslate: false });
  assert.deepEqual(calls, [{ autoTranslate: false }]);
  assert.equal((await api.getActiveTab()).id, 7);
});

test("uses Promise-style browser APIs", async () => {
  const browser = {
    runtime: { getURL: (path) => `moz-extension://id/${path}` },
    storage: { sync: { get: async () => ({ lyricsColor: "#fff000" }), set: async () => {} } },
    tabs: {
      query: async () => [{ id: 8, url: "https://open.spotify.com/" }],
      sendMessage: async () => ({ ok: true }),
      create: async () => ({}),
    },
  };
  assert.equal((await create({ browser }).getActiveTab()).id, 8);
});
```

- [ ] **Step 2: Run the adapter tests and verify failure**

Run: `node --test tests/platform.test.js`

Expected: FAIL because `platform.js` does not exist.

- [ ] **Step 3: Implement the adapter**

Use `apiRoot.browser` when present; otherwise use `apiRoot.chrome`. For Chrome, wrap callbacks and read `chrome.runtime.lastError` inside the callback. For Firefox, await the returned Promise. Reject with `Extension APIs are unavailable.` when neither namespace exists.

`openPage(path)` must call `tabs.create({ url: runtime.getURL(path) })`.

- [ ] **Step 4: Load the adapter before both page controllers**

In `popup.html`, load scripts in this order:

```html
<script src="locals.js"></script>
<script src="app-core.js"></script>
<script src="platform.js"></script>
<script src="popup.js"></script>
```

In `editLanguages.html`, load:

```html
<script src="locals.js"></script>
<script src="app-core.js"></script>
<script src="platform.js"></script>
<script src="editLanguages.js"></script>
```

Do not load `common.js` in the popup after the message migration.

- [ ] **Step 5: Run all tests**

Run: `npm test`

Expected: 12 tests pass and 0 fail.

- [ ] **Step 6: Commit the platform adapter**

```powershell
git add -- platform.js tests/platform.test.js popup.html editLanguages.html
git commit -m "feat: add cross-browser extension API adapter"
```

---

### Task 4: Popup redesign and action-state UX

**Files:**
- Modify: `popup.html`
- Modify: `styles.css`
- Modify: `popup.js`
- Create: `tests/popup-state.test.js`

**Interfaces:**
- Consumes: `AppCore.normalizeSettings`, `AppCore.getAvailableLanguages`, `AppCore.isSpotifyUrl`, `ExtensionPlatform.create`.
- Produces from `popup.js` for browser and CommonJS:
  - `getStatusPresentation(kind, summary?): { tone: string, label: string, detail: string }`
  - `getPopupViewModel(settings, builtInLanguages, tab): object`

- [ ] **Step 1: Write failing popup-state tests**

Create `tests/popup-state.test.js`:

```js
const test = require("node:test");
const assert = require("node:assert/strict");
global.AppCore = require("../app-core.js");
const { getStatusPresentation, getPopupViewModel } = require("../popup.js");

test("describes unsupported pages with an actionable message", () => {
  assert.deepEqual(getStatusPresentation("unsupported"), {
    tone: "neutral",
    label: "Open Spotify",
    detail: "Open lyrics on Spotify, then come back here.",
  });
});

test("describes partial translation without claiming full success", () => {
  const result = getStatusPresentation("partial", { translated: 4, failed: 1 });
  assert.equal(result.tone, "warning");
  assert.equal(result.label, "Partly translated");
  assert.match(result.detail, /4 lines translated/);
  assert.match(result.detail, /1 failed/);
});

test("disables translation outside Spotify and preserves configured values", () => {
  const model = getPopupViewModel(
    { defaultTargetLanguage: "tr", lyricsColor: "#123456", autoTranslate: true, disabledLanguages: [], customLanguages: [] },
    [{ name: "Türkçe", code: "tr" }],
    { id: 1, url: "https://example.com" }
  );
  assert.equal(model.canTranslate, false);
  assert.equal(model.targetLanguage, "tr");
  assert.equal(model.lyricsColor, "#123456");
});
```

`popup.js` must guard DOM startup with `if (typeof document !== "undefined")` so Node can import these pure functions.

- [ ] **Step 2: Run the popup-state tests and verify failure**

Run: `node --test tests/popup-state.test.js`

Expected: FAIL because the pure presentation functions do not exist.

- [ ] **Step 3: Replace popup markup with semantic sections**

Build `popup.html` around:

- `<main class="popup-shell">`;
- branded header with `icon-48.png`, title, and `#connectionStatus`;
- labeled `#languageSelect`;
- semantic switch input `#autoTranslateCheckbox`;
- color preview using `#lyricsColor`, preset buttons with `data-color`, and `#resetColorButton`;
- live status region `#actionStatus` with `role="status" aria-live="polite"`;
- `#translateButton`, `#resetButton`, and `#editLanguages`;

Retain existing control IDs used by storage migration. Add inline SVG icons with `aria-hidden="true"`; do not add an icon dependency.

- [ ] **Step 4: Implement the popup visual system**

In `styles.css`, define exact tokens:

```css
:root {
  color-scheme: dark;
  --bg: #09090b;
  --surface: #151518;
  --surface-raised: #1d1d21;
  --border: rgba(255, 255, 255, 0.1);
  --text: #f7f7f5;
  --muted: #a1a1aa;
  --accent: #1ed760;
  --accent-strong: #16b84e;
  --translation: #a78bfa;
  --danger: #fb7185;
  --warning: #fbbf24;
  --focus: #8bdbff;
  --radius-lg: 18px;
  --radius-md: 12px;
}
```

Use `width: min(368px, 100vw)`, a minimum body width of 320 pixels, 40-pixel controls, a 48-pixel primary action, `:focus-visible` rings, hover/pressed/disabled states, and `@media (prefers-reduced-motion: reduce)`.

- [ ] **Step 5: Implement popup initialization and actions**

On `DOMContentLoaded`:

1. create the platform adapter;
2. read all five settings keys and query the active tab with `Promise.all`;
3. normalize settings and populate active languages;
4. render the initial status based on `AppCore.isSpotifyUrl(tab.url)`;
5. persist control changes immediately;
6. send `lyrics:translate`, `lyrics:reset`, and `lyrics:color` messages;
7. keep only one action in flight;
8. map message summaries to status presentations;
9. open `editLanguages.html` through `platform.openPage`.

If the stored target language is no longer available, select and persist the first available language. Enabling auto-translate on a supported Spotify tab must immediately send one `lyrics:translate` message.

Use `try/catch/finally` for actions. Surface injection/receiver errors as:

```text
Spotify is not ready yet. Refresh the Spotify tab and try again.
```

Color presets must be `#a78bfa`, `#1ed760`, `#60a5fa`, and `#f59e0b`. Reset color must restore `#a78bfa`.

- [ ] **Step 6: Run popup and full unit tests**

Run: `npm test`

Expected: 15 tests pass and 0 fail.

- [ ] **Step 7: Perform a static popup smoke check**

Use the browser automation context to install this API shape with an initialization script before opening `popup.html`:

```js
window.chrome = {
  runtime: {
    lastError: null,
    getURL: (path) => new URL(path, location.href).href,
  },
  storage: {
    sync: {
      get: (_keys, done) => done({
        defaultTargetLanguage: "tr",
        lyricsColor: "#a78bfa",
        autoTranslate: false,
        disabledLanguages: [],
        customLanguages: [],
      }),
      set: (_values, done) => done(),
    },
  },
  tabs: {
    query: (_query, done) =>
      done([{ id: 1, url: "https://open.spotify.com/track/test" }]),
    sendMessage: (_id, message, done) =>
      done({
        ok: true,
        summary:
          message.type === "lyrics:translate"
            ? { translated: 4, skipped: 0, failed: 0, total: 4, state: "translated" }
            : { translated: 0, skipped: 0, failed: 0, total: 0, state: "empty" },
      }),
    create: (_options, done) => done({}),
  },
};
```

Verify at 320 and 368 pixels:

- no horizontal overflow;
- the primary action is visually dominant;
- unsupported state disables translate/reset;
- tab order follows visual order;
- preset and custom colors update the sample;
- status text changes for loading, success, partial, and failure.

Do not commit the temporary harness.

- [ ] **Step 8: Commit the popup redesign**

```powershell
git add -- popup.html styles.css popup.js tests/popup-state.test.js
git commit -m "feat: redesign the translation popup"
```

---

### Task 5: Searchable language management

**Files:**
- Modify: `editLanguages.html`
- Modify: `editLanguages.css`
- Modify: `editLanguages.js`
- Create: `tests/language-view.test.js`

**Interfaces:**
- Consumes: `AppCore.normalizeSettings`, `AppCore.validateCustomLanguage`, `AppCore.filterLanguages`, `ExtensionPlatform.create`.
- Produces from `editLanguages.js`:
  - `getLanguageCounts(builtIn, custom, disabled): { enabled: number, disabled: number, custom: number }`
  - `getLanguageView(builtIn, custom, disabled, query): { builtIn: Array<object>, custom: Array<object>, counts: object }`

- [ ] **Step 1: Write failing language-view tests**

Create `tests/language-view.test.js`:

```js
const test = require("node:test");
const assert = require("node:assert/strict");
global.AppCore = require("../app-core.js");
const { getLanguageCounts, getLanguageView } = require("../editLanguages.js");

const builtIn = [{ name: "English", code: "en" }, { name: "Türkçe", code: "tr" }];
const custom = [{ name: "Klingon", code: "tlh" }];

test("counts enabled, disabled, and custom languages", () => {
  assert.deepEqual(getLanguageCounts(builtIn, custom, ["tr"]), {
    enabled: 2,
    disabled: 1,
    custom: 1,
  });
});

test("filters built-in and custom rows by one shared query", () => {
  const result = getLanguageView(builtIn, custom, ["tr"], "tlh");
  assert.deepEqual(result.builtIn, []);
  assert.deepEqual(result.custom, custom);
});
```

Here `enabled` is the number of selectable languages after disabled built-ins and duplicate custom codes are resolved.

- [ ] **Step 2: Run the language-view tests and verify failure**

Run: `node --test tests/language-view.test.js`

Expected: FAIL because the exported view helpers do not exist.

- [ ] **Step 3: Replace the settings markup**

Create semantic regions for:

- page header and back/close hint;
- summary cards `#enabledCount`, `#disabledCount`, `#customCount`;
- `#languageSearch`;
- custom-language form with `#customLanguageName`, `#customLanguageCode`, `#customLanguageSubmit`, and `#customLanguageError`;
- `#custom-languages-list` and `#default-languages-list`;
- empty states for search and custom languages;
- `#pageNotice` with `role="status" aria-live="polite"`.

Use `<button type="button">` for row actions and a real `<form>` for add/edit submission.

- [ ] **Step 4: Implement the settings visual system**

Reuse the popup token names and visual language in `editLanguages.css`. Use:

- centered max width of 1040 pixels;
- a two-column layout above 760 pixels and one column below;
- sticky search/add controls only when they do not obscure focused content;
- 40-pixel controls;
- visible enabled/disabled badges with both text and color;
- inline edit layout that wraps without horizontal scrolling;
- reduced-motion and focus-visible rules.

- [ ] **Step 5: Implement safe rendering and state updates**

In `editLanguages.js`:

- guard DOM startup for Node import;
- load the current settings once;
- retain existing custom objects unchanged until the user edits them;
- render every row using `createElement` and `textContent`;
- filter both lists on `input`;
- validate additions and edits with all built-in plus custom languages;
- persist after successful add, edit, delete, enable, or disable;
- update counts and notices after every mutation;
- prevent duplicate entries in `disabledLanguages`;
- require a second click on an inline `Confirm delete` button before removal;
- cancel delete confirmation when focus leaves the row or after 8 seconds;
- restore the selected default language to the first available language if the user disables or deletes it, and persist that explicit new value.

If no language remains available, block the final disable/delete action and show:

```text
Keep at least one language enabled.
```

- [ ] **Step 6: Run all tests**

Run: `npm test`

Expected: 17 tests pass and 0 fail.

- [ ] **Step 7: Perform settings-screen smoke checks**

Use the same browser initialization-script approach with mutable arrays for `disabledLanguages` and `customLanguages`, then verify:

- search by name and code;
- empty search results;
- add, edit, duplicate-code rejection, and inline delete confirmation;
- built-in enable/disable;
- counts after each mutation;
- existing nonconforming legacy code remains visible until edited;
- keyboard-only access at 360, 760, and 1040 pixel widths.

Do not commit the temporary harness.

- [ ] **Step 8: Commit language management**

```powershell
git add -- editLanguages.html editLanguages.css editLanguages.js tests/language-view.test.js
git commit -m "feat: rebuild language management"
```

---

### Task 6: Reproducible Chrome and Firefox builds

**Files:**
- Modify: `manifest.json`
- Create: `manifests/chrome.json`
- Create: `manifests/firefox.json`
- Create: `scripts/build.mjs`
- Create: `tests/build.test.js`
- Create or modify: `.gitignore`

**Interfaces:**
- Consumes: root manifest and the exact source-file allowlist in `scripts/build.mjs`.
- Produces: `dist/chrome/manifest.json` and `dist/firefox/manifest.json` plus identical application assets.

- [ ] **Step 1: Write a failing build test**

Create `tests/build.test.js`:

```js
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");

test("builds loadable Chrome and Firefox manifests from one source", () => {
  execFileSync(process.execPath, ["scripts/build.mjs"], { stdio: "pipe" });
  const chrome = JSON.parse(fs.readFileSync("dist/chrome/manifest.json", "utf8"));
  const firefox = JSON.parse(fs.readFileSync("dist/firefox/manifest.json", "utf8"));

  assert.equal(chrome.manifest_version, 3);
  assert.equal(chrome.browser_specific_settings, undefined);
  assert.equal(firefox.browser_specific_settings.gecko.id, "lyrics_translator@firefox");
  assert.deepEqual(chrome.content_scripts[0].js, ["app-core.js", "common.js", "content.js"]);
  assert.equal(fs.existsSync(path.join("dist/chrome", "popup.html")), true);
  assert.equal(fs.existsSync(path.join("dist/firefox", "editLanguages.html")), true);
});
```

- [ ] **Step 2: Run the build test and verify failure**

Run: `node --test tests/build.test.js`

Expected: FAIL because the build script and overlays do not exist.

- [ ] **Step 3: Add browser overlays**

Create `manifests/chrome.json`:

```json
{}
```

Create `manifests/firefox.json`:

```json
{
  "browser_specific_settings": {
    "gecko": {
      "id": "lyrics_translator@firefox",
      "strict_min_version": "109.0"
    }
  }
}
```

The identifier `lyrics_translator@firefox` is copied from the published Firefox 1.2.1 package so future uploads remain in the existing update chain. The minimum is raised to Firefox 109 because the add-on uses Manifest V3.

- [ ] **Step 4: Implement the dependency-free builder**

In `scripts/build.mjs`:

- resolve paths from `import.meta.url`;
- recreate only the validated repository-local `dist/chrome` and `dist/firefox` directories;
- before recursive removal, resolve each target and assert that its parent is the repository-local `dist` directory and its leaf name is exactly `chrome` or `firefox`;
- recursively merge plain manifest objects, replacing arrays rather than concatenating;
- copy this exact allowlist:

```js
const sourceFiles = [
  "app-core.js",
  "platform.js",
  "common.js",
  "content.js",
  "locals.js",
  "popup.html",
  "popup.js",
  "styles.css",
  "editLanguages.html",
  "editLanguages.js",
  "editLanguages.css",
  "icon-16.png",
  "icon-48.png",
  "icon-128.png",
  "LICENSE",
];
```

- write formatted JSON ending with a newline;
- validate required manifest keys and every allowlisted source file before copying;
- print one concise line for each completed target.

Add `/dist/` to `.gitignore`.

- [ ] **Step 5: Run build tests and the full check**

Run: `npm run check`

Expected: all tests pass; both target builds complete; both generated manifests parse.

- [ ] **Step 6: Inspect package contents**

Run:

```powershell
Get-ChildItem -Recurse -File dist\chrome | Select-Object -ExpandProperty FullName
Get-ChildItem -Recurse -File dist\firefox | Select-Object -ExpandProperty FullName
git status --short
```

Expected: only allowlisted runtime files plus one generated manifest per target; `dist` does not appear in Git status.

- [ ] **Step 7: Commit browser packaging**

```powershell
git add -- manifest.json manifests scripts/build.mjs tests/build.test.js .gitignore package.json
git commit -m "build: package Chrome and Firefox from one source"
```

---

### Task 7: Documentation and end-to-end verification

**Files:**
- Modify: `README.md`
- Verify: all runtime and test files

**Interfaces:**
- Consumes: `npm test`, `npm run build`, `dist/chrome`, and `dist/firefox`.
- Produces: documented development/release workflow and fresh verification evidence.

- [ ] **Step 1: Replace the minimal README**

Document:

- what the extension does;
- the manual and auto-translate flows;
- language management and lyric-color controls;
- why `activeTab` and `storage` are required;
- the Google Translate endpoint dependency and its network requirement;
- Node 20+ prerequisite;
- `npm test`, `npm run build`, and `npm run check`;
- loading `dist/chrome` through `chrome://extensions`;
- loading `dist/firefox/manifest.json` through `about:debugging`;
- output locations and the single-source manifest overlay strategy;
- the Chrome Web Store and Firefox Add-ons links already present in the repository.

- [ ] **Step 2: Run fresh automated verification**

Run: `npm run check`

Expected: all tests pass, both distributions build, and the command exits 0.

- [ ] **Step 3: Validate generated manifests independently**

Run:

```powershell
node -e "for (const p of ['dist/chrome/manifest.json','dist/firefox/manifest.json']) { const m=require('./'+p); if (m.manifest_version!==3 || !m.action?.default_popup || !m.content_scripts?.[0]?.js?.includes('content.js')) process.exit(1); console.log(p, m.version); }"
```

Expected: both paths print version `1.2.2` and exit 0.

- [ ] **Step 4: Load and smoke-test the Chrome distribution**

Load `dist/chrome` unpacked. On a Spotify lyrics page verify:

- manual translation returns translated/skipped/failed counts;
- reset removes only extension-created translations;
- changing color updates inserted translations without another request;
- auto-translate handles newly rendered lyric lines;
- navigating away from Spotify changes the popup to the unsupported state;
- refreshing Spotify recovers from a missing content-script receiver.

Inspect the extension service worker/content console and confirm no uncaught exception for these flows.

- [ ] **Step 5: Load and smoke-test the Firefox distribution**

Load `dist/firefox/manifest.json` temporarily and repeat:

- popup initialization;
- one manual translation;
- auto-translate persistence;
- color change;
- language add/edit/delete;
- built-in enable/disable;
- browser restart/reload setting persistence.

If Firefox cannot be run locally, report that exact unverified boundary; do not claim Firefox runtime verification from manifest/build success alone.

- [ ] **Step 6: Perform accessibility and responsive checks**

For popup and settings:

- traverse every action using only Tab, Shift+Tab, Enter, and Space;
- confirm focus is never hidden;
- confirm live status updates are announced by inspecting the live-region text;
- inspect 320/368-pixel popup and 360/760/1040-pixel settings widths for overflow;
- emulate reduced motion and confirm nonessential transitions stop;
- confirm enabled, warning, failure, and disabled states include text or icon cues in addition to color.

- [ ] **Step 7: Review the final diff against the approved design**

Run:

```powershell
git diff 52ae29e --check
git status --short
git log -10 --oneline
```

Check every design section: popup, language management, architecture, packaging, interaction flow, error handling, accessibility, verification, and documentation. Record any environment-limited smoke test in the final handoff.

- [ ] **Step 8: Commit documentation**

```powershell
git add -- README.md
git commit -m "docs: document extension setup and packaging"
```

- [ ] **Step 9: Run the final clean verification**

Run:

```powershell
npm run check
git status --short
```

Expected: tests and builds exit 0; Git status is clean because generated `dist` output is ignored.

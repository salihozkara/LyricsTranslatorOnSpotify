# Lyrics Translator on Spotify UI/UX Redesign

## Goal

Turn the current utility-style extension into a polished, dependable Spotify companion while preserving existing user settings and supporting Chrome and Firefox from one source tree.

Success means:

- the main action is obvious without reading instructions;
- every action exposes a visible loading, success, empty, or error state;
- language and appearance preferences remain intact after the update;
- keyboard and screen-reader users can operate both screens;
- Chrome and Firefox packages are produced from the same commit without browser-specific branches;
- the extension remains lightweight and does not require a UI framework.

## Product Direction

The extension will use a compact dark interface that feels at home beside Spotify without copying Spotify's UI. The visual system will use near-black layered surfaces, warm white text, a restrained green accent, and a small violet accent for translated lyrics. Typography, spacing, radii, focus rings, and state colors will be defined as reusable CSS custom properties.

All product copy will remain in English for consistency with the existing store listing and UI.

## Popup

The popup will use `width: min(368px, 100vw)` and contain four areas:

1. **Header:** extension icon, product name, and a compact status indicator.
2. **Translation settings:** labeled target-language selector and an auto-translate switch with explanatory text.
3. **Appearance:** a translated-lyrics color control with a live sample and a reset-to-default action.
4. **Actions:** a prominent "Translate lyrics" button, a secondary reset action, and a link to language management.

The popup will:

- disable translation actions when the active tab is not a supported Spotify page;
- show progress while communicating with the active tab;
- report translated, already translated, no lyrics found, unsupported page, and failed states;
- persist language, auto-translate, and color changes immediately;
- prevent duplicate clicks while an action is running;
- preserve a clear tab order and visible focus state;
- honor `prefers-reduced-motion`.

## Language Management

The existing page will become a responsive settings screen with:

- a header and short explanation;
- search across language name and code;
- summary counts for enabled, disabled, and custom languages;
- an "Add custom language" form;
- separate custom and built-in language sections;
- one clear enable/disable control per built-in language;
- edit and delete actions for custom languages;
- empty search and empty custom-language states;
- inline validation and non-blocking success/error notices.

Custom language names and codes are required. Codes will be trimmed and normalized, checked for a conservative language-code format, and compared case-insensitively to prevent duplicates. No existing stored custom language will be automatically removed or rewritten; validation applies when an entry is added or edited. Custom languages and disabled-language preferences will continue to use the current storage keys, so no data migration is required.

Destructive custom-language deletion will require an explicit confirmation within the row. Built-in languages cannot be deleted.

## Architecture

The implementation will stay framework-free. React or another framework will only be reconsidered if the implemented screens demonstrate repeated state or component behavior that cannot remain clear in small modules; the current scope does not justify that cost.

Responsibilities will be separated into:

- `common.js`: Spotify lyric discovery and translation behavior;
- `content.js`: observation and auto-translation lifecycle;
- popup markup, styles, and controller;
- language-settings markup, styles, and controller;
- a small shared utility layer for storage normalization, browser API access, validation, and status formatting.

DOM content from translation responses and user-entered language data will be created with DOM APIs and `textContent`, not interpolated into `innerHTML`.

Existing storage keys will remain stable:

- `defaultTargetLanguage`
- `lyricsColor`
- `autoTranslate`
- `disabledLanguages`
- `customLanguages`

## Browser Packaging

Chrome and Firefox will share all application files. A dependency-free Node build script will combine a shared manifest with small browser-specific overlays and copy the required assets into:

- `dist/chrome`
- `dist/firefox`

Firefox-only metadata, such as the Gecko extension identifier, will live in its manifest overlay. Generated packages will not be committed. The repository will document local loading and packaging for both browsers.

This replaces browser-specific branch drift with explicit, reviewable build differences.

## Data and Interaction Flow

On popup load, settings and active-tab support will be resolved in parallel. The controller will render one coherent initial state after normalization.

For a manual translation:

1. validate that the active tab is a supported Spotify page;
2. place the primary action in a busy state;
3. execute the translation function in the active tab;
4. return a structured result with translated, skipped, and failed counts;
5. show the matching status and restore the action state.

Changing the target language will persist the choice. Existing translations will only be refreshed when the user explicitly translates or when auto-translate is enabled. Changing the lyric color will update existing inserted translations without another network request.

Content-script translation failures will not leave a lyric line permanently marked as translated. A later retry must remain possible.

## Error Handling

Expected failures will be converted into user-facing states instead of console-only errors:

- unsupported or inaccessible active tab;
- Spotify lyrics not currently visible;
- translation endpoint network or response failure;
- unavailable extension storage;
- invalid or duplicate custom language;
- script injection failure.

Technical details may be logged for debugging, while the UI uses short actionable messages. Partial translation success will be reported as partial rather than total success.

## Accessibility

All controls will have visible labels or accessible names. Switches, buttons, inputs, notices, and dialogs will expose correct semantic roles and states. Status changes will use an appropriate live region. Color will not be the sole state signal, text contrast will meet WCAG AA targets, and interactive targets will be at least 40 pixels tall.

## Verification

The repository will gain lightweight automated checks using Node's built-in test runner. Tests will cover:

- settings normalization and preservation of existing keys;
- custom-language validation and duplicate detection;
- language filtering;
- translation result aggregation;
- Chrome and Firefox manifest generation.

Fresh verification before completion will include:

- automated tests;
- building both browser distributions;
- validating both generated manifests;
- opening the popup and language screen at narrow and wide sizes;
- keyboard-only navigation and focus visibility;
- mocked success, empty, unsupported-page, partial-failure, and full-failure UI states;
- an unpacked-extension smoke test on Spotify where the local browser environment permits it.

## Documentation

The README will describe the product, permissions, Chrome and Firefox development setup, build commands, output locations, and the translation service dependency. Generated artifacts will remain excluded from source control.

## Out of Scope

- account systems or cloud sync beyond browser sync storage;
- translation history;
- a replacement translation backend;
- broad Spotify DOM support unrelated to the lyrics surface;
- localization of the extension UI;
- React migration without an implementation-driven need.

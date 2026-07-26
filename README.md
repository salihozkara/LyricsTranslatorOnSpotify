# Lyrics Translator on Spotify

Lyrics Translator on Spotify adds translated lines beneath lyrics on the Spotify web player. It supports Chrome and Firefox, keeps the original lyrics intact, and stores your language, auto-translate, and color preferences in browser sync storage.

Install the published extension from the [Chrome Web Store](https://chrome.google.com/webstore/detail/lyrics-translator-on-spot/emhdnlfohgdjhebkefiandcofgldlcko?hl=tr) or [Firefox Add-ons](https://addons.mozilla.org/firefox/addon/lyrics-translator-on-spotify/).

## Using the extension

Open a song with visible lyrics at [open.spotify.com](https://open.spotify.com/), then open the extension popup.

- Choose a target language and select **Translate lyrics** to translate the current lyrics. The popup reports translated, skipped, and failed line counts. **Reset lyrics** removes only translations inserted by the extension.
- Enable **Auto-translate** to translate lyrics when Spotify renders new lines. The preference persists across browser sessions.
- Choose a translated-lyrics color, use a preset, or reset the default. Color changes are applied to existing inserted translations without another translation request.
- Select **Edit languages** to search the built-in list, enable or disable built-in languages, and add, edit, or delete custom language codes.

The popup shows an unsupported state outside Spotify or when the active Spotify tab is not accessible.

## Permissions and network access

The extension requests only these browser permissions:

- `activeTab` lets the popup identify and communicate with the active Spotify tab when you use a translation action.
- `storage` saves language, auto-translate, disabled-language, custom-language, and lyric-color preferences through browser sync storage.

Translations depend on the Google Translate endpoint at `https://translate.googleapis.com/translate_a/single`. An active network connection and availability of that service are required; translation requests can fail when the endpoint is unavailable or blocked.

## Development

[Node.js 20 or later](https://nodejs.org/) is required. The project has no runtime package dependencies.

```sh
npm test
npm run build
npm run package:store
npm run check
```

- `npm test` runs the Node.js test suite.
- `npm run build` creates browser-ready distributions.
- `npm run package:store` builds both targets and creates upload-ready store ZIPs.
- `npm run check` runs the full test suite, builds both distributions, and creates the store ZIPs.

Generated files are written to:

- `dist/chrome`
- `dist/firefox`
- `dist/packages/lyrics-translator-on-spotify-chrome-<version>.zip`
- `dist/packages/lyrics-translator-on-spotify-firefox-<version>.zip`

Both packages use the same application source and shared root `manifest.json`. The build merges the small browser-specific overlays in `manifests/chrome.json` and `manifests/firefox.json`; Firefox-only metadata therefore stays explicit without maintaining a separate source branch. Generated `dist` output is ignored by Git.

The ZIP archives contain the extension files themselves, with `manifest.json` at
the archive root, so they can be uploaded directly to the Chrome Web Store and
Firefox Add-ons dashboards. Upload a new ZIP only after increasing the extension
version for a new store release.

## Load an unpacked development build

Run `npm run build` first.

### Chrome

1. Open `chrome://extensions`.
2. Enable **Developer mode**.
3. Select **Load unpacked**.
4. Choose the generated `dist/chrome` directory.

### Firefox

1. Open `about:debugging#/runtime/this-firefox`.
2. Select **Load Temporary Add-on**.
3. Choose `dist/firefox/manifest.json`.

Firefox temporary add-ons are removed when Firefox closes, so load the manifest again after restarting the browser.

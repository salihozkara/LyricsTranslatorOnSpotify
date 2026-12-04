# Lyrics Translator on Spotify

Read the translation under each original lyric while listening in the Spotify web player.

[Chrome Web Store](https://chromewebstore.google.com/detail/lyrics-translator-on-spot/emhdnlfohgdjhebkefiandcofgldlcko) · [Firefox Add-ons](https://addons.mozilla.org/firefox/addon/lyrics-translator-on-spotify/) · [Watch the 32-second demo](https://youtu.be/BXrbcI6ReI4) · [Privacy](PRIVACY.md) · [Support](https://github.com/salihozkara/LyricsTranslatorOnSpotify/issues)

![The extension showing three original English demo lines with Spanish translations](docs/bilingual-lyrics.png)

## Listen in two languages

1. Play a song at [open.spotify.com](https://open.spotify.com/) and open its lyrics view.
2. Open the extension, choose a target language, and select **Translate lyrics**.
3. Enable **Auto-translate** to translate new lyrics as Spotify displays them. Use **Translation color** to adjust the text or **Reset lyrics** to remove the translations.

On Firefox versions without built-in data consent, choose **Allow sending lyrics** to enable Google translation. To change your choice later, open **Google Translate data permission** in the extension popup.

The extension provides 80 built-in target languages. The popup and language settings are available in English, Turkish, Spanish, German, French, and Brazilian Portuguese. In **Edit languages**, search by native name or code, hide languages, or add a code supported by Google Translate.

The extension needs visible lyric lines in the web player and a connection to the selected translation service. If a song has no lyrics in Spotify, try a song that does. After updating the extension, refresh any Spotify tabs that were already open.

## Translate with AI or explain a line

Open **AI translation and explanations** in the popup. Enter the HTTPS base URL of an OpenAI-compatible Chat Completions provider, the model ID from your account and your API key. Save the settings and grant access to that provider. The browser remembers the provider URL and model. Enter the key again after restarting the browser or disconnecting the provider. The provider may charge for requests.

Choose your target language in the popup and open Spotify’s lyrics view. **Translate song** sends the displayed original lines together so the model can use the surrounding lyrics. **Explain a line** lets you select a lyric to read a short explanation in your target language. Both controls show the provider’s hostname. AI runs only when you use these controls. Auto-translate uses Google.

## Develop

Use Node.js 20 or later. The extension has no runtime dependencies.

```sh
npm test
npm run check
```

`npm run check` runs the test suite and packages both browsers. For a build without packaging, run `npm run build`. Both builds share `src/manifest.json` and apply their browser-specific settings from `src/manifests/`.

The popup and settings pages live in `src/`. Their scripts and styles are in `src/popup/` and `src/settings/`. Spotify lyric detection and rendering are in `src/content/`. The AI provider client and background handler are in `src/ai/`. Shared helpers and the language catalog are in `src/shared/`.

- **Chrome** — in `chrome://extensions`, enable Developer mode and load `dist/chrome` unpacked.
- **Firefox** — in `about:debugging#/runtime/this-firefox`, load `dist/firefox-115/manifest.json` on Firefox 115–139 or `dist/firefox/manifest.json` on Firefox 140 and later.
- **Release packages** — `dist/packages/` contains a Chrome ZIP and two Firefox ZIPs. Both Firefox packages use the same add-on ID. The 115–139 package uses the in-extension consent screen. The 140+ package declares native data permissions and adds a fourth version component so users can upgrade from the older-browser build.

## Permissions

`activeTab` identifies the selected Spotify tab when you open the extension. `storage` saves preferences. The content script runs on the Spotify web player. Standard translation sends lyrics directly to Google Translate. AI features request optional access to the HTTPS host you choose. See the [privacy policy](PRIVACY.md) for the data flow.

Independent project by Salih Özkara. Licensed under the [MIT License](LICENSE).

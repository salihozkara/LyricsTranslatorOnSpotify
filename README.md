# Lyrics Translator on Spotify

Read the translation under each original lyric while listening in the Spotify web player.

[Chrome Web Store](https://chromewebstore.google.com/detail/lyrics-translator-on-spot/emhdnlfohgdjhebkefiandcofgldlcko) · [Firefox Add-ons](https://addons.mozilla.org/firefox/addon/lyrics-translator-on-spotify/) · [Watch the 32-second demo](https://youtu.be/BXrbcI6ReI4) · [Privacy](PRIVACY.md) · [Support](https://github.com/salihozkara/LyricsTranslatorOnSpotify/issues)

![The extension showing three original English demo lines with Spanish translations](docs/bilingual-lyrics.png)

## Listen in two languages

1. Play a song at [open.spotify.com](https://open.spotify.com/) and open its lyrics view.
2. Open the extension, choose a target language, and select **Translate lyrics**.
3. Enable **Auto-translate** to translate new lyrics as Spotify displays them. You can also toggle Google translation for the displayed song from the player controls. **Lyrics appearance and cache** lets you change the text size and color, show just the translation, or clear cached translations for the displayed song or all open tabs. **Reset lyrics** restores the originals.

On Firefox versions without built-in data consent, choose **Allow sending lyrics** to enable Google translation. To change your choice later, open **Google Translate data permission** in the extension popup.

The extension provides 80 built-in target languages. The popup and language settings are available in English, Turkish, Spanish, German, French, and Brazilian Portuguese. Under **Lyrics appearance and cache**, you can select the popup language independently of the browser and the translation target. In **Edit languages**, search by native name or code, hide languages, or add a code supported by Google Translate.

The extension needs visible lyric lines in the web player and a connection to the selected translation service. If a song has no lyrics in Spotify, try a song that does. After an extension update, the controls reconnect to open Spotify tabs. Clearing the cache keeps the displayed lyrics in place and fetches a fresh result the next time you translate them.

If some lines fail, the player button retries the missing translations and keeps the successful ones on screen. If Google Translate limits requests, wait before trying again. Once translation finishes, the button restores the original lyrics.

## Translate with AI or explain a line

Open **AI translation and explanations** in the popup. Enter your OpenAI-compatible provider’s API base URL, including its API prefix (for example `/v1`). For a local proxy on `localhost` or `127.0.0.1`, you can use HTTP and leave the key empty if the proxy accepts unauthenticated requests. Remote services require HTTPS and an API key.

Choose **List models** to fetch the provider’s model IDs, then select a model. You can enter an ID manually if the service does not provide a catalog. **Test model** sends a short sample chat message to the selected model. Choose **Connect provider** to save your selection. The browser remembers the URL and model. After a restart or disconnect, choose **Connect provider** again, entering your key if your service requires one. The provider may charge for chat requests.

Some local proxies list models but restrict chat requests from browsers. If the proxy reports a blocked origin, copy **Extension origin** from AI settings into the proxy’s allowed origins. OpenCodex uses `corsAllowOrigins` for this setting. Keep existing entries and add the exact origin for your installed extension. After applying the change, use **Test model** to verify chat access.

Choose your target language in the popup and open Spotify’s lyrics view. **Translate song** sends the displayed original lines together so the model can use the surrounding lyrics. **Explain a line** lets you select a lyric to read a short explanation in your target language. Both controls show the provider’s hostname. AI runs only when you use these controls. Auto-translate uses Google.

In AI settings, you can disable reasoning for models that accept `reasoning_effort: "none"`. You can also opt into sending lyrics to Google Translate for a temporary preview while waiting for an AI song translation. Firefox applies your Google translation consent to previews as well.

## Develop

Use Node.js 20 or later. The extension has no runtime dependencies.

```sh
npm test
npm run check
```

`npm run check` runs the test suite and packages both browsers. For a build without packaging, run `npm run build`. Both builds share `src/manifest.json` and apply their browser-specific settings from `src/manifests/`.

To check native popup sizing with Chrome and Python Playwright installed, run `python scripts/check-chrome-popup.py "<path to Chrome>"` after building. The check opens the toolbar action in a fresh profile and uses a synthetic Spotify page.

Run `python scripts/check-open-tabs.py "<path to Chrome>"` to check appearance changes and cache clearing across two open Spotify test tabs after reloading the extension. Pass `--previous "<unpacked previous build>"` to exercise an upgrade.

The popup and settings pages live in `src/`. Their scripts and styles are in `src/popup/` and `src/settings/`. Spotify lyric detection and rendering are in `src/content/`. The AI provider client and background handler are in `src/ai/`. Shared helpers and the language catalog are in `src/shared/`.

- **Chrome** — in `chrome://extensions`, enable Developer mode and load `dist/chrome` unpacked.
- **Firefox** — in `about:debugging#/runtime/this-firefox`, load `dist/firefox-115/manifest.json` on Firefox 115–139 or `dist/firefox/manifest.json` on Firefox 140 and later.
- **Release packages** — `dist/packages/` contains a Chrome ZIP and two Firefox ZIPs. Both Firefox packages use the same add-on ID. The 115–139 package uses the in-extension consent screen. The 140+ package declares native data permissions and adds a fourth version component so users can upgrade from the older-browser build.

## Permissions

`activeTab` identifies the selected Spotify tab when you open the extension. `storage` saves preferences. The extension uses `scripting` and access to `open.spotify.com` to reconnect its lyrics controls to open player tabs after an update. Standard translation sends lyrics directly to Google Translate. AI features request optional access to the provider host you choose. See the [privacy policy](PRIVACY.md) for the data flow.

Independent project by Salih Özkara. Licensed under the [MIT License](LICENSE).

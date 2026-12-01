# Lyrics Translator on Spotify

Read the translation under each original lyric while listening in the Spotify web player.

[Chrome Web Store](https://chromewebstore.google.com/detail/lyrics-translator-on-spot/emhdnlfohgdjhebkefiandcofgldlcko) · [Firefox Add-ons](https://addons.mozilla.org/firefox/addon/lyrics-translator-on-spotify/) · [Watch the 22-second demo](https://youtu.be/D53BbH1xqtE) · [Privacy](PRIVACY.md) · [Support](https://github.com/salihozkara/LyricsTranslatorOnSpotify/issues)

![The extension showing three original English demo lines with Spanish translations](docs/bilingual-lyrics.png)

## Listen in two languages

1. Play a song at [open.spotify.com](https://open.spotify.com/) and open its lyrics view.
2. Open the extension, choose a target language, and select **Translate lyrics**.
3. Enable **Auto-translate** to translate new lyrics as Spotify displays them. Use **Translation color** to adjust the text or **Reset lyrics** to remove the translations.

Version 1.4 provides 80 built-in target languages. The popup and language settings are available in English, Turkish, Spanish, German, French, and Brazilian Portuguese. In **Edit languages**, search by native name or code, hide languages, or add a code supported by Google Translate.

The extension needs visible lyric lines in the web player and a working connection to Google Translate. If a song has no lyrics in Spotify, try a song that does. After updating the extension, refresh any Spotify tabs that were already open.

## Develop

Use Node.js 20 or later. The extension has no runtime dependencies.

```sh
npm test
npm run check
```

`npm run check` runs the test suite and packages both browsers. For a build without packaging, run `npm run build`. The root manifest and the overlays in `manifests/` use the same application files.

- **Chrome** — in `chrome://extensions`, enable Developer mode and load `dist/chrome` unpacked.
- **Firefox** — in `about:debugging#/runtime/this-firefox`, load `dist/firefox/manifest.json` as a temporary add-on.
- **Store uploads** — the Chrome and Firefox archives in `dist/packages/` each contain their manifest at the root.

## Permissions

`activeTab` identifies the selected Spotify tab when you open the extension. `storage` saves preferences. The content script runs on the Spotify web player. Lyric text goes directly to Google Translate. See the [privacy policy](PRIVACY.md) for the data flow.

Independent project by Salih Özkara. Licensed under the [MIT License](LICENSE).

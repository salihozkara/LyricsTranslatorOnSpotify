# Privacy

Lyrics Translator on Spotify reads the lyric lines displayed in the Spotify web player when you select **Translate lyrics** or enable **Auto-translate**. It sends each source line and the target language directly to Google Translate over HTTPS. The browser connects to Google from your IP address. Translation requests omit credentials and the referring page URL. Google processes these requests under its [privacy policy](https://policies.google.com/privacy).

The extension retains up to 256 recent translations in the open tab’s memory to reuse repeated lines. Reloading or closing the tab clears this cache. Language preferences, custom language names and codes, auto-translate, and color settings use the browser’s extension sync storage. Your browser may sync these settings across devices according to your browser settings.

The extension has no developer-operated backend, advertising, or analytics. To stop automatic translation, turn off **Auto-translate**. Choose **Reset lyrics** to remove translations from the page.

For questions, use the [project’s support page](https://github.com/salihozkara/LyricsTranslatorOnSpotify/issues).

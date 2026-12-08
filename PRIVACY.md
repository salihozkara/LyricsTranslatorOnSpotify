# Privacy

Lyrics Translator on Spotify reads the lyric lines displayed in the Spotify web player when you select **Translate lyrics** or enable **Auto-translate**. It sends each source line and the target language directly to Google Translate over HTTPS. The browser connects to Google from your IP address. Translation requests omit credentials and the referring page URL. Google processes these requests under its [privacy policy](https://policies.google.com/privacy).

On Firefox versions without built-in data consent, the extension blocks Google Translate requests until you choose **Allow sending lyrics**. The choice is stored in this Firefox profile. You can decline or withdraw it under **Google Translate data permission** in the popup. An existing Auto-translate preference is kept separately and takes effect only while sending is allowed. On Firefox with built-in data consent, the extension checks the browser’s website-content permission.

For standard translations, the extension retains up to 256 recent translations in the open tab’s memory to reuse repeated lines. You can clear this cache from the popup while the lyrics stay on screen. The next translation of those lines requests a fresh result. Reloading or closing the tab also clears its cache. Language preferences, custom language names and codes, auto-translate, and color settings use the browser’s extension sync storage. Your browser may sync these settings across devices according to your browser settings.

The extension saves the AI provider’s base URL and model ID in local extension storage. Remote providers require HTTPS. Local proxies on localhost or 127.0.0.1 can use HTTP and can connect without a key. A keyless connection sends no Authorization header. If you enter an API key, it stays in the browser’s in-memory session storage, accessible only to trusted extension contexts. The background sends it as a bearer credential to the selected provider. Spotify content scripts receive only connection status, the provider host and a settings revision.

**List models** contacts the provider’s model catalog endpoint. **Test model** sends the selected model ID and a fixed sample message. Both checks send a key if supplied. Neither check includes lyrics or saves the entered key. Access used only for a check is released when the check finishes.

The player’s translation button sends the displayed lyrics to Google Translate. Enabling the Google preview option also sends the displayed original lines and target language to Google when you start an AI song translation. This option starts off and respects Firefox’s Google translation consent. Preview lines are removed when the AI request finishes. Text size, display mode, reasoning and preview preferences use extension sync storage. Clearing the translation cache removes in-memory entries for the displayed song or all open Spotify tabs, as selected.

After a browser restart, reconnect your provider and re-enter the key if the provider requires one. **Disconnect and forget key** ends the session, clears any credential, cancels pending AI requests and releases provider access. Your URL and model remain filled in. If you used an earlier 1.5.0 candidate, the extension removes its stored key from local extension storage on startup.

**Translate song** sends the displayed original lyric lines and target language together. **Explain a line** sends the selected line, up to two lines on either side and the target language. Both requests also include the model ID and instructions for the task. The provider sees your IP address and processes the request under its own privacy policy. The extension displays AI responses in the tab and does not save them in extension storage. Automatic translation uses Google and never triggers an AI request.

The tab can reuse the last AI song translation when you hide and show it again. The in-memory copy is discarded when the track, provider or target changes, when you clear the song cache, or when the tab closes.

The extension has no developer-operated backend, advertising, or analytics. To stop automatic translation, turn off **Auto-translate**. Choose **Reset lyrics** to remove translations from the page.

For questions, use the [project’s support page](https://github.com/salihozkara/LyricsTranslatorOnSpotify/issues).

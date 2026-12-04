# Privacy

Lyrics Translator on Spotify reads the lyric lines displayed in the Spotify web player when you select **Translate lyrics** or enable **Auto-translate**. It sends each source line and the target language directly to Google Translate over HTTPS. The browser connects to Google from your IP address. Translation requests omit credentials and the referring page URL. Google processes these requests under its [privacy policy](https://policies.google.com/privacy).

On Firefox versions without built-in data consent, the extension blocks Google Translate requests until you choose **Allow sending lyrics**. The choice is stored in this Firefox profile. You can decline or withdraw it under **Google Translate data permission** in the popup. An existing Auto-translate preference is kept separately and takes effect only while sending is allowed. On Firefox with built-in data consent, the extension checks the browser’s website-content permission.

For standard translations, the extension retains up to 256 recent translations in the open tab’s memory to reuse repeated lines. Reloading or closing the tab clears this cache. Language preferences, custom language names and codes, auto-translate, and color settings use the browser’s extension sync storage. Your browser may sync these settings across devices according to your browser settings.

The extension saves the AI provider’s HTTPS base URL and model ID in local extension storage. Your API key stays in memory in the browser’s session storage, accessible only to trusted extension contexts. The background sends it as a bearer credential to the configured provider when you request an AI action. Spotify content scripts receive only connection status, the provider host and a settings revision.

After a browser restart, re-enter your key to reconnect. **Disconnect and forget key** clears the session credential, cancels pending AI requests and releases provider access. Your URL and model remain filled in. If you used an earlier 1.5.0 candidate, the extension removes its stored key from local extension storage on startup and asks you to enter it again.

**Translate song** sends the displayed original lyric lines and target language together. **Explain a line** sends the selected line, up to two lines on either side and the target language. Both requests also include the model ID and instructions for the task. The provider sees your IP address and processes the request under its own privacy policy. The extension displays AI responses in the tab and does not save them in extension storage. Automatic translation uses Google and never triggers an AI request.

The extension has no developer-operated backend, advertising, or analytics. To stop automatic translation, turn off **Auto-translate**. Choose **Reset lyrics** to remove translations from the page.

For questions, use the [project’s support page](https://github.com/salihozkara/LyricsTranslatorOnSpotify/issues).

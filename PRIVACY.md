# Privacy

Lyrics Translator on Spotify reads the lyric lines displayed in the Spotify web player when you select **Translate lyrics** or enable **Auto-translate**. It sends each source line and the target language directly to Google Translate over HTTPS. The browser connects to Google from your IP address. Translation requests omit credentials and the referring page URL. Google processes these requests under its [privacy policy](https://policies.google.com/privacy).

On Firefox versions without built-in data consent, the extension blocks Google Translate requests until you choose **Allow sending lyrics**. The choice is stored in this Firefox profile. You can decline or withdraw it under **Google Translate data permission** in the popup. An existing Auto-translate preference is kept separately and takes effect only while sending is allowed. On Firefox with built-in data consent, the extension checks the browser’s website-content permission.

For standard translations, the extension retains up to 256 recent translations in the open tab’s memory to reuse repeated lines. Reloading or closing the tab clears this cache. Language preferences, custom language names and codes, auto-translate, and color settings use the browser’s extension sync storage. Your browser may sync these settings across devices according to your browser settings.

If you connect an AI provider, the extension saves its HTTPS base URL, model ID and API key in the browser’s local extension storage on this device. The key is stored without additional encryption. Selecting **Disconnect and forget key** removes the saved configuration. The key is sent as a bearer credential only to the configured provider when you request an AI action.

**Translate song** sends the displayed original lyric lines and target language together. **Explain a line** sends the selected line, up to two lines on either side and the target language. Both requests also include the model ID and instructions for the task. The provider sees your IP address and processes the request under its own privacy policy. The extension displays AI responses in the tab and does not save them in extension storage. Automatic translation uses Google and never triggers an AI request.

The extension has no developer-operated backend, advertising, or analytics. To stop automatic translation, turn off **Auto-translate**. Choose **Reset lyrics** to remove translations from the page.

For questions, use the [project’s support page](https://github.com/salihozkara/LyricsTranslatorOnSpotify/issues).

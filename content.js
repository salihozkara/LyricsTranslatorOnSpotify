const autoTranslateKey = "autoTranslate";
const defaultTargetLanguageKey = "defaultTargetLanguage";
const lyricsColorKey = "lyricsColor";
const extensionRuntime = globalThis.browser?.runtime ?? globalThis.chrome?.runtime;
const extensionStorage = globalThis.browser?.storage ?? globalThis.chrome?.storage;
const settingsKeys = [autoTranslateKey, defaultTargetLanguageKey, lyricsColorKey];

async function getSettings() {
  if (!extensionStorage?.sync) {
    throw new Error("Extension storage is unavailable.");
  }

  const maybeSettings = extensionStorage.sync.get(settingsKeys);
  const settings =
    maybeSettings && typeof maybeSettings.then === "function"
      ? await maybeSettings
      : await new Promise((resolve, reject) => {
          extensionStorage.sync.get(settingsKeys, (result) => {
            const error = extensionRuntime?.lastError;
            if (error) {
              reject(new Error(error.message));
              return;
            }
            resolve(result);
          });
        });
  return AppCore.normalizeSettings(settings, globalThis.navigator?.language);
}

async function translateWhenEnabled(lyrics) {
  try {
    const settings = await getSettings();
    if (settings.autoTranslate) {
      await translateLyrics(
        lyrics,
        settings.defaultTargetLanguage,
        settings.lyricsColor
      );
    }
  } catch (error) {
    console.error("Automatic lyric translation failed:", error);
  }
}

function getAddedLyrics(addedNodes) {
  const lyrics = [];
  for (const node of addedNodes) {
    if (!(node instanceof Element)) {
      continue;
    }
    if (node.matches(SongLyricsSelector)) {
      lyrics.push(node);
    }
    lyrics.push(...node.querySelectorAll(SongLyricsSelector));
  }
  return lyrics;
}

async function load(addedNodes) {
  for (const lyrics of getAddedLyrics(addedNodes)) {
    await translateWhenEnabled(lyrics);
  }
}

function observeContents(addedNodes, observer) {
  for (const node of addedNodes) {
    if (!(node instanceof Element)) {
      continue;
    }
    if (node.matches(SongLyricsSelector) || node.querySelector(SongLyricsSelector)) {
      observeDivContent(node);
      observer.disconnect();
      break;
    }
  }
}

function observeDivContent(div) {
  void getSettings()
    .then((settings) => {
      if (settings.autoTranslate) {
        return translateSongLyrics(settings.defaultTargetLanguage, settings.lyricsColor);
      }
      return undefined;
    })
    .catch((error) => console.error("Automatic lyric translation failed:", error));
  contentObserver.observe(div, { childList: true, subtree: true });
}

const contentObserver = new MutationObserver((mutations) => {
  mutations.forEach((mutation) => {
    void load(mutation.addedNodes).catch((error) =>
      console.error("Lyrics mutation handling failed:", error)
    );
  });
});

const observer = new MutationObserver((mutations) => {
  mutations.forEach((mutation) => observeContents(mutation.addedNodes, observer));
});

const targetDiv = document.querySelector(SongLyricsSelector);
if (targetDiv) {
  observeDivContent(targetDiv);
} else {
  observer.observe(document.body, { childList: true, subtree: true });
}

extensionRuntime?.onMessage.addListener((message, _sender, sendResponse) => {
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

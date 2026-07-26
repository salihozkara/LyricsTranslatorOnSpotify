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

async function translateWhenEnabled(lyricsItems) {
  try {
    const settings = await getSettings();
    if (settings.autoTranslate) {
      for (const lyrics of lyricsItems) {
        await translateLyrics(
          lyrics,
          settings.defaultTargetLanguage,
          settings.lyricsColor
        );
      }
    }
  } catch (error) {
    console.error("Automatic lyric translation failed:", error);
  }
}

function isWithinTranslationLine(node) {
  const element = node instanceof Element ? node : node?.parentElement;
  return Boolean(
    element?.matches(`.${TranslationLineClass}`) ||
      element?.closest?.(`.${TranslationLineClass}`)
  );
}

function isExtensionOnlyMutation(mutation) {
  if (mutation.type === "characterData") {
    return isWithinTranslationLine(mutation.target);
  }
  const changedNodes = [
    ...Array.from(mutation.addedNodes || []),
    ...Array.from(mutation.removedNodes || []),
  ];
  return (
    changedNodes.length > 0 &&
    changedNodes.every(isWithinTranslationLine)
  );
}

function addClosestLyrics(node, lyrics) {
  const element = node instanceof Element ? node : node?.parentElement;
  if (!element || isWithinTranslationLine(element)) {
    return;
  }
  let closest = element.matches(SongLyricsSelector)
    ? element
    : element.closest?.(SongLyricsSelector);
  if (closest) {
    let ancestor = closest.parentElement?.closest?.(SongLyricsSelector);
    while (ancestor) {
      closest = ancestor;
      ancestor = closest.parentElement?.closest?.(SongLyricsSelector);
    }
    lyrics.add(closest);
  }
}

function addLyricsFromNode(node, lyrics) {
  addClosestLyrics(node, lyrics);
  if (!(node instanceof Element) || isWithinTranslationLine(node)) {
    return;
  }
  for (const descendant of node.querySelectorAll(SongLyricsSelector)) {
    addClosestLyrics(descendant, lyrics);
  }
}

function getMutationLyrics(mutations) {
  const lyrics = new Set();
  for (const mutation of mutations) {
    if (isExtensionOnlyMutation(mutation)) {
      continue;
    }
    addClosestLyrics(mutation.target, lyrics);
    for (const node of mutation.addedNodes || []) {
      addLyricsFromNode(node, lyrics);
    }
  }
  return lyrics;
}

const lyricsObserver = new MutationObserver((mutations) => {
  const lyrics = getMutationLyrics(mutations);
  if (lyrics.size > 0) {
    void translateWhenEnabled(lyrics);
  }
});

const observationRoot = document.documentElement || document.body;
if (observationRoot) {
  lyricsObserver.observe(observationRoot, {
    childList: true,
    characterData: true,
    subtree: true,
  });
}
const initialLyrics = new Set();
for (const lyrics of document.querySelectorAll(SongLyricsSelector)) {
  addClosestLyrics(lyrics, initialLyrics);
}
void translateWhenEnabled(initialLyrics);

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

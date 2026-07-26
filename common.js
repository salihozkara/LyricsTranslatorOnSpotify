const LyricsLoaded = "data-lyrics-translator-language";
const TranslationLineClass = "lyrics-translator-line";
const SongLyricsSelector = '[data-testid="lyrics-line"] div';

async function translateText(text, targetLanguage, fetchImpl = globalThis.fetch) {
  const url = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=${targetLanguage}&dt=t&q=${encodeURIComponent(
    text
  )}`;
  const response = await fetchImpl(url);

  if (!response.ok) {
    throw new Error(`Translation service returned ${response.status}`);
  }

  const data = await response.json();
  const translatedText = Array.isArray(data?.[0])
    ? data[0]
        .map((fragment) => (typeof fragment?.[0] === "string" ? fragment[0] : ""))
        .join("")
    : "";

  if (!translatedText) {
    throw new Error("Translation service returned no text");
  }

  return translatedText;
}

function getSongLyrics(root = document) {
  return Array.from(root.querySelectorAll(SongLyricsSelector));
}

function getTranslationLines(lyrics) {
  return Array.from(lyrics.getElementsByClassName(TranslationLineClass));
}

function removeTranslationLines(lyrics) {
  getTranslationLines(lyrics).forEach((line) => line.remove());
}

async function translateLyrics(lyrics, targetLanguage, lyricsColor, translateImpl = translateText) {
  if (!lyrics || !targetLanguage) {
    return "skipped";
  }

  if (lyrics.getAttribute(LyricsLoaded) === targetLanguage) {
    return "skipped";
  }

  const lyricsText = lyrics.innerText;
  if (!lyricsText) {
    return "skipped";
  }

  removeTranslationLines(lyrics);
  lyrics.setAttribute(LyricsLoaded, targetLanguage);

  try {
    const translatedLyrics = await translateImpl(lyricsText, targetLanguage);
    if (translatedLyrics === lyricsText) {
      lyrics.removeAttribute(LyricsLoaded);
      return "skipped";
    }

    const translatedLine = document.createElement("p");
    translatedLine.className = TranslationLineClass;
    translatedLine.textContent = translatedLyrics;
    translatedLine.style.color = lyricsColor;
    lyrics.append(translatedLine);
    return "translated";
  } catch (error) {
    lyrics.removeAttribute(LyricsLoaded);
    console.error("Translation error:", error);
    return "failed";
  }
}

async function translateSongLyrics(targetLanguage, lyricsColor, root = document) {
  const results = [];
  for (const lyrics of getSongLyrics(root)) {
    results.push(await translateLyrics(lyrics, targetLanguage, lyricsColor));
  }
  return globalThis.AppCore.summarizeTranslationResults(results);
}

async function resetSongLyrics(root = document) {
  const results = getSongLyrics(root).map((lyrics) => {
    const hadTranslation =
      lyrics.hasAttribute(LyricsLoaded) || getTranslationLines(lyrics).length > 0;
    lyrics.removeAttribute(LyricsLoaded);
    removeTranslationLines(lyrics);
    return hadTranslation ? "translated" : "skipped";
  });
  return globalThis.AppCore.summarizeTranslationResults(results);
}

async function changeColor(color, root = document) {
  const results = getSongLyrics(root).map((lyrics) => {
    const lines = getTranslationLines(lyrics);
    lines.forEach((line) => {
      line.style.color = color;
    });
    return lines.length > 0 ? "translated" : "skipped";
  });
  return globalThis.AppCore.summarizeTranslationResults(results);
}

const translationApi = {
  translateText,
  translateLyrics,
  translateSongLyrics,
  resetSongLyrics,
  changeColor,
};

Object.assign(globalThis, translationApi);
if (typeof module !== "undefined" && module.exports) {
  module.exports = translationApi;
}

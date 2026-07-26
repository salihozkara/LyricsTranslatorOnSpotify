const LyricsLoaded = "data-lyrics-translator-language";
const LyricsSourceFingerprint = "data-lyrics-translator-source";
const TranslationLineClass = "lyrics-translator-line";
const SongLyricsSelector = '[data-testid="lyrics-line"] div';
const TranslationRequestTimeoutMs = 15000;
const translationGenerations = new WeakMap();
const activeTranslationRequests = new WeakMap();

async function translateText(
  text,
  targetLanguage,
  fetchImpl = globalThis.fetch,
  timeoutMs = TranslationRequestTimeoutMs
) {
  const url = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=${targetLanguage}&dt=t&q=${encodeURIComponent(
    text
  )}`;
  const controller = new AbortController();
  const boundedTimeout =
    Number.isFinite(timeoutMs) && timeoutMs > 0
      ? timeoutMs
      : TranslationRequestTimeoutMs;
  let timedOut = false;
  let timeoutId;
  const timeout = new Promise((_, reject) => {
    timeoutId = setTimeout(() => {
      timedOut = true;
      controller.abort();
      reject(new Error("Translation request timed out"));
    }, boundedTimeout);
  });
  const request = Promise.resolve().then(async () => {
    const response = await fetchImpl(url, { signal: controller.signal });

    if (!response.ok) {
      throw new Error(`Translation service returned ${response.status}`);
    }

    const data = await response.json();
    const translatedText = Array.isArray(data?.[0])
      ? data[0]
          .map((fragment) =>
            typeof fragment?.[0] === "string" ? fragment[0] : ""
          )
          .join("")
      : "";

    if (!translatedText) {
      throw new Error("Translation service returned no text");
    }

    return translatedText;
  });

  try {
    return await Promise.race([request, timeout]);
  } catch (error) {
    if (timedOut || error?.name === "AbortError") {
      throw new Error("Translation request timed out");
    }
    throw error;
  } finally {
    clearTimeout(timeoutId);
  }
}

function getSongLyrics(root = document) {
  const lyrics = new Set();
  for (const candidate of root.querySelectorAll(SongLyricsSelector)) {
    let canonical = candidate;
    let ancestor = canonical.parentElement?.closest?.(SongLyricsSelector);
    while (ancestor) {
      canonical = ancestor;
      ancestor = canonical.parentElement?.closest?.(SongLyricsSelector);
    }
    lyrics.add(canonical);
  }
  return Array.from(lyrics);
}

function getTranslationLines(lyrics) {
  return Array.from(lyrics.getElementsByClassName(TranslationLineClass));
}

function removeTranslationLines(lyrics) {
  getTranslationLines(lyrics).forEach((line) => line.remove());
}

function isTranslationLine(node) {
  return Boolean(
    node?.nodeType === 1 &&
      (
        node.classList?.contains(TranslationLineClass) ||
        String(node.className || "").split(/\s+/).includes(TranslationLineClass)
      )
  );
}

function getLyricsSourceText(lyrics) {
  function readNode(node) {
    if (node?.nodeType === 3) {
      return node.textContent || "";
    }
    if (node !== lyrics && isTranslationLine(node)) {
      return "";
    }
    return Array.from(node?.childNodes || []).map(readNode).join("");
  }

  if (lyrics?.childNodes) {
    return readNode(lyrics);
  }
  return lyrics?.innerText || "";
}

function getSourceFingerprint(text) {
  let hash = 2166136261;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return `${text.length}:${(hash >>> 0).toString(16)}`;
}

function isConnected(lyrics) {
  return typeof lyrics?.isConnected !== "boolean" || lyrics.isConnected;
}

function nextGeneration(lyrics) {
  const generation = (translationGenerations.get(lyrics) || 0) + 1;
  translationGenerations.set(lyrics, generation);
  return generation;
}

function invalidateTranslationRequest(lyrics) {
  nextGeneration(lyrics);
  activeTranslationRequests.delete(lyrics);
}

function hasTranslationRequestOwnership(lyrics, request) {
  return (
    activeTranslationRequests.get(lyrics) === request &&
    translationGenerations.get(lyrics) === request.generation &&
    lyrics.getAttribute(LyricsLoaded) === request.targetLanguage &&
    lyrics.getAttribute(LyricsSourceFingerprint) === request.sourceFingerprint
  );
}

function matchesTranslationRequestSource(lyrics, request) {
  return (
    getSourceFingerprint(getLyricsSourceText(lyrics)) === request.sourceFingerprint
  );
}

function ownsTranslationRequest(lyrics, request) {
  return (
    hasTranslationRequestOwnership(lyrics, request) &&
    matchesTranslationRequestSource(lyrics, request) &&
    isConnected(lyrics)
  );
}

function releaseOwnedRequest(lyrics, request) {
  if (!hasTranslationRequestOwnership(lyrics, request)) {
    return false;
  }
  activeTranslationRequests.delete(lyrics);
  const sourceMatches = matchesTranslationRequestSource(lyrics, request);
  if (sourceMatches) {
    lyrics.removeAttribute(LyricsLoaded);
    lyrics.removeAttribute(LyricsSourceFingerprint);
  }
  return sourceMatches;
}

async function translateLyrics(lyrics, targetLanguage, lyricsColor, translateImpl = translateText) {
  if (!lyrics || !targetLanguage || !isConnected(lyrics)) {
    return "skipped";
  }

  const lyricsText = getLyricsSourceText(lyrics);
  if (!lyricsText) {
    return "skipped";
  }
  const sourceFingerprint = getSourceFingerprint(lyricsText);
  const markerMatches =
    lyrics.getAttribute(LyricsLoaded) === targetLanguage &&
    lyrics.getAttribute(LyricsSourceFingerprint) === sourceFingerprint;
  const activeRequest = activeTranslationRequests.get(lyrics);

  if (
    markerMatches &&
    (
      (activeRequest && ownsTranslationRequest(lyrics, activeRequest)) ||
      getTranslationLines(lyrics).length > 0
    )
  ) {
    return "skipped";
  }

  const generation = nextGeneration(lyrics);
  activeTranslationRequests.delete(lyrics);
  removeTranslationLines(lyrics);
  const request = {
    generation,
    sourceFingerprint,
    targetLanguage,
  };
  activeTranslationRequests.set(lyrics, request);
  lyrics.setAttribute(LyricsLoaded, targetLanguage);
  lyrics.setAttribute(LyricsSourceFingerprint, sourceFingerprint);

  try {
    const translatedLyrics = await translateImpl(lyricsText, targetLanguage);
    if (!hasTranslationRequestOwnership(lyrics, request)) {
      return "skipped";
    }
    if (
      !matchesTranslationRequestSource(lyrics, request) ||
      !isConnected(lyrics)
    ) {
      releaseOwnedRequest(lyrics, request);
      return "skipped";
    }
    if (translatedLyrics === lyricsText) {
      releaseOwnedRequest(lyrics, request);
      return "skipped";
    }

    const translatedLine = document.createElement("p");
    translatedLine.className = TranslationLineClass;
    translatedLine.textContent = translatedLyrics;
    translatedLine.style.color = lyricsColor;
    if (!ownsTranslationRequest(lyrics, request)) {
      return "skipped";
    }
    lyrics.append(translatedLine);
    activeTranslationRequests.delete(lyrics);
    return "translated";
  } catch (error) {
    if (!releaseOwnedRequest(lyrics, request)) {
      return "skipped";
    }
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
      lyrics.hasAttribute(LyricsLoaded) ||
      activeTranslationRequests.has(lyrics) ||
      getTranslationLines(lyrics).length > 0;
    invalidateTranslationRequest(lyrics);
    lyrics.removeAttribute(LyricsLoaded);
    lyrics.removeAttribute(LyricsSourceFingerprint);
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

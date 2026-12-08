const LyricsLoaded = "data-lyrics-translator-language";
const LyricsSourceFingerprint = "data-lyrics-translator-source";
const LyricsFailed = "data-lt-google-failed";
const TranslationLineClass = "lyrics-translator-line";
const SongLyricsSelector = '[data-testid="lyrics-line"]';
const TranslationRequestTimeoutMs = 15000;
const translationGenerations = new WeakMap();
const activeTranslationRequests = new WeakMap();
const googleRequests = new Set();

async function canSendGoogleLyrics() {
  try {
    const runtime = (globalThis.browser || globalThis.chrome).runtime;
    if (runtime.getURL("/").startsWith("chrome-extension://")) return true;
    // Firefox exposes the permissions API in the background, outside content scripts.
    return (await runtime.sendMessage({ type: "google:consent" })) === true;
  } catch {
    return false;
  }
}

async function translateText(
  text,
  targetLanguage,
  fetchImpl = globalThis.fetch,
  timeoutMs = TranslationRequestTimeoutMs,
  signal
) {
  const url = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=${encodeURIComponent(targetLanguage)}&dt=t&q=${encodeURIComponent(
    text
  )}`;
  const controller = new AbortController();
  const cancel = () => controller.abort();
  if (signal?.aborted) throw new Error("Translation cancelled");
  signal?.addEventListener("abort", cancel, { once: true });
  googleRequests.add(controller);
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
    if (!await canSendGoogleLyrics() || controller.signal.aborted) throw new Error("Google translation is blocked", { cause: "googleBlocked" });
    let response;
    try {
      response = await fetchImpl(url, { signal: controller.signal, credentials: "omit", referrerPolicy: "no-referrer" });
    } catch (error) {
      if (controller.signal.aborted) throw error;
      throw new Error("Google Translate is unreachable", { cause: "googleUnreachable" });
    }

    if (!response.ok) {
      throw new Error(`Translation service returned ${response.status}`, {
        cause: response.status === 429 ? "googleRateLimited" : "googleServiceError",
      });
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
      throw new Error("Translation request timed out", { cause: "googleTimedOut" });
    }
    throw error;
  } finally {
    clearTimeout(timeoutId);
    signal?.removeEventListener("abort", cancel);
    googleRequests.delete(controller);
  }
}

function getSongLyrics(root = document) {
  return Array.from(root.querySelectorAll(SongLyricsSelector));
}

function getTranslationLines(lyrics) {
  return Array.from(lyrics.getElementsByClassName(TranslationLineClass));
}

function removeTranslationLines(lyrics) {
  lyrics.removeAttribute("data-lt-google-translated");
  getTranslationLines(lyrics).forEach((line) => line.remove());
}

function isTranslationLine(node) {
  return Boolean(
    node?.nodeType === 1 &&
      (
        node.hasAttribute?.("data-lt-ai-ui") ||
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
    // Spotify can put its own translation in a second div alongside the source.
    const first = Array.from(lyrics.childNodes).find((node) =>
      node.nodeType === 1 || (node.nodeType === 3 && node.textContent.trim()));
    return readNode(first?.tagName === "DIV" ? first : lyrics);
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
  lyrics.removeAttribute(LyricsFailed);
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

// Keep repeated choruses in this tab only. Failed requests can be retried.
const recentTranslations = new Map();
function clearTranslationCache(all, root = document) {
  translationRun++;
  const rows = getSongLyrics(root);
  if (all) {
    recentTranslations.clear();
  } else {
    const source = new Set(rows.map(getLyricsSourceText));
    for (const key of recentTranslations.keys()) {
      if (source.has(JSON.parse(key)[1])) recentTranslations.delete(key);
    }
  }
  // Keep the displayed text until the next translation replaces it.
  for (const row of rows) {
    invalidateTranslationRequest(row);
    row.removeAttribute(LyricsLoaded);
    row.removeAttribute(LyricsSourceFingerprint);
  }
}
function translateCached(text, language) {
  const key = JSON.stringify([language, text]);
  if (recentTranslations.has(key)) {
    return recentTranslations.get(key);
  }
  const pending = translateText(text, language).catch((error) => {
    if (recentTranslations.get(key) === pending) recentTranslations.delete(key);
    throw error;
  });
  if (recentTranslations.size >= 256) {
    recentTranslations.delete(recentTranslations.keys().next().value);
  }
  recentTranslations.set(key, pending);
  return pending;
}

async function translateLyrics(lyrics, targetLanguage, lyricsColor, translateImpl = translateCached, onFailure) {
  if (!lyrics || !targetLanguage || !isConnected(lyrics)) {
    return "skipped";
  }

  const lyricsText = getLyricsSourceText(lyrics);
  if (!lyricsText.trim()) {
    lyrics.removeAttribute(LyricsFailed);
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
  lyrics.removeAttribute(LyricsFailed);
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
    translatedLine.setAttribute("lang", targetLanguage);
    translatedLine.setAttribute("dir", "auto");
    translatedLine.textContent = translatedLyrics;
    translatedLine.style.color = lyricsColor;
    if (!ownsTranslationRequest(lyrics, request)) {
      return "skipped";
    }
    lyrics.append(translatedLine);
    lyrics.setAttribute("data-lt-google-translated", "");
    activeTranslationRequests.delete(lyrics);
    return "translated";
  } catch (error) {
    if (!releaseOwnedRequest(lyrics, request)) {
      return "skipped";
    }
    lyrics.setAttribute(LyricsFailed, "");
    onFailure?.(error?.cause || "googleServiceError");
    return "failed";
  }
}

let translationRun = 0;

async function translateRows(rows, targetLanguage, color, run) {
  const remaining = Array.from(rows);
  const results = Array(remaining.length).fill("skipped");
  if (remaining.length && !await canSendGoogleLyrics()) {
    return { ...globalThis.AppCore.summarizeTranslationResults(results), state: "google-blocked" };
  }
  let next = 0;
  let failureReason;
  let stopBatch = false;
  function failed(reason) {
    if (!stopBatch) failureReason = reason;
    if (reason === "googleRateLimited" || reason === "googleUnreachable" || reason === "googleBlocked") stopBatch = true;
  }
  async function worker() {
    while (run === translationRun && !stopBatch && next < remaining.length) {
      const index = next++;
      results[index] = await translateLyrics(remaining[index], targetLanguage, color, translateCached, failed);
    }
  }
  await Promise.all(Array.from({ length: Math.min(3, remaining.length) }, worker));
  const summary = globalThis.AppCore.summarizeTranslationResults(results);
  if (failureReason) summary.failureReason = failureReason;
  if (stopBatch && next < remaining.length && summary.translated === 0) summary.state = "failed";
  return summary;
}

function currentTranslationRun() {
  return translationRun;
}

async function translateSongLyrics(targetLanguage, lyricsColor, root = document) {
  return translateRows(getSongLyrics(root), targetLanguage, lyricsColor, ++translationRun);
}

async function resetSongLyrics(root = document) {
  translationRun++;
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

function stopGoogleTranslation() {
  for (const controller of googleRequests) controller.abort();
  return resetSongLyrics();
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
  clearTranslationCache,
  translateText,
  translateLyrics,
  translateSongLyrics,
  translateRows,
  currentTranslationRun,
  resetSongLyrics,
  stopGoogleTranslation,
  changeColor,
};

Object.assign(globalThis, translationApi);
if (typeof module !== "undefined" && module.exports) {
  module.exports = translationApi;
}

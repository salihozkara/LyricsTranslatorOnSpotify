(function (global) {
  "use strict";

  const DEFAULT_SETTINGS = Object.freeze({
    defaultTargetLanguage: "en",
    lyricsColor: "#a78bfa",
    autoTranslate: false,
    disabledLanguages: [],
    customLanguages: [],
  });

  let pageCatalog;
  function setPageCatalog(catalog) {
    pageCatalog = catalog;
  }

  function message(key, ...values) {
    const entry = pageCatalog?.[key];
    if (entry?.message) {
      return entry.message.replace(/\$(\w+)\$/g, (_, name) =>
        String(values[Number(entry.placeholders[name].content.slice(1)) - 1] ?? ""));
    }
    const i18n = (global.browser || global.chrome).i18n;
    return i18n.getMessage(key, values.map(String));
  }

  async function getGoogleConsent(api = global.browser || global.chrome) {
    if (api.runtime.getURL("/").startsWith("chrome-extension://")) return { allowed: true };
    const permissions = await api.permissions.getAll();
    if ("data_collection" in permissions) {
      return { allowed: Array.isArray(permissions.data_collection) && permissions.data_collection.includes("websiteContent") };
    }
    const { googleLyricsConsent } = await api.storage.local.get("googleLyricsConsent");
    return { custom: true, decided: typeof googleLyricsConsent === "boolean", allowed: googleLyricsConsent === true };
  }

  function normalizeLanguageCode(value) {
    return String(value ?? "").trim().toLowerCase();
  }

  function normalizeSettings(raw = {}, browserLanguage = "en") {
    const locale = normalizeLanguageCode(browserLanguage);
    const browserCode = /^zh-(?:tw|hk|mo|hant)(?:-|$)/.test(locale)
      ? "zh-tw"
      : locale.split("-")[0] || "en";
    return {
      defaultTargetLanguage:
        normalizeLanguageCode(raw.defaultTargetLanguage) || browserCode,
      lyricsColor:
        typeof raw.lyricsColor === "string" && /^#[0-9a-f]{6}$/i.test(raw.lyricsColor)
          ? raw.lyricsColor
          : DEFAULT_SETTINGS.lyricsColor,
      autoTranslate: raw.autoTranslate === true,
      translationOnly: raw.translationOnly === true,
      translationSize: Number.isInteger(raw.translationSize) && raw.translationSize >= 50 && raw.translationSize <= 150
        ? raw.translationSize : 72,
      disabledLanguages: Array.isArray(raw.disabledLanguages)
        ? [...raw.disabledLanguages]
        : [],
      customLanguages: Array.isArray(raw.customLanguages)
        ? [...raw.customLanguages]
        : [],
    };
  }

  function validateCustomLanguage(draft = {}, existing = [], originalCode) {
    const name = String(draft.name ?? "").trim();
    const code = normalizeLanguageCode(draft.code);

    if (!name) {
      return { valid: false, error: message("needName") };
    }

    if (!code) {
      return { valid: false, error: message("needCode") };
    }

    if (!/^[a-z][a-z0-9-]{0,14}$/i.test(code)) {
      return {
        valid: false,
        error: message("badCode"),
      };
    }

    const normalizedOriginalCode = normalizeLanguageCode(originalCode);
    const duplicate = Array.isArray(existing) && existing.some((language) =>
      normalizeLanguageCode(language && language.code) === code
    );
    if (duplicate && code !== normalizedOriginalCode) {
      return { valid: false, error: message("duplicate") };
    }

    return { valid: true, value: { name, code } };
  }

  function filterLanguages(items, query) {
    const normalizedQuery = String(query ?? "").trim().toLocaleLowerCase();
    if (!normalizedQuery) {
      return Array.isArray(items) ? [...items] : [];
    }

    return (Array.isArray(items) ? items : []).filter((item) => {
      const name = String(item && item.name ? item.name : "").toLocaleLowerCase();
      const code = normalizeLanguageCode(item && item.code);
      return name.includes(normalizedQuery) || code.includes(normalizedQuery);
    });
  }

  function getAvailableLanguages(builtIn, custom, disabled) {
    const disabledCodes = new Set((Array.isArray(disabled) ? disabled : []).map(normalizeLanguageCode));
    const addedCodes = new Set();
    const result = [];

    function addLanguage(language, isCustom) {
      const code = normalizeLanguageCode(language && language.code);
      if (!code || disabledCodes.has(code) || addedCodes.has(code)) {
        return;
      }

      addedCodes.add(code);
      result.push(isCustom ? { ...language, isCustom: true } : { ...language });
    }

    (Array.isArray(builtIn) ? builtIn : []).forEach((language) => addLanguage(language, false));
    (Array.isArray(custom) ? custom : []).forEach((language) => addLanguage(language, true));
    return result;
  }

  function getTargetLanguage(available, preferred, hasSavedPreference) {
    const configured = available.find(item => normalizeLanguageCode(item.code) === preferred);
    const fallback = !hasSavedPreference && available.find(item => item.code === DEFAULT_SETTINGS.defaultTargetLanguage);
    return configured?.code || fallback?.code || available[0]?.code || preferred;
  }

  function isSpotifyUrl(url) {
    try {
      const parsed = new URL(url);
      return (parsed.protocol === "http:" || parsed.protocol === "https:") &&
        parsed.hostname === "open.spotify.com";
    } catch {
      return false;
    }
  }

  function summarizeTranslationResults(results) {
    const entries = Array.isArray(results) ? results : [];
    const translated = entries.filter((result) => result === "translated").length;
    const skipped = entries.filter((result) => result === "skipped").length;
    const failed = entries.filter((result) => result === "failed").length;
    const total = entries.length;
    let state = "unchanged";

    if (total === 0) {
      state = "empty";
    } else if (failed === total) {
      state = "failed";
    } else if (failed > 0 || (translated > 0 && skipped > 0)) {
      state = "partial";
    } else if (translated > 0) {
      state = "translated";
    }

    return { translated, skipped, failed, total, state };
  }

  const api = {
    DEFAULT_SETTINGS,
    getGoogleConsent,
    message,
    setPageCatalog,
    normalizeLanguageCode,
    normalizeSettings,
    validateCustomLanguage,
    filterLanguages,
    getAvailableLanguages,
    getTargetLanguage,
    isSpotifyUrl,
    summarizeTranslationResults,
  };

  global.AppCore = api;
  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  }
})(globalThis);

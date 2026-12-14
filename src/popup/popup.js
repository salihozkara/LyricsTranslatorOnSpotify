(function (global) {
  "use strict";

  const SETTINGS_KEYS = [
    "defaultTargetLanguage",
    "lyricsColor",
    "autoTranslate",
    "disabledLanguages",
    "customLanguages",
    "translationOnly", "translationSize", "popupLocale",
  ];
  const DEFAULT_LYRICS_COLOR = "#a78bfa";
  const { message } = global.AppCore;

  function getStatusPresentation(kind, summary = {}) {
    const { translated = 0, skipped = 0, failed = 0 } = summary;
    const status = (tone, label, detail) => ({
      tone, label: message(label), detail: detail || "",
    });
    switch (kind) {
      case "unsupported": return status("neutral", "open", message("unsupportedHint"));
      case "loading": return status("loading", { reset: "restoring", color: "updating" }[summary.action] || "working");
      case "translated":
      case "success":
        return status("success", "translated", message("counts", translated, skipped, failed));
      case "partial":
      case "failed": {
        const counts = message("counts", translated, skipped, failed);
        return status(kind === "failed" ? "danger" : "warning", kind,
          failed ? counts + ". " + message(summary.failureReason || "retry") : counts);
      }
      case "empty": return status("neutral", "empty", message("emptyHint"));
      case "unchanged": return status("neutral", "unchanged", message("unchangedHint"));
      case "reset": return translated ? status("success", "restored", message("changedLines", translated)) : status("neutral", "nothing");
      case "color": return translated ? status("success", "colorUpdated", message("changedLines", translated)) : status("neutral", "colorSaved", message("nextColor"));
      case "google-blocked": return status("warning", "googleBlocked");
      case "no-languages": return status("warning", "add", message("enableHint"));
      case "error": return status("danger", "notReady", message("refresh"));
      case "settings-error": return status("danger", "saveError");
      default: return status("neutral", "ready", message("readyHint"));
    }
  }

  function getPopupViewModel(settings, builtInLanguages, tab) {
    const normalizedSettings = global.AppCore.normalizeSettings(
      settings,
      global.navigator?.language
    );
    const availableLanguages = global.AppCore.getAvailableLanguages(
      builtInLanguages,
      normalizedSettings.customLanguages,
      normalizedSettings.disabledLanguages
    );
    const configuredLanguageCode = global.AppCore.normalizeLanguageCode(
      normalizedSettings.defaultTargetLanguage
    );
    const targetLanguage = global.AppCore.getTargetLanguage(
      availableLanguages, configuredLanguageCode, Boolean(settings?.defaultTargetLanguage)
    );
    const isSupported = global.AppCore.isSpotifyUrl(tab?.url);
    const hasActiveTab = tab?.id !== undefined && tab?.id !== null;

    return {
      settings: normalizedSettings,
      availableLanguages,
      targetLanguage,
      targetLanguageChanged:
        availableLanguages.length > 0 &&
        global.AppCore.normalizeLanguageCode(targetLanguage) !==
          configuredLanguageCode,
      lyricsColor: normalizedSettings.lyricsColor,
      autoTranslate: normalizedSettings.autoTranslate,
      tabId: tab?.id,
      isSupported,
      canTranslate: isSupported && hasActiveTab && availableLanguages.length > 0,
      canReset: isSupported && hasActiveTab,
    };
  }

  function getControlDisabledState(model, actionInFlight) {
    const unavailable = !model;
    const busy = actionInFlight === true;
    const hasLanguages = Boolean(model?.availableLanguages.length);

    return {
      language: unavailable || busy || !hasLanguages,
      autoTranslate: unavailable || busy,
      lyricsColor: unavailable || busy,
      resetColor: unavailable || busy,
      colorPresets: unavailable || busy,
      translate: unavailable || busy || !model?.canTranslate,
      reset: unavailable || busy || !model?.canReset,
    };
  }

  function createLatestIntentRunner(onBusyChange = () => {}) {
    const versions = new Map();
    const pending = new Map();
    let activePromise = null;

    async function drain() {
      try {
        while (pending.size > 0) {
          const [key, intent] = pending.entries().next().value;
          pending.delete(key);
          const persisted = await intent.persist();
          const isLatest = versions.get(key) === intent.version;

          if (persisted !== false && isLatest && intent.effect) {
            await intent.effect();
          }
        }
      } finally {
        activePromise = null;
        onBusyChange(false);
      }
    }

    return {
      enqueue(key, intent) {
        const version = (versions.get(key) || 0) + 1;
        versions.set(key, version);
        pending.set(key, { ...intent, version });

        if (!activePromise) {
          onBusyChange(true);
          activePromise = drain();
        }
        return activePromise;
      },
    };
  }

  function getBuiltInLanguages() {
    return typeof languages !== "undefined" ? languages : [];
  }

  function initializePopup() {
    const elements = {
      connectionStatus: document.getElementById("connectionStatus"),
      languageSelect: document.getElementById("languageSelect"),
      autoTranslateCheckbox: document.getElementById("autoTranslateCheckbox"),
      lyricsColor: document.getElementById("lyricsColor"),
      colorPreview: document.getElementById("colorPreview"),
      colorPresetButtons: Array.from(document.querySelectorAll("[data-color]")),
      resetColorButton: document.getElementById("resetColorButton"),
      actionStatus: document.getElementById("actionStatus"),
      statusLabel: document.getElementById("statusLabel"),
      statusDetail: document.getElementById("statusDetail"),
      translateButton: document.getElementById("translateButton"),
      resetButton: document.getElementById("resetButton"),
      editLanguages: document.getElementById("editLanguages"),
    };
    const state = {
      platform: global.ExtensionPlatform.create(),
      viewModel: null,
      actionInFlight: false,
      googleAllowed: false,
    };
    const size = document.getElementById("translationSize");
    const only = document.getElementById("translationOnly");
    const songCache = document.getElementById("clearSongCache");
    const allCache = document.getElementById("clearAllCache");
    const cacheFeedback = document.getElementById("cacheFeedback");
    const locale = document.getElementById("popupLocale");
    locale.addEventListener("change", async () => {
      if (await persistSettings({ popupLocale: locale.value })) location.reload();
    });

    function renderStatus(presentation) {
      cacheFeedback.textContent = "";
      elements.actionStatus.dataset.tone = presentation.tone;
      elements.statusLabel.textContent = presentation.label;
      elements.statusDetail.textContent = presentation.detail || "";
    }

    function renderConnection(isSupported) {
      document.getElementById("openSpotify").hidden = isSupported;
      elements.connectionStatus.dataset.connected = String(isSupported);
      elements.connectionStatus.textContent = isSupported
        ? message("connected")
        : message("unavailable");
    }

    function updateColorPreview(color) {
      elements.lyricsColor.value = color;
      elements.colorPreview.style.color = color;
      for (const button of elements.colorPresetButtons) {
        button.setAttribute("aria-pressed", String(button.dataset.color === color));
      }
    }

    function updateDisabledState() {
      const disabled = getControlDisabledState(
        state.viewModel,
        state.actionInFlight
      );

      elements.languageSelect.disabled = disabled.language;
      elements.autoTranslateCheckbox.disabled = disabled.autoTranslate;
      elements.lyricsColor.disabled = disabled.lyricsColor;
      elements.resetColorButton.disabled = disabled.resetColor;
      for (const button of elements.colorPresetButtons) {
        button.disabled = disabled.colorPresets;
      }
      elements.translateButton.disabled = disabled.translate || !state.googleAllowed;
      elements.resetButton.disabled = disabled.reset;
      songCache.disabled = disabled.reset;
      allCache.disabled = size.disabled = only.disabled = locale.disabled = disabled.lyricsColor;
      elements.actionStatus.setAttribute(
        "aria-busy",
        String(state.actionInFlight)
      );
    }

    function renderControls(model) {
      elements.languageSelect.replaceChildren();
      for (const language of model.availableLanguages) {
        const option = document.createElement("option");
        option.value = language.code;
        option.textContent = language.name;
        elements.languageSelect.append(option);
      }
      elements.languageSelect.value = model.targetLanguage;
      elements.autoTranslateCheckbox.checked = model.autoTranslate;
      only.checked = model.settings.translationOnly;
      size.value = model.settings.translationSize;
      updateColorPreview(model.lyricsColor);
      renderConnection(model.isSupported);
      renderStatus(
        !model.isSupported
          ? getStatusPresentation("unsupported")
          : model.availableLanguages.length === 0
            ? getStatusPresentation("no-languages")
            : getStatusPresentation(state.googleAllowed ? "ready" : "google-blocked")
      );
      updateDisabledState();
    }

    function setBusy(isBusy) {
      state.actionInFlight = isBusy;
      updateDisabledState();
    }

    async function performTabAction(action, message) {
      if (!state.viewModel?.canReset) {
        return;
      }
      if (action === "translate" && (!state.googleAllowed || !state.viewModel.canTranslate)) {
        return;
      }

      renderStatus(getStatusPresentation("loading", { action }));

      try {
        const response = await state.platform.sendTabMessage(
          state.viewModel.tabId,
          message
        );
        if (!response || response.ok !== true) {
          throw new Error(response?.error || "The receiver did not respond.");
        }

        const summary = response.summary || {};
        if (action === "translate") {
          renderStatus(getStatusPresentation(summary.state || "success", summary));
        } else {
          renderStatus(getStatusPresentation(action, summary));
        }
      } catch (error) {
        console.error(`Popup ${action} action failed:`, error);
        renderStatus(getStatusPresentation("error"));
      }
    }

    async function persistSettings(values) {
      try {
        await state.platform.setSettings(values);
        return true;
      } catch (error) {
        console.error("Popup settings update failed:", error);
        renderStatus(getStatusPresentation("settings-error"));
        return false;
      }
    }

    async function applyColor(color) {
      if (!state.viewModel) {
        return;
      }
      updateColorPreview(color);
      state.viewModel.lyricsColor = color;
      state.viewModel.settings.lyricsColor = color;
      await intentRunner.enqueue("color", {
        persist: () => persistSettings({ lyricsColor: color }),
        effect: () =>
          state.viewModel.canReset
            ? performTabAction("color", {
                type: "lyrics:color",
                lyricsColor: color,
              })
            : renderStatus(getStatusPresentation("unsupported")),
      });
    }

    elements.languageSelect.addEventListener("change", () => {
      if (!state.viewModel) {
        return;
      }
      const targetLanguage = elements.languageSelect.value;
      state.viewModel.targetLanguage = targetLanguage;
      state.viewModel.settings.defaultTargetLanguage = targetLanguage;
      void intentRunner.enqueue("language", {
        persist: () => persistSettings({ defaultTargetLanguage: targetLanguage }),
        effect: () => state.viewModel.autoTranslate && performTabAction("translate", {
          type: "lyrics:translate", targetLanguage, lyricsColor: state.viewModel.lyricsColor,
        }),
      });
    });

    elements.autoTranslateCheckbox.addEventListener("change", () => {
      if (!state.viewModel) {
        return;
      }
      const autoTranslate = elements.autoTranslateCheckbox.checked;
      state.viewModel.autoTranslate = autoTranslate;
      state.viewModel.settings.autoTranslate = autoTranslate;
      void intentRunner.enqueue("autoTranslate", {
        persist: () => persistSettings({ autoTranslate }),
        effect: () =>
          autoTranslate && state.viewModel.canTranslate
            ? performTabAction("translate", {
                type: "lyrics:translate",
                targetLanguage: state.viewModel.targetLanguage,
                lyricsColor: state.viewModel.lyricsColor,
              })
            : undefined,
      });
    });

    function enqueueTabAction(action, message) {
      if (
        !state.viewModel?.canReset ||
        (action === "translate" && !state.viewModel.canTranslate)
      ) {
        return;
      }
      void intentRunner.enqueue("tabAction", {
        persist: async () => true,
        effect: () => performTabAction(action, message),
      });
    }

    const intentRunner = createLatestIntentRunner(setBusy);
    size.addEventListener("input", () => {
      if (state.viewModel?.isSupported) {
        void state.platform.sendTabMessage(state.viewModel.tabId, {
          type: "lyrics:preview-size", size: Number(size.value),
        }).catch(() => {});
      }
    });
    for (const [input, setting, read] of [[only, "translationOnly", () => only.checked], [size, "translationSize", () => Number(size.value)]]) {
      input.addEventListener("change", () => {
        const value = read();
        void intentRunner.enqueue(setting, { persist: () => persistSettings({ [setting]: value }) });
      });
    }
    async function clearCache(all) {
      let ok = false;
      try {
        const tabId = state.viewModel.canReset ? state.viewModel.tabId : undefined;
        const result = all
          ? await (globalThis.browser || chrome).runtime.sendMessage({ type: "lyrics:clear-all-caches", tabId })
          : await state.platform.sendTabMessage(tabId, { type: "lyrics:clear-song-cache" });
        ok = result?.ok === true;
      } catch { /* Spotify tab access may have been revoked. */ }
      const label = message(ok ? "cacheCleared" : "spotifyAccess");
      renderStatus({ tone: ok ? "success" : "warning", label });
      cacheFeedback.textContent = label;
    }
    songCache.addEventListener("click", () => clearCache(false));
    allCache.addEventListener("click", () => clearCache(true));

    elements.lyricsColor.addEventListener("input", () => {
      updateColorPreview(elements.lyricsColor.value);
    });
    elements.lyricsColor.addEventListener("change", () => {
      void applyColor(elements.lyricsColor.value);
    });

    for (const button of elements.colorPresetButtons) {
      button.addEventListener("click", () => {
        void applyColor(button.dataset.color);
      });
    }

    elements.resetColorButton.addEventListener("click", () => {
      void applyColor(DEFAULT_LYRICS_COLOR);
    });

    elements.translateButton.addEventListener("click", () => {
      enqueueTabAction("translate", {
        type: "lyrics:translate",
        targetLanguage: state.viewModel.targetLanguage,
        lyricsColor: state.viewModel.lyricsColor,
      });
    });

    elements.resetButton.addEventListener("click", () => {
      enqueueTabAction("reset", { type: "lyrics:reset" });
    });

    elements.editLanguages.addEventListener("click", () => {
      void state.platform.openPage("editLanguages.html").catch((error) => {
        console.error("Opening language settings failed:", error);
        renderStatus(getStatusPresentation("settings-error"));
      });
    });

    return Promise.all([
      state.platform.getSettings(SETTINGS_KEYS),
      state.platform.getActiveTab(),
      global.AppCore.getGoogleConsent().catch(() => ({ allowed: false })),
      global.AppCore.pageMessagesReady,
    ])
      .then(async ([storedSettings, tab, consent]) => {
        const language = storedSettings.popupLocale;
        if (language && Array.from(locale.options).some(option => option.value === language)) {
          await global.AppCore.localizePage(language);
          locale.value = language;
        }
        state.googleAllowed = consent.allowed;
        document.getElementById("googleConsentLink").hidden = !consent.custom;
        const model = getPopupViewModel(
          storedSettings,
          getBuiltInLanguages(),
          tab
        );
        state.viewModel = model;
        let attached = true;
        if (model.canReset) {
          const api = globalThis.browser || chrome;
          attached = (await api.runtime.sendMessage({ type: "lyrics:connect-tab", tabId: model.tabId }).catch(() => null))?.ok === true;
        }

        if (model.targetLanguageChanged) {
          model.settings.defaultTargetLanguage = model.targetLanguage;
          await state.platform.setSettings({
            defaultTargetLanguage: model.targetLanguage,
          });
        }

        renderControls(model);
        if (!attached) renderStatus({ tone: "warning", label: message("spotifyAccess") });
      })
      .catch((error) => {
        console.error("Popup initialization failed:", error);
        state.viewModel = null;
        renderConnection(false);
        renderStatus(getStatusPresentation("error"));
        updateDisabledState();
      });
  }

  const api = {
    createLatestIntentRunner,
    getControlDisabledState,
    getStatusPresentation,
    getPopupViewModel,
  };
  Object.assign(global, api);
  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  }

  if (typeof document !== "undefined") {
    document.addEventListener("DOMContentLoaded", initializePopup);
  }
})(globalThis);

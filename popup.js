(function (global) {
  "use strict";

  const SETTINGS_KEYS = [
    "defaultTargetLanguage",
    "lyricsColor",
    "autoTranslate",
    "disabledLanguages",
    "customLanguages",
  ];
  const DEFAULT_LYRICS_COLOR = "#a78bfa";
  const SPOTIFY_NOT_READY =
    "Spotify is not ready yet. Refresh the Spotify tab and try again.";

  function lineCount(count, suffix) {
    return `${count} ${count === 1 ? "line" : "lines"} ${suffix}`;
  }

  function getStatusPresentation(kind, summary = {}) {
    const translated = Number.isFinite(summary.translated) ? summary.translated : 0;
    const skipped = Number.isFinite(summary.skipped) ? summary.skipped : 0;
    const failed = Number.isFinite(summary.failed) ? summary.failed : 0;

    switch (kind) {
      case "unsupported":
        return {
          tone: "neutral",
          label: "Open Spotify",
          detail: "Open lyrics on Spotify, then come back here.",
        };
      case "loading": {
        const loadingCopy = {
          translate: ["Translating lyrics", "This can take a moment."],
          reset: ["Restoring lyrics", "Removing translated lines."],
          color: ["Updating color", "Applying your color to translated lines."],
        };
        const [label, detail] = loadingCopy[summary.action] || loadingCopy.translate;
        return { tone: "loading", label, detail };
      }
      case "translated":
      case "success":
        return {
          tone: "success",
          label: "Lyrics translated",
          detail: translated > 0
            ? `${lineCount(translated, "translated")} successfully.`
            : "The lyrics are translated.",
        };
      case "partial": {
        const details = [];
        if (translated > 0) {
          details.push(lineCount(translated, "translated"));
        }
        if (skipped > 0) {
          details.push(`${skipped} skipped`);
        }
        if (failed > 0) {
          details.push(`${failed} failed`);
        }
        return {
          tone: "warning",
          label: "Partly translated",
          detail: details.length > 0
            ? `${details.join(" · ")}. ${
                failed > 0
                  ? "Refresh Spotify and try the failed lines again."
                  : "Try translating again."
              }`
            : "Some lyric lines could not be translated.",
        };
      }
      case "failed":
        return {
          tone: "danger",
          label: "Translation failed",
          detail: failed > 0
            ? `${lineCount(failed, "could not be translated")}. Try again.`
            : "The lyric lines could not be translated. Try again.",
        };
      case "empty":
        return {
          tone: "neutral",
          label: "No lyrics found",
          detail: "Open the lyrics view in Spotify and try again.",
        };
      case "unchanged":
        return {
          tone: "neutral",
          label: "Already up to date",
          detail: "No lyric lines needed translation.",
        };
      case "reset":
        return translated > 0
          ? {
              tone: "success",
              label: "Original lyrics restored",
              detail: `${lineCount(translated, "restored")}.`,
            }
          : {
              tone: "neutral",
              label: "Nothing to reset",
              detail: "There were no translated lines to remove.",
            };
      case "color":
        return translated > 0
          ? {
              tone: "success",
              label: "Color updated",
              detail: `${lineCount(translated, "updated")}.`,
            }
          : {
              tone: "neutral",
              label: "Color saved",
              detail: "It will be used for the next translation.",
            };
      case "no-languages":
        return {
          tone: "warning",
          label: "Add a language",
          detail: "Enable or add a language before translating.",
        };
      case "error":
        return {
          tone: "danger",
          label: "Spotify is not ready",
          detail: SPOTIFY_NOT_READY,
        };
      case "settings-error":
        return {
          tone: "danger",
          label: "Settings were not saved",
          detail: "Try again in a moment.",
        };
      case "ready":
      default:
        return {
          tone: "neutral",
          label: "Ready to translate",
          detail: "Choose a language, then translate the lyrics on this page.",
        };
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
    const configuredLanguage = availableLanguages.find(
      (language) =>
        global.AppCore.normalizeLanguageCode(language?.code) ===
        configuredLanguageCode
    );
    const targetLanguage = configuredLanguage
      ? configuredLanguage.code
      : availableLanguages[0]?.code || normalizedSettings.defaultTargetLanguage;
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
    };

    function renderStatus(presentation) {
      elements.actionStatus.dataset.tone = presentation.tone;
      elements.statusLabel.textContent = presentation.label;
      elements.statusDetail.textContent = presentation.detail;
    }

    function renderConnection(isSupported) {
      elements.connectionStatus.dataset.connected = String(isSupported);
      elements.connectionStatus.textContent = isSupported
        ? "Spotify connected"
        : "Spotify unavailable";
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
      elements.translateButton.disabled = disabled.translate;
      elements.resetButton.disabled = disabled.reset;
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
      updateColorPreview(model.lyricsColor);
      renderConnection(model.isSupported);
      renderStatus(
        !model.isSupported
          ? getStatusPresentation("unsupported")
          : model.availableLanguages.length === 0
            ? getStatusPresentation("no-languages")
            : getStatusPresentation("ready")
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
      if (action === "translate" && !state.viewModel.canTranslate) {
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
    ])
      .then(async ([storedSettings, tab]) => {
        const model = getPopupViewModel(
          storedSettings,
          getBuiltInLanguages(),
          tab
        );
        state.viewModel = model;

        if (model.targetLanguageChanged) {
          model.settings.defaultTargetLanguage = model.targetLanguage;
          await state.platform.setSettings({
            defaultTargetLanguage: model.targetLanguage,
          });
        }

        renderControls(model);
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

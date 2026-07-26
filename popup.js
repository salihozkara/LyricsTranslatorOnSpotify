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
            ? `${details.join(" · ")}.`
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
    const configuredLanguageAvailable = availableLanguages.some(
      (language) => language.code === normalizedSettings.defaultTargetLanguage
    );
    const targetLanguage = configuredLanguageAvailable
      ? normalizedSettings.defaultTargetLanguage
      : availableLanguages[0]?.code || normalizedSettings.defaultTargetLanguage;
    const isSupported = global.AppCore.isSpotifyUrl(tab?.url);
    const hasActiveTab = tab?.id !== undefined && tab?.id !== null;

    return {
      settings: normalizedSettings,
      availableLanguages,
      targetLanguage,
      targetLanguageChanged:
        availableLanguages.length > 0 &&
        targetLanguage !== normalizedSettings.defaultTargetLanguage,
      lyricsColor: normalizedSettings.lyricsColor,
      autoTranslate: normalizedSettings.autoTranslate,
      tabId: tab?.id,
      isSupported,
      canTranslate: isSupported && hasActiveTab && availableLanguages.length > 0,
      canReset: isSupported && hasActiveTab,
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
      const model = state.viewModel;
      const busy = state.actionInFlight;
      const hasLanguages = Boolean(model?.availableLanguages.length);

      elements.languageSelect.disabled = busy || !hasLanguages;
      elements.autoTranslateCheckbox.disabled = busy;
      elements.lyricsColor.disabled = busy;
      elements.resetColorButton.disabled = busy;
      for (const button of elements.colorPresetButtons) {
        button.disabled = busy;
      }
      elements.translateButton.disabled = busy || !model?.canTranslate;
      elements.resetButton.disabled = busy || !model?.canReset;
      elements.actionStatus.setAttribute("aria-busy", String(busy));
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

    async function runAction(action, message) {
      if (state.actionInFlight || !state.viewModel?.canReset) {
        return;
      }
      if (action === "translate" && !state.viewModel.canTranslate) {
        return;
      }

      setBusy(true);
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
      } finally {
        setBusy(false);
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
      updateColorPreview(color);
      state.viewModel.lyricsColor = color;
      state.viewModel.settings.lyricsColor = color;
      if (!(await persistSettings({ lyricsColor: color }))) {
        return;
      }

      if (state.viewModel.canReset) {
        await runAction("color", { type: "lyrics:color", lyricsColor: color });
      } else {
        renderStatus(getStatusPresentation("unsupported"));
      }
    }

    elements.languageSelect.addEventListener("change", () => {
      const targetLanguage = elements.languageSelect.value;
      state.viewModel.targetLanguage = targetLanguage;
      state.viewModel.settings.defaultTargetLanguage = targetLanguage;
      void persistSettings({ defaultTargetLanguage: targetLanguage });
    });

    elements.autoTranslateCheckbox.addEventListener("change", () => {
      const autoTranslate = elements.autoTranslateCheckbox.checked;
      state.viewModel.autoTranslate = autoTranslate;
      state.viewModel.settings.autoTranslate = autoTranslate;
      void (async () => {
        if (!(await persistSettings({ autoTranslate }))) {
          return;
        }
        if (autoTranslate && state.viewModel.canTranslate) {
          await runAction("translate", {
            type: "lyrics:translate",
            targetLanguage: state.viewModel.targetLanguage,
            lyricsColor: state.viewModel.lyricsColor,
          });
        }
      })();
    });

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
      void runAction("translate", {
        type: "lyrics:translate",
        targetLanguage: state.viewModel.targetLanguage,
        lyricsColor: state.viewModel.lyricsColor,
      });
    });

    elements.resetButton.addEventListener("click", () => {
      void runAction("reset", { type: "lyrics:reset" });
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
        renderConnection(false);
        renderStatus(getStatusPresentation("error"));
        updateDisabledState();
      });
  }

  const api = { getStatusPresentation, getPopupViewModel };
  Object.assign(global, api);
  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  }

  if (typeof document !== "undefined") {
    document.addEventListener("DOMContentLoaded", initializePopup);
  }
})(globalThis);

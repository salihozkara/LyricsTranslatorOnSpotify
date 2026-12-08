(function (global) {
  "use strict";

  const { message } = global.AppCore;
  const SETTINGS_KEYS = [
    "defaultTargetLanguage",
    "disabledLanguages",
    "customLanguages",
  ];
  const DELETE_CONFIRMATION_MS = 8000;

  function getCore() {
    if (!global.AppCore) {
      throw new Error("AppCore is unavailable.");
    }
    return global.AppCore;
  }

  function getLanguageCounts(builtIn, custom, disabled) {
    const core = getCore();
    const builtInLanguages = Array.isArray(builtIn) ? builtIn : [];
    const customLanguages = Array.isArray(custom) ? custom : [];
    const disabledCodes = new Set(
      (Array.isArray(disabled) ? disabled : []).map(core.normalizeLanguageCode)
    );

    return {
      enabled: core.getAvailableLanguages(
        builtInLanguages,
        customLanguages,
        disabled
      ).length,
      disabled: builtInLanguages.filter((language) =>
        disabledCodes.has(core.normalizeLanguageCode(language && language.code))
      ).length,
      custom: customLanguages.length,
    };
  }

  function getLanguageView(builtIn, custom, disabled, query) {
    const core = getCore();
    return {
      builtIn: core.filterLanguages(builtIn, query),
      custom: core.filterLanguages(custom, query),
      counts: getLanguageCounts(builtIn, custom, disabled),
    };
  }

  function createLanguageManager(options = {}) {
    const core = options.core || getCore();
    const documentRef = options.document || global.document;
    const platform = options.platform ||
      (global.ExtensionPlatform && global.ExtensionPlatform.create());
    const builtIn = Array.isArray(options.builtIn)
      ? options.builtIn
      : (typeof languages !== "undefined" ? languages : []);
    const browserLanguage = options.browserLanguage ||
      (global.navigator && global.navigator.language) ||
      "en";
    const setTimer = options.setTimer || global.setTimeout.bind(global);
    const clearTimer = options.clearTimer || global.clearTimeout.bind(global);

    if (!documentRef || !platform) {
      throw new Error("Language management dependencies are unavailable.");
    }

    const elements = {
      enabledCount: documentRef.getElementById("enabledCount"),
      disabledCount: documentRef.getElementById("disabledCount"),
      customCount: documentRef.getElementById("customCount"),
      search: documentRef.getElementById("languageSearch"),
      addForm: documentRef.getElementById("customLanguageForm"),
      addName: documentRef.getElementById("customLanguageName"),
      addCode: documentRef.getElementById("customLanguageCode"),
      addSubmit: documentRef.getElementById("customLanguageSubmit"),
      addError: documentRef.getElementById("customLanguageError"),
      customList: documentRef.getElementById("custom-languages-list"),
      builtInList: documentRef.getElementById("default-languages-list"),
      customEmpty: documentRef.getElementById("customEmptyState"),
      searchEmpty: documentRef.getElementById("searchEmptyState"),
      notice: documentRef.getElementById("pageNotice"),
    };

    const missingElement = Object.entries(elements).find(([, element]) => !element);
    if (missingElement) {
      throw new Error(`Missing language management element: ${missingElement[0]}`);
    }

    function setInitializationControlsDisabled(disabled) {
      elements.search.disabled = disabled;
      elements.addName.disabled = disabled;
      elements.addCode.disabled = disabled;
      elements.addSubmit.disabled = disabled;
    }

    setInitializationControlsDisabled(true);

    let settings = null;
    let query = "";
    let editingIndex = -1;
    let editError = "";
    let pendingDeleteIndex = -1;
    let deleteTimer = null;
    let focusPendingDelete = false;
    let focusEditIndex = -1;
    let pendingFocusElement = null;
    let started = false;
    let busy = false;

    function createElement(tagName, className, text) {
      const element = documentRef.createElement(tagName);
      if (className) {
        element.className = className;
      }
      if (text !== undefined) {
        element.textContent = text;
      }
      return element;
    }

    function createButton(label, className, action, accessibleName) {
      const button = createElement("button", className, label);
      button.type = "button";
      if (accessibleName) {
        button.setAttribute("aria-label", accessibleName);
      }
      button.addEventListener("click", action);
      return button;
    }

    function normalizedCode(language) {
      return core.normalizeLanguageCode(language && language.code);
    }

    function uniqueDisabled(codes) {
      const seen = new Set();
      const result = [];
      for (const value of Array.isArray(codes) ? codes : []) {
        const code = core.normalizeLanguageCode(value);
        if (code && !seen.has(code)) {
          seen.add(code);
          result.push(code);
        }
      }
      return result;
    }

    function showNotice(message, tone = "neutral") {
      elements.notice.textContent = message;
      elements.notice.setAttribute("data-tone", tone);
    }

    function setAddError(message) {
      elements.addError.textContent = message;
      if (message) {
        elements.addName.setAttribute("aria-invalid", "true");
        elements.addCode.setAttribute("aria-invalid", "true");
      } else {
        elements.addName.removeAttribute("aria-invalid");
        elements.addCode.removeAttribute("aria-invalid");
      }
    }

    function isDisabled(language) {
      const code = normalizedCode(language);
      return uniqueDisabled(settings.disabledLanguages).includes(code);
    }

    function appendLanguageIdentity(row, language) {
      const identity = createElement("span", "language-identity");
      identity.append(
        createElement("strong", "language-name", String(language && language.name || "")),
        createElement("span", "language-code", String(language && language.code || ""))
      );
      row.append(identity);
    }

    function includesLanguageCode(items, code) {
      return items.some((language) => normalizedCode(language) === code);
    }

    function getDefaultTransition(customLanguages, disabledLanguages, preferredCode) {
      const currentCode = core.normalizeLanguageCode(
        settings.defaultTargetLanguage
      );
      const availableBefore = core.getAvailableLanguages(
        builtIn,
        settings.customLanguages,
        settings.disabledLanguages
      );
      const available = core.getAvailableLanguages(
        builtIn,
        customLanguages,
        disabledLanguages
      );
      const mutationRemovedCurrentDefault =
        includesLanguageCode(availableBefore, currentCode) &&
        !includesLanguageCode(available, currentCode);
      const normalizedPreferredCode = core.normalizeLanguageCode(preferredCode);

      return {
        available,
        defaultTargetLanguage: mutationRemovedCurrentDefault && available.length
          ? (
            includesLanguageCode(available, normalizedPreferredCode)
              ? normalizedPreferredCode
              : normalizedCode(available[0])
          )
          : null,
      };
    }

    function clearDeleteConfirmation() {
      if (deleteTimer !== null) {
        clearTimer(deleteTimer);
      }
      deleteTimer = null;
      pendingDeleteIndex = -1;
      focusPendingDelete = false;
    }

    function cancelDelete(index) {
      if (pendingDeleteIndex !== index) {
        return;
      }
      clearDeleteConfirmation();
      render();
    }

    async function persist(updates, apply, successMessage) {
      if (!settings || busy) {
        return false;
      }
      busy = true;
      try {
        await platform.setSettings(updates);
        apply();
        clearDeleteConfirmation();
        render();
        showNotice(successMessage, "success");
        return true;
      } catch (error) {
        console.error("Unable to save language settings.", error);
        showNotice(message("saveError"), "danger");
        return false;
      } finally {
        busy = false;
      }
    }

    async function toggleBuiltIn(language, shouldEnable) {
      if (!settings || busy) {
        return false;
      }
      const code = normalizedCode(language);
      let nextDisabled = uniqueDisabled(settings.disabledLanguages)
        .filter((disabledCode) => disabledCode !== code);

      if (!shouldEnable) {
        nextDisabled = uniqueDisabled([...nextDisabled, code]);
      }

      const updates = { disabledLanguages: nextDisabled };
      if (!shouldEnable) {
        const transition = getDefaultTransition(
          settings.customLanguages,
          nextDisabled
        );
        if (!transition.available.length) {
          showNotice(message("keepOne"), "danger");
          return false;
        }
        if (transition.defaultTargetLanguage) {
          updates.defaultTargetLanguage = transition.defaultTargetLanguage;
        }
      }

      return persist(
        updates,
        () => {
          settings.disabledLanguages = nextDisabled;
          if (updates.defaultTargetLanguage) {
            settings.defaultTargetLanguage = updates.defaultTargetLanguage;
          }
        },
        message("savedLanguage", language.name)
      );
    }

    async function addCustomLanguage(event) {
      event.preventDefault();
      if (!settings || busy) {
        return false;
      }
      const validation = core.validateCustomLanguage(
        { name: elements.addName.value, code: elements.addCode.value },
        [...builtIn, ...settings.customLanguages]
      );

      if (!validation.valid) {
        setAddError(validation.error);
        showNotice(validation.error, "danger");
        return false;
      }

      const nextCustom = [...settings.customLanguages, validation.value];
      const addedName = validation.value.name;
      return persist(
        { customLanguages: nextCustom },
        () => {
          settings.customLanguages = nextCustom;
          elements.addName.value = "";
          elements.addCode.value = "";
          setAddError("");
        },
        message("savedLanguage", addedName)
      );
    }

    function beginEdit(index) {
      if (!settings || busy) {
        return;
      }
      clearDeleteConfirmation();
      editingIndex = index;
      editError = "";
      focusEditIndex = index;
      render();
    }

    function cancelEdit() {
      editingIndex = -1;
      editError = "";
      render();
    }

    async function saveEdit(index, name, code) {
      if (!settings || busy) {
        return false;
      }
      const original = settings.customLanguages[index];
      if (!original) {
        return false;
      }

      const validation = core.validateCustomLanguage(
        { name, code },
        [
          ...builtIn,
          ...settings.customLanguages.filter(
            (_language, languageIndex) => languageIndex !== index
          ),
        ]
      );
      if (!validation.valid) {
        editError = validation.error;
        focusEditIndex = index;
        render();
        showNotice(validation.error, "danger");
        return false;
      }

      const nextCustom = settings.customLanguages.map((language, languageIndex) =>
        languageIndex === index ? validation.value : language
      );
      const updates = { customLanguages: nextCustom };
      const transition = getDefaultTransition(
        nextCustom,
        settings.disabledLanguages,
        validation.value.code
      );
      if (!transition.available.length) {
        editError = message("keepOne");
        focusEditIndex = index;
        render();
        showNotice(message("keepOne"), "danger");
        return false;
      }
      if (transition.defaultTargetLanguage) {
        updates.defaultTargetLanguage = transition.defaultTargetLanguage;
      }

      return persist(
        updates,
        () => {
          settings.customLanguages = nextCustom;
          if (updates.defaultTargetLanguage) {
            settings.defaultTargetLanguage = updates.defaultTargetLanguage;
          }
          editingIndex = -1;
          editError = "";
        },
        message("savedLanguage", validation.value.name)
      );
    }

    function beginDelete(index) {
      if (!settings || busy) {
        return;
      }
      clearDeleteConfirmation();
      pendingDeleteIndex = index;
      focusPendingDelete = true;
      deleteTimer = setTimer(() => {
        if (pendingDeleteIndex === index) {
          clearDeleteConfirmation();
          render();
        }
      }, DELETE_CONFIRMATION_MS);
      render();
    }

    async function deleteCustomLanguage(index) {
      if (!settings || busy) {
        return false;
      }
      const language = settings.customLanguages[index];
      if (!language) {
        return false;
      }

      const nextCustom = settings.customLanguages.filter(
        (_item, languageIndex) => languageIndex !== index
      );
      const transition = getDefaultTransition(
        nextCustom,
        settings.disabledLanguages
      );
      if (!transition.available.length) {
        clearDeleteConfirmation();
        render();
        showNotice(message("keepOne"), "danger");
        return false;
      }

      const updates = { customLanguages: nextCustom };
      if (transition.defaultTargetLanguage) {
        updates.defaultTargetLanguage = transition.defaultTargetLanguage;
      }

      return persist(
        updates,
        () => {
          settings.customLanguages = nextCustom;
          if (updates.defaultTargetLanguage) {
            settings.defaultTargetLanguage = updates.defaultTargetLanguage;
          }
          if (editingIndex === index) {
            editingIndex = -1;
            editError = "";
          }
        },
        message("removedLanguage", language.name || language.code)
      );
    }

    function createBuiltInRow(language) {
      const disabled = isDisabled(language);
      const row = createElement("li", "language-row");
      appendLanguageIdentity(row, language);

      const actions = createElement("span", "language-row-actions");
      const badge = createElement(
        "span",
        `status-badge ${disabled ? "status-disabled" : "status-enabled"}`,
        disabled ? message("disabled") : message("enabled")
      );
      const toggle = createButton(
        disabled ? message("enable") : message("disable"),
        `button ${disabled ? "button-secondary" : "button-quiet"}`,
        () => toggleBuiltIn(language, disabled)
      );
      toggle.setAttribute(
        "aria-label",
        message(disabled ? "enableNamed" : "disableNamed", language.name || language.code)
      );
      actions.append(badge, toggle);
      row.append(actions);
      return row;
    }

    function createEditRow(language, index) {
      const row = createElement("li", "language-row language-row-editing");
      const form = createElement("form", "inline-edit-form");

      const nameLabel = createElement("label", "inline-field");
      nameLabel.append(createElement("span", "field-label", message("languageName")));
      const nameInput = createElement("input", "text-input");
      nameInput.type = "text";
      nameInput.value = String(language && language.name || "");
      nameInput.setAttribute("autocomplete", "off");
      nameLabel.append(nameInput);
      if (focusEditIndex === index) {
        pendingFocusElement = nameInput;
        focusEditIndex = -1;
      }

      const codeLabel = createElement("label", "inline-field inline-code-field");
      codeLabel.append(createElement("span", "field-label", message("languageCode")));
      const codeInput = createElement("input", "text-input");
      codeInput.type = "text";
      codeInput.value = String(language && language.code || "");
      codeInput.setAttribute("autocomplete", "off");
      codeLabel.append(codeInput);

      const actions = createElement("span", "inline-edit-actions");
      const languageName = String(language && (language.name || language.code) ||
        message("custom"));
      const saveButton = createElement(
        "button",
        "button button-primary",
        message("save")
      );
      saveButton.type = "submit";
      saveButton.setAttribute("aria-label", message("saveNamed", languageName));
      actions.append(
        saveButton,
        createButton(
          message("cancel"),
          "button button-quiet",
          cancelEdit,
          message("cancelEdit", languageName)
        )
      );

      form.addEventListener("submit", (event) => {
        event.preventDefault();
        return saveEdit(index, nameInput.value, codeInput.value);
      });
      form.append(nameLabel, codeLabel, actions);

      if (editError) {
        const error = createElement("p", "field-error", editError);
        error.setAttribute("role", "alert");
        form.append(error);
      }
      row.append(form);
      return row;
    }

    function createCustomRow(language, index) {
      if (editingIndex === index) {
        return createEditRow(language, index);
      }

      const row = createElement("li", "language-row");
      appendLanguageIdentity(row, language);
      const actions = createElement("span", "language-row-actions");
      const languageName = String(language && (language.name || language.code) ||
        message("custom"));

      if (pendingDeleteIndex === index) {
        const confirm = createButton(
          message("confirm"),
          "button button-danger",
          () => deleteCustomLanguage(index),
          message("confirmNamed", languageName)
        );
        const cancel = createButton(
          message("cancel"),
          "button button-quiet",
          () => cancelDelete(index),
          message("cancelDelete", languageName)
        );
        actions.append(confirm, cancel);
        if (focusPendingDelete) {
          pendingFocusElement = confirm;
          focusPendingDelete = false;
        }
        row.addEventListener("focusout", (event) => {
          if (!event.relatedTarget || !row.contains(event.relatedTarget)) {
            cancelDelete(index);
          }
        });
      } else {
        actions.append(
          createButton(
            message("edit"),
            "button button-secondary",
            () => beginEdit(index),
            message("editNamed", languageName)
          ),
          createButton(
            message("delete"),
            "button button-quiet button-delete",
            () => beginDelete(index),
            message("deleteNamed", languageName)
          )
        );
      }

      row.append(actions);
      return row;
    }

    function render() {
      if (!settings) {
        return;
      }

      const view = getLanguageView(
        builtIn,
        settings.customLanguages,
        settings.disabledLanguages,
        query
      );
      elements.enabledCount.textContent = String(view.counts.enabled);
      elements.disabledCount.textContent = String(view.counts.disabled);
      elements.customCount.textContent = String(view.counts.custom);

      pendingFocusElement = null;
      const customRows = view.custom.map((language) =>
        createCustomRow(language, settings.customLanguages.indexOf(language))
      );
      const builtInRows = view.builtIn.map(createBuiltInRow);
      elements.customList.replaceChildren(...customRows);
      elements.builtInList.replaceChildren(...builtInRows);
      if (pendingFocusElement) {
        pendingFocusElement.focus();
        pendingFocusElement = null;
      }

      const hasQuery = Boolean(String(query).trim());
      elements.searchEmpty.hidden =
        !hasQuery || customRows.length + builtInRows.length > 0;
      elements.customEmpty.hidden =
        hasQuery || settings.customLanguages.length > 0;
    }

    function bindEvents() {
      elements.search.addEventListener("input", () => {
        if (!settings) {
          return;
        }
        query = elements.search.value;
        render();
      });
      elements.addForm.addEventListener("submit", addCustomLanguage);
    }

    async function start() {
      if (started) {
        return;
      }
      started = true;
      bindEvents();
      showNotice(message("loadingPrefs"), "loading");
      try {
        const rawSettings = await platform.getSettings(SETTINGS_KEYS);
        settings = core.normalizeSettings(rawSettings, browserLanguage);
        render();
        setInitializationControlsDisabled(false);
        showNotice(message("prefsReady"), "neutral");
      } catch (error) {
        console.error("Unable to load language settings.", error);
        settings = null;
        setInitializationControlsDisabled(true);
        showNotice(message("loadError"), "danger");
      }
    }

    return { start };
  }

  const api = {
    createLanguageManager,
    getLanguageCounts,
    getLanguageView,
  };

  global.LanguageManagement = api;
  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  }

  if (typeof document !== "undefined") {
    document.addEventListener("DOMContentLoaded", async () => {
      try {
        await global.AppCore.pageMessagesReady;
        createLanguageManager().start();
      } catch (error) {
        console.error("Unable to initialize language management.", error);
        const notice = document.getElementById("pageNotice");
        if (notice) {
          notice.textContent =
            message("loadError");
          notice.setAttribute("data-tone", "danger");
        }
      }
    });
  }
})(globalThis);

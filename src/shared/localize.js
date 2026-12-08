(() => {
  const i18n = (globalThis.browser || globalThis.chrome).i18n;
  function localizePage(message, lang, dir) {
    document.documentElement.lang = lang;
    document.documentElement.dir = dir;
    for (const element of document.querySelectorAll("[data-i18n]")) {
      element.textContent = message(element.dataset.i18n);
    }
    for (const element of document.querySelectorAll("[data-i18n-label]")) {
      element.setAttribute("aria-label", message(element.dataset.i18nLabel));
    }
    for (const element of document.querySelectorAll("[data-i18n-placeholder]")) {
      element.placeholder = message(element.dataset.i18nPlaceholder);
    }
  }
  AppCore.localizePage = localizePage;
  localizePage(AppCore.message, i18n.getUILanguage(), i18n.getMessage("@@bidi_dir") || "ltr");
})();

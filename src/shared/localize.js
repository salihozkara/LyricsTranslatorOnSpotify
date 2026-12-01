(() => {
  const { message } = AppCore;
  const i18n = (globalThis.browser || globalThis.chrome).i18n;
  document.documentElement.lang = i18n.getUILanguage();
  document.documentElement.dir = i18n.getMessage("@@bidi_dir") || "ltr";
  for (const element of document.querySelectorAll("[data-i18n]")) {
    element.textContent = message(element.dataset.i18n);
  }
  for (const element of document.querySelectorAll("[data-i18n-label]")) {
    element.setAttribute("aria-label", message(element.dataset.i18nLabel));
  }
  for (const element of document.querySelectorAll("[data-i18n-placeholder]")) {
    element.placeholder = message(element.dataset.i18nPlaceholder);
  }
})();

(() => {
  const { i18n, runtime } = globalThis.browser || globalThis.chrome;
  const locales = ["de", "en", "es", "fr", "pt_BR", "tr"];
  async function localizePage(language = i18n.getUILanguage()) {
    const tag = language.replaceAll("_", "-").toLowerCase();
    const locale = locales.find(id => id.replace("_", "-").toLowerCase() === tag)
      || locales.find(id => id === tag.split("-")[0]) || "en";
    try {
      // Chrome can retain the previous native catalog when an unpacked build changes in place.
      const response = await fetch(runtime.getURL(`_locales/${locale}/messages.json`), { cache: "no-store" });
      if (!response.ok) throw new Error("Catalog unavailable");
      AppCore.setPageCatalog(await response.json());
      document.documentElement.lang = locale.replace("_", "-");
      document.documentElement.dir = "ltr";
    } catch {
      AppCore.setPageCatalog(null);
      document.documentElement.lang = i18n.getUILanguage();
      document.documentElement.dir = i18n.getMessage("@@bidi_dir") || "ltr";
    }
    const { message } = AppCore;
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
  AppCore.pageMessagesReady = localizePage();
})();

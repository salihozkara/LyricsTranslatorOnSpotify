"use strict";

browser.runtime.onInstalled.addListener(async ({ reason }) => {
  if (reason !== "install" && reason !== "update") return;
  const consent = await AppCore.getGoogleConsent();
  if (consent.custom && !consent.decided) {
    await browser.tabs.create({ url: browser.runtime.getURL("googleConsent.html") });
  }
});

browser.runtime.onMessage.addListener((message, sender) => {
  if (message?.type === "google:consent" && sender.id === browser.runtime.id &&
      sender.frameId === 0 && /^https?:\/\/open\.spotify\.com\//.test(sender.url || "")) {
    return AppCore.getGoogleConsent().then(consent => consent.allowed);
  }
});

"""Check Chrome's native toolbar popup with Playwright and an unpacked build."""

import argparse
from pathlib import Path
from tempfile import TemporaryDirectory

from playwright.sync_api import sync_playwright


def check(chrome, extension):
    with TemporaryDirectory() as profile, sync_playwright() as playwright:
        context = playwright.chromium.launch_persistent_context(
            profile, executable_path=chrome, headless=False, no_viewport=True,
            chromium_sandbox=True, ignore_default_args=["--disable-extensions"],
            args=["--enable-unsafe-extension-debugging", "--disable-background-networking",
                  "--no-proxy-server", "--host-resolver-rules=MAP * ~NOTFOUND"],
        )
        try:
            session = context.browser.new_browser_cdp_session()
            extension_id = session.send("Extensions.loadUnpacked", {"path": str(extension)})["id"]
            inspector = context.pages[0]
            inspector.goto(f"chrome-extension://{extension_id}/aiSettings.html")
            inspector.evaluate("chrome.storage.sync.set({popupLocale: 'tr'})")
            song = context.new_page()
            song.route("https://open.spotify.com/**", lambda route: route.fulfill(
                content_type="text/html", body="<title>Sample song</title>"))
            song.goto("https://open.spotify.com/")
            song.bring_to_front()
            tabs = session.send("Target.getTargets", {"filter": [{"type": "tab"}]})["targetInfos"]
            target = next(tab["targetId"] for tab in tabs if tab["url"] == song.url)
            session.send("Extensions.triggerAction", {"id": extension_id, "targetId": target})
            inspector.wait_for_function("""() => {
                const popup = chrome.extension.getViews({type: "popup"})[0];
                return popup?.document.getElementById("connectionStatus")?.dataset.connected === "true" &&
                    popup.document.getElementById("popupLocale")?.value === "tr" &&
                    popup.document.querySelector("h1")?.textContent === "Şarkı Sözü Çevirmeni";
            }""", timeout=6000)
            for expanded in [False, True]:
                metrics = inspector.evaluate("""expanded => {
                    const popup = chrome.extension.getViews({type: "popup"})[0];
                    const doc = popup.document, root = doc.documentElement;
                    doc.querySelector("details").open = expanded;
                    const title = doc.querySelector("h1");
                    return [root.clientWidth, root.scrollWidth, title.clientWidth, title.scrollWidth];
                }""", expanded)
                width, scroll_width, title_width, title_scroll = metrics
                assert width >= 350 and scroll_width == width and title_scroll <= title_width, metrics
            print(f"Chrome {context.browser.version}: native popup fits at {width} CSS pixels")
        finally:
            context.close()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("chrome", help="Path to the Chrome executable")
    args = parser.parse_args()
    check(args.chrome, Path(__file__).resolve().parents[1] / "dist/chrome")

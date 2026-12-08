"""Check Chrome's native toolbar popup with Playwright and an unpacked build."""

import argparse
import json
from pathlib import Path
import shutil
from tempfile import TemporaryDirectory

from playwright.sync_api import sync_playwright


def check(chrome, extension):
    with TemporaryDirectory() as temporary, sync_playwright() as playwright:
        unpacked = Path(temporary) / "extension"
        shutil.copytree(extension, unpacked)
        english = Path("_locales/en/messages.json")
        previous = json.loads((unpacked / english).read_text(encoding="utf-8"))
        for key in ["aiListModels", "aiTestModel", "aiFastMode", "lyricsDisplay", "clearSongCache"]:
            del previous[key]
        (unpacked / english).write_text(json.dumps(previous), encoding="utf-8")
        context = playwright.chromium.launch_persistent_context(
            str(Path(temporary) / "profile"), executable_path=chrome, headless=False, no_viewport=True,
            locale="en-US",
            chromium_sandbox=True, ignore_default_args=["--disable-extensions"],
            args=["--lang=en-US", "--enable-unsafe-extension-debugging", "--disable-background-networking",
                  "--no-proxy-server", "--host-resolver-rules=MAP * ~NOTFOUND"],
        )
        try:
            session = context.browser.new_browser_cdp_session()
            extension_id = session.send("Extensions.loadUnpacked", {"path": str(unpacked)})["id"]
            inspector = context.pages[0]
            inspector.goto(f"chrome-extension://{extension_id}/aiSettings.html")
            assert inspector.evaluate("chrome.i18n.getMessage('aiListModels')") == ""
            shutil.copyfile(extension / english, unpacked / english)
            inspector.reload()
            inspector.get_by_role("button", name="List models", exact=True).wait_for()
            inspector.get_by_role("button", name="Test model", exact=True).wait_for()
            assert inspector.get_by_label("Disable reasoning", exact=False).count() == 1
            song = context.new_page()
            song.route("https://open.spotify.com/**", lambda route: route.fulfill(
                content_type="text/html", body="<title>Sample song</title>"))
            song.goto("https://open.spotify.com/")
            song.bring_to_front()
            tabs = session.send("Target.getTargets", {"filter": [{"type": "tab"}]})["targetInfos"]
            target = next(tab["targetId"] for tab in tabs if tab["url"] == song.url)
            session.send("Extensions.triggerAction", {"id": extension_id, "targetId": target})
            inspector.wait_for_function("""() => {
                const doc = chrome.extension.getViews({type: "popup"})[0]?.document;
                if (!doc || doc.getElementById("connectionStatus")?.dataset.connected !== "true") return false;
                doc.querySelector("details").open = true;
                return doc.querySelector("summary").innerText === "Lyrics appearance and cache" &&
                    doc.getElementById("clearSongCache").innerText === "Clear this song’s translation cache";
            }""", timeout=6000)
            inspector.bring_to_front()
            inspector.evaluate("chrome.storage.sync.set({popupLocale: 'tr'})")
            song.bring_to_front()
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
            print(f"Chrome {context.browser.version}: settings and popup labels survived a catalog update; native popup fits at {width} CSS pixels")
        finally:
            context.close()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("chrome", help="Path to the Chrome executable")
    args = parser.parse_args()
    check(args.chrome, Path(__file__).resolve().parents[1] / "dist/chrome")

"""Exercise the toolbar controls across an extension reload without navigating Spotify."""

import argparse
import shutil
from pathlib import Path
from tempfile import TemporaryDirectory
from urllib.parse import parse_qs, urlsplit

from playwright.sync_api import expect, sync_playwright


def check(chrome, extension, previous):
    with TemporaryDirectory() as profile, TemporaryDirectory() as staging, sync_playwright() as playwright:
        installed = Path(staging) / "extension"
        shutil.copytree(previous or extension, installed)
        context = playwright.chromium.launch_persistent_context(
            profile, executable_path=chrome, headless=False, chromium_sandbox=True,
            no_viewport=True, locale="en-US", ignore_default_args=["--disable-extensions"],
            args=["--lang=en-US", "--enable-unsafe-extension-debugging", "--no-proxy-server",
                  "--disable-background-networking", "--host-resolver-rules=MAP * ~NOTFOUND"],
        )
        try:
            cdp = context.browser.new_browser_cdp_session()
            eid = cdp.send("Extensions.loadUnpacked", {"path": str(installed)})["id"]
            settings_url = f"chrome-extension://{eid}/aiSettings.html"
            manager = context.pages[0]
            manager.goto("chrome://extensions/")
            manager.evaluate("chrome.developerPrivate.updateProfileConfiguration({inDeveloperMode:true})")
            inspector = context.new_page()
            inspector.goto(settings_url)
            inspector.evaluate("chrome.storage.sync.set({autoTranslate:true,defaultTargetLanguage:'tr'})")
            calls = []

            def translate(route):
                line = parse_qs(urlsplit(route.request.url).query)["q"][0]
                calls.append(line)
                if line == "Retry sample" and calls.count(line) == 1:
                    route.fulfill(status=429, headers={"Access-Control-Allow-Origin": "*"})
                    return
                route.fulfill(json=[[["Translated " + line, line]]],
                              headers={"Access-Control-Allow-Origin": "*"})

            context.route("https://translate.googleapis.com/**", translate)
            songs = []
            def serve_song(route):
                n = int(parse_qs(urlsplit(route.request.url).query)["sample"][0])
                line = f"Sample {n}"
                content = f"""<!doctype html><title>Sample</title><style>
                    body {{background:#312035; color:#fff; font-family:system-ui}}
                    main {{padding:32px}} [data-testid="lyrics-line"] {{font:bold 40px/1.4 system-ui}}
                    </style><main><div data-testid="lyrics-line"><div><span>{line}</span></div></div></main>
                    <div data-testid="player-controls"><button data-testid="control-button-repeat">Repeat</button></div>"""
                route.fulfill(content_type="text/html", body=content)

            context.route("https://open.spotify.com/**", serve_song)
            for n in [1, 2]:
                tab = context.new_page()
                line = f"Sample {n}"
                tab.goto(f"https://open.spotify.com/lyrics?sample={n}")
                tab.evaluate("window.testDocument = 1")
                expect(tab.locator(".lyrics-translator-line")).to_have_text("Translated " + line)
                songs.append(tab)

            if previous:
                shutil.copytree(extension, installed, dirs_exist_ok=True)
            manager.bring_to_front()
            manager.evaluate("id=>chrome.developerPrivate.reload(id,{failQuietly:true})", eid)
            manager.wait_for_function("""async id => {
                const all = await chrome.developerPrivate.getExtensionsInfo();
                return all.some(e => e.id === id && e.state === 'ENABLED');
            }""", arg=eid)
            inspector = context.new_page()
            inspector.goto(settings_url)
            tab = songs[0]
            tab.bring_to_front()
            targets = cdp.send("Target.getTargets", {"filter": [{"type": "tab"}]})["targetInfos"]
            target = next(t["targetId"] for t in targets if t["url"] == tab.url)
            cdp.send("Extensions.triggerAction", {"id": eid, "targetId": target})
            inspector.wait_for_function("""() => {
              const w = chrome.extension.getViews({type:'popup'})[0];
              const clear = w?.document.querySelector('#clearSongCache');
              return clear && !clear.disabled;
            }""")
            popup = inspector.evaluate_handle("chrome.extension.getViews({type:'popup'})[0].document")
            popup.evaluate("d=>d.querySelector('details').open = true")
            for song in songs:
                expect(song.locator(".lyrics-translator-player-button")).to_have_count(1)
            popup.evaluate("""d=>{
              const size=d.querySelector('#translationSize');
              size.value='130'; size.dispatchEvent(new Event('input',{bubbles:true}));
            }""")
            expect(tab.locator(".lyrics-translator-line")).to_have_css("font-size", "52px")
            expect(songs[1].locator(".lyrics-translator-line")).to_have_css("font-size", "28.8px")
            popup.evaluate("d=>d.querySelector('#translationSize').dispatchEvent(new Event('change',{bubbles:true}))")
            expect(songs[1].locator(".lyrics-translator-line")).to_have_css("font-size", "52px")
            popup.evaluate("d=>d.querySelector('#translationOnly').click()")
            for song in songs:
                expect(song.locator('[data-testid="lyrics-line"] > div')).to_be_hidden(timeout=4500)
                expect(song.locator(".lyrics-translator-line")).to_be_visible()
            popup.evaluate("d=>d.querySelector('#translationOnly').click()")
            for song in songs:
                expect(song.locator('[data-testid="lyrics-line"] > div')).to_be_visible()
                expect(song.locator(".lyrics-translator-line")).to_have_css("font-size", "52px")
            for control in ["clearSongCache", "clearAllCache"]:
                popup.evaluate("(d,id)=>d.getElementById(id).click()",control)
                inspector.wait_for_function("""() => chrome.extension.getViews({type:'popup'})[0]
                    .document.querySelector('#cacheFeedback').textContent === 'Translation cache cleared.'""")
                expect(tab.locator(".lyrics-translator-line")).to_be_visible()
                before = calls.count("Sample 1")
                popup.evaluate("d=>d.querySelector('#translateButton').click()")
                for _ in range(50):
                    if calls.count("Sample 1") > before: break
                    inspector.wait_for_timeout(50)
                assert calls.count("Sample 1") == before + 1, (control, calls)
                other_before = calls.count("Sample 2")
                inspector.evaluate("""async url => {
                    const [tab] = await chrome.tabs.query({url});
                    const result = await chrome.tabs.sendMessage(tab.id, {
                        type:'lyrics:translate',targetLanguage:'tr',lyricsColor:'#a78bfa'
                    });
                    if (!result?.ok) throw Error('Could not translate second tab');
                }""", songs[1].url)
                assert calls.count("Sample 2") == other_before + (control == "clearAllCache")
            for song in songs:
                assert song.evaluate("window.testDocument") == 1
                expect(song.locator(".lyrics-translator-line")).to_have_count(1)
            player_button = tab.locator(".lyrics-translator-player-button")
            player_button.click()
            expect(tab.locator(".lyrics-translator-line")).to_have_count(0)
            player_button.click()
            expect(tab.locator(".lyrics-translator-line")).to_have_count(1)
            tab.evaluate("""() => {
                const row = document.createElement('div');
                row.dataset.testid = 'lyrics-line';
                row.textContent = 'Retry sample';
                document.querySelector('main').append(row);
            }""")
            expect(player_button).to_have_accessible_name("Retry Google translation")
            player_button.click()
            expect(tab.locator(".lyrics-translator-line")).to_have_count(2)
            assert calls.count("Retry sample") == 2
            expect(tab.locator(".lyrics-translator-player-status")).to_be_empty()
            print(f"Chrome {context.browser.version}: live appearance and cache controls on open Spotify documents")
        finally:
            context.close()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("chrome")
    parser.add_argument("--previous", type=Path)
    args = parser.parse_args()
    check(args.chrome, Path(__file__).resolve().parents[1] / "dist/chrome", args.previous)

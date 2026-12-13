"""Offline same-ID storage upgrade rehearsal (not a release package).

The seed models the source-verified v9 library, not the full legacy add-on.
Both temporary packages use the original ID only inside a new WebDriver
profile, with loopback-only host access. Never install them in a user profile.
No live account is contacted and no automation is enabled.
"""
import json
import tempfile
import threading
import time
from http.server import ThreadingHTTPServer
from pathlib import Path
from zipfile import ZipFile

from selenium.webdriver.common.by import By
from selenium.webdriver.firefox.options import Options
from selenium.webdriver.support.ui import Select, WebDriverWait

from firefox_smoke import Handler, build_fixture_extension, start_firefox

LEGACY_ID = "auto-continue@local.example"
PRESET_ID = "offline-upgrade-preset"
PRESET_NAME = "Offline upgrade"
PRESET_TEXT = "Offline synthetic starter\nSecond line"


def seed_package(path):
    manifest = {
        "manifest_version": 3, "name": "Offline v9 storage seed",
        "version": "9.0.0",
        "browser_specific_settings": {"gecko": {"id": LEGACY_ID}},
        "permissions": ["storage"],
        "background": {"scripts": ["seed-background.js"]},
        "host_permissions": ["http://127.0.0.1/*"],
        "content_scripts": [{"matches": ["http://127.0.0.1/*"],
                             "js": ["seed.js"], "all_frames": False}]
    }
    seed = {"agentPresets:v1": {"revision": 7, "items": [
        {"id": PRESET_ID, "label": PRESET_NAME, "prompt": PRESET_TEXT}]}}
    # Session storage is not exposed to content scripts by default.
    # The disposable background listener accepts one fixed synthetic seed,
    # scoped to the fixture's top-level loopback origin.
    background = """
browser.runtime.onMessage.addListener((message,sender)=>{
  if(message?.type!=="offline-upgrade-seed"||
     sender.frameId!==0||!/^http:\\/\\/127\\.0\\.0\\.1:\\d+\\//.test(sender.url||""))
    return undefined;
  return (async()=>{
    await browser.storage.local.set(SEED);
    const sentinel={"armedRun:v1:tab:1":{enabled:true}};
    await browser.storage.session.set(sentinel);
    const local=await browser.storage.local.get("agentPresets:v1");
    const session=await browser.storage.session.get("armedRun:v1:tab:1");
    return {local:JSON.stringify(local)===JSON.stringify(SEED),
            session:session["armedRun:v1:tab:1"]?.enabled===true};
  })();
});
""".replace("SEED", json.dumps(seed))
    script = """
(async()=>{
  const result=await browser.runtime.sendMessage({type:"offline-upgrade-seed"});
  if(result?.local!==true||result?.session!==true)throw Error("Seed not confirmed");
  document.documentElement.setAttribute("data-offline-seed-ready","yes");
})().catch(()=>{document.documentElement.setAttribute("data-offline-seed-ready","error")});
"""
    with ZipFile(path, "w") as archive:
        archive.writestr("manifest.json", json.dumps(manifest))
        archive.writestr("seed.js", script)
        archive.writestr("seed-background.js", background)


def upgrade_package(directory):
    fixture = build_fixture_extension(directory)
    target = directory / "upgrade-rehearsal.xpi"
    with ZipFile(fixture) as source, ZipFile(target, "w") as out:
        manifest = json.loads(source.read("manifest.json"))
        assert manifest["host_permissions"] == ["http://127.0.0.1/*"]
        assert all(x["matches"] == ["http://127.0.0.1/*"]
                   for x in manifest["content_scripts"])
        manifest["browser_specific_settings"]["gecko"]["id"] = LEGACY_ID
        manifest["version"] = "10.0.0"
        manifest["name"] = "Offline upgrade rehearsal"
        for name in source.namelist():
            out.writestr(name, json.dumps(manifest) if name == "manifest.json"
                         else source.read(name))
    return target


def main():
    with ThreadingHTTPServer(("127.0.0.1", 0), Handler) as server:
        threading.Thread(target=server.serve_forever, daemon=True).start()
        try:
            with tempfile.TemporaryDirectory() as tmp:
                root = Path(tmp)
                seed = root / "legacy-seed.xpi"
                seed_package(seed)
                upgrade = upgrade_package(root)
                options = Options()
                options.add_argument("-headless")
                driver, _ = start_firefox(options, root)
                with driver:
                    url = f"http://127.0.0.1:{server.server_port}/"
                    assert driver.install_addon(str(seed), temporary=True) == LEGACY_ID
                    driver.get(url)
                    wait = WebDriverWait(driver, 40)
                    def seed_ready(d):
                        status = d.execute_script(
                            "return document.documentElement.dataset.offlineSeedReady")
                        if status == "error":
                            raise AssertionError("Offline seed failed: both storage writes must be confirmed")
                        return status == "yes"

                    wait.until(seed_ready)
                    # Replace in place, not uninstall/reinstall: preserve the
                    # browser's same-ID storage namespace or fail the rehearsal.
                    assert driver.install_addon(str(upgrade), temporary=True) == LEGACY_ID
                    driver.refresh()

                    def control(name):
                        return driver.find_element(By.ID, "autocontinue-firefox-panel").shadow_root.find_element(By.ID, name)

                    wait.until(lambda _: control("presets").is_enabled())
                    assert not control("stop").is_enabled()
                    picker = Select(control("presets"))
                    assert [o.get_attribute("value") for o in picker.options] == ["", PRESET_ID]
                    picker.select_by_value(PRESET_ID)
                    assert control("name").get_property("value") == PRESET_NAME
                    assert control("starter").get_property("value") == PRESET_TEXT
                    assert not control("stop").is_enabled()
                    driver.refresh()
                    wait.until(lambda _: control("presets").is_enabled())
                    assert PRESET_ID in [o.get_attribute("value") for o in Select(control("presets")).options]
                    time.sleep(8)
                    assert driver.execute_script("return window.sent.length") == 0
                    assert not control("stop").is_enabled()
                    print("Same-ID synthetic storage rehearsal passed; preset preserved, no automatic arming.")
        finally:
            server.shutdown()


if __name__ == "__main__":
    main()

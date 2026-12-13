"""Real Firefox integration smoke test, using only a loopback fixture.

A disposable copy of the extension is restricted to localhost. Production
source and permissions are never modified, and no ChatGPT account is used.
"""
import json
import argparse
import re
import shutil
import tempfile
import threading
import time
import zipfile
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

from selenium import webdriver
from selenium.webdriver.common.by import By
from selenium.common.exceptions import TimeoutException, WebDriverException
from selenium.webdriver.firefox.options import Options
from selenium.webdriver.firefox.service import Service
from selenium.webdriver.support.ui import WebDriverWait

ROOT = Path(__file__).resolve().parents[1]
FIXTURE = (ROOT / "tests" / "fixtures" / "chat.html").read_bytes()


class Handler(BaseHTTPRequestHandler):
    def do_GET(self):
        self.send_response(200)
        self.send_header("Content-Type", "text/html; charset=utf-8")
        self.send_header("Content-Length", str(len(FIXTURE)))
        self.end_headers()
        self.wfile.write(FIXTURE)


def build_fixture_extension(directory, navigation_origin=None, watchdog_origin=None):
    manifest = json.loads((ROOT / "manifest.json").read_text())
    names = set(manifest["background"]["scripts"])
    for item in manifest["content_scripts"]:
        names.update(item["js"])
        item["matches"] = ["http://127.0.0.1/*"]
    manifest["host_permissions"] = ["http://127.0.0.1/*"]
    manifest["browser_specific_settings"]["gecko"]["id"] = "autocontinue-smoke@local.example"
    manifest["name"] = "AutoContinue offline smoke fixture"
    build = directory / "extension"
    build.mkdir()
    for name in names:
        shutil.copyfile(ROOT / name, build / name)
    bridge = build / "firefox-bridge.js"
    source = bridge.read_text()
    start = source.index(" const allowed=url=>")
    end = source.index("\n", start)
    source = source[:start] + ' const allowed=url=>typeof url==="string"&&/^http:\\/\\/127\\.0\\.0\\.1:\\d+\\//.test(url);' + source[end:]
    bridge.write_text(source)
    if navigation_origin is not None:
        if not re.fullmatch(r"http://127\.0\.0\.1:[0-9]{1,5}", navigation_origin):
            raise ValueError("Navigation test origin must be loopback")
        action_file = build / "page-actions.js"
        source = action_file.read_text()
        original = '["https://chatgpt.com","https://chat.openai.com"].includes(window.location.origin)'
        if source.count(original) != 1:
            raise AssertionError("Navigation origin guard changed")
        source = source.replace(original, json.dumps([navigation_origin]) + ".includes(window.location.origin)")
        action_file.write_text(source)
    if watchdog_origin is not None:
        if not re.fullmatch(r"http://127\.0\.0\.1:[0-9]{1,5}", watchdog_origin):
            raise ValueError("Watchdog test origin must be loopback")
        supervisor = build / "progress-supervisor.js"
        source = supervisor.read_text()
        original = '["https://chatgpt.com/*","https://chat.openai.com/*"]'
        if source.count(original) != 1:
            raise AssertionError("Watchdog origin filter changed")
        # Firefox WebExtension match patterns cannot contain ports. Query
        # the loopback host, then restrict the returned tabs to this fixture.
        # https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/Match_patterns
        query = 'const tabs=await deadline(()=>api.tabs.query({url:' + original + '}));'
        if source.count(query) != 1:
            raise AssertionError("Watchdog tab query changed")
        replacement = ('const tabs=(await deadline(()=>api.tabs.query({url:["http://127.0.0.1/*"]})))'
                       '.filter(tab=>typeof tab.url==="string"&&tab.url.startsWith('
                       + json.dumps(watchdog_origin + "/") + '));')
        supervisor.write_text(source.replace(query, replacement))
        # Fixture-only read-only probe. It reports monitor metadata, never
        # settings, prompt text, or authority to act on a conversation.
        probe = """
browser.runtime.onMessage.addListener((message,sender)=>{
 if(message?.channel!=="offline-watchdog-probe")return undefined;
 if(sender.frameId!==0||!sender.tab?.url?.startsWith(ORIGIN+"/")||!sender.url?.startsWith(ORIGIN+"/"))return undefined;
 const key="autocontinue:watch:v1:"+sender.tab.id;
 return Promise.allSettled([
  browser.storage.session.get(key),
  browser.alarms.get("autocontinue-progress-v1"),
  browser.tabs.query({url:["http://127.0.0.1/*"]})
 ]).then(([stored,alarm,tabs])=>{
  const state=stored.status==="fulfilled"?stored.value[key]:null;
  return {monitor:state?{sequence:state.lastSequence,lastClock:state.lastClock,lastProgressAt:state.lastProgressAt,startedAt:state.startedAt,critical:state.criticalRecorded}:null,
   storageReadable:stored.status==="fulfilled",
   alarmScheduled:alarm.status==="fulfilled"&&!!alarm.value,
   tabDiscovered:tabs.status==="fulfilled"&&tabs.value.some(t=>t.id===sender.tab.id)};
 });
});
"""
        (build / "fixture-watchdog-background.js").write_text(probe.replace("ORIGIN", json.dumps(watchdog_origin)))
        (build / "fixture-watchdog-content.js").write_text("""
setInterval(async()=>{
 try{
  const state=await browser.runtime.sendMessage({channel:"offline-watchdog-probe"});
  document.documentElement.setAttribute("data-offline-watchdog",JSON.stringify(state));
 }catch{document.documentElement.setAttribute("data-offline-watchdog",JSON.stringify({probeFailed:true}))}
},1000);
""")
        manifest["background"]["scripts"].append("fixture-watchdog-background.js")
        manifest["content_scripts"][0]["js"].append("fixture-watchdog-content.js")
    (build / "manifest.json").write_text(json.dumps(manifest))
    archive = directory / "fixture.xpi"
    with zipfile.ZipFile(archive, "w") as out:
        for file in sorted(build.iterdir()):
            out.write(file, file.name)
    return archive


def panel_snapshot(driver, *, strict=False):
    """Use WebDriver's shadow-root endpoint, not a page-visible root."""
    result = {"mounted": False, "pageRootVisible": None, "status": None,
              "count": None, "log": None, "starterDisabled": None}
    try:
        host = driver.find_element(By.ID, "autocontinue-firefox-panel")
        result["mounted"] = True
        result["pageRootVisible"] = driver.execute_script(
            "return arguments[0].shadowRoot !== null", host)
        root = host.shadow_root
        for name in ("status", "count"):
            result[name] = root.find_element(By.ID, name).get_property("textContent")
        result["log"] = root.find_element(By.ID, "log").get_property("value")
        result["starterDisabled"] = not root.find_element(By.ID, "starter").is_enabled()
    except WebDriverException as error:
        if strict:
            raise
        result["inspectionError"] = type(error).__name__
    return result


def start_firefox(options, directory):
    """Retry only a specific transient driver startup failure, before addon installation."""
    for attempt in (1, 2):
        log_path = directory / f"geckodriver-start-{attempt}.log"
        service = Service(log_output=str(log_path))
        try:
            return webdriver.Firefox(options=options, service=service), log_path
        except WebDriverException as error:
            try:
                service.stop()
            except Exception as cleanup_error:
                print("Startup cleanup failed:", type(cleanup_error).__name__, flush=True)
                raise error
            print(f"Firefox startup attempt {attempt}: {error.msg}", flush=True)
            if log_path.exists():
                print(log_path.read_text(errors="replace")[-12000:], flush=True)
            if attempt == 2 or "failed to decode response from marionette" not in str(error).lower():
                raise
            time.sleep(2)
    raise AssertionError("Unreachable Firefox startup state")


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--editor", choices=("textarea", "contenteditable", "alternate-textarea", "alternate-contenteditable", "unwrapped-textarea", "unwrapped-contenteditable"), default="textarea")
    parser.add_argument("--idless", action="store_true")
    parser.add_argument("--markerless", action="store_true")
    args = parser.parse_args()
    server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    try:
        with tempfile.TemporaryDirectory() as tmp:
            archive = build_fixture_extension(Path(tmp))
            options = Options()
            options.add_argument("-headless")
            # Browser console diagnostics are confined to this synthetic fixture.
            options.set_preference("devtools.console.stdout.content", True)
            options.set_preference("extensions.logging.enabled", True)
            options.set_preference("browser.dom.window.dump.enabled", True)
            driver, log_path = start_firefox(options, Path(tmp))
            with driver:
                driver.install_addon(str(archive), temporary=True)
                driver.get(f"http://127.0.0.1:{server.server_port}/" + ("c/existing" if args.idless else "") + f"?editor={args.editor}" + ("&idless=1" if args.idless else "") + ("&markerless=1" if args.markerless else ""))
                wait = WebDriverWait(driver, 60)
                def control(name):
                    return driver.find_element(By.ID, "autocontinue-firefox-panel").shadow_root.find_element(By.ID, name)
                def enabled_control(name):
                    def locate(_):
                        element = control(name)
                        return element if element.is_enabled() else False
                    return wait.until(locate)
                try:
                    enabled_control("starter")
                except TimeoutException:
                    diagnostic = panel_snapshot(driver)
                    print("Fixture initialization diagnostic:", json.dumps(diagnostic), flush=True)
                    if log_path.exists():
                        lines = log_path.read_text(errors="replace").splitlines()
                        selected = [line for line in lines if any(term in line.lower() for term in (
                            "autocontinue", "javascript error", "background", "receiving end", "extensionerror"))]
                        print("Firefox diagnostic log:", "\\n".join(selected[-40:]), flush=True)
                    raise
                assert driver.execute_script(
                    "return document.getElementById('autocontinue-firefox-panel').shadowRoot === null"
                ), "Panel internals exposed through the page DOM"
                assert driver.execute_script("return window.sent.length") == 0
                starter = control("starter")
                starter.clear()
                starter.send_keys("Offline starting prompt")
                repeat = control("repeat")
                repeat.clear()
                repeat.send_keys("great lets continue" if args.idless else "Offline repeat prompt")
                enabled_control("save-settings").click()
                enabled_control("enable")
                # A real user draft must remain intact, even while automation is armed.
                if args.editor in ("contenteditable", "alternate-contenteditable", "unwrapped-contenteditable"):
                    editor = driver.find_element(By.ID, "fixture-alternate-editor" if args.editor.startswith("alternate") else "prompt-textarea")
                    editor.send_keys("Protected manual draft")
                    enabled_control("enable").click()
                    wait.until(lambda _: "protected" in control("status").text.lower())
                    time.sleep(5)
                    assert driver.execute_script("return window.sent.length") == 0
                    assert editor.text == "Protected manual draft", "User draft changed"
                    enabled_control("stop").click()
                    wait.until(lambda _: not control("stop").is_enabled())
                    editor.clear()
                    # Clearing the protected draft must allow immediate reassessment.
                    enabled_control("enable").click()
                else:
                    enabled_control("enable").click()
                # Exercise real trusted user input outside the composer
                # continuously while automation sends. A blanket inactivity
                # timer would never expire under this workload.
                driver.execute_script("""
                    const control=document.createElement('button');
                    control.id='fixture-unrelated-control';
                    control.type='button';control.textContent='Unrelated page activity';
                    control.style.cssText='position:fixed;left:8px;bottom:8px;z-index:1000';
                    document.body.append(control);
                """)
                def progress_during_activity(_):
                    if driver.execute_script("return window.sent.length >= 2"):
                        return True
                    driver.find_element(By.ID, "fixture-unrelated-control").click()
                    return False
                try:
                    wait.until(progress_during_activity)
                except TimeoutException:
                    diagnostic = panel_snapshot(driver)
                    diagnostic["sent"] = driver.execute_script("return window.sent")
                    print("Submission diagnostic:", json.dumps(diagnostic), flush=True)
                    raise
                assert driver.execute_script("return window.sent.slice(0,2)") == (
                    ["great lets continue", "great lets continue"] if args.idless else
                    ["Offline starting prompt", "Offline repeat prompt"])
                def verified_count(_):
                    label = control("count").text
                    words = label.split()
                    return len(words) >= 2 and words[0].isdigit() and int(words[0]) >= 2 and words[1] == "verified"
                wait.until(verified_count)
                assert int(control("count").text.split()[0]) <= driver.execute_script("return window.sent.length")
                enabled_control("stop").click()
                wait.until(lambda _: not control("stop").is_enabled())
                count = driver.execute_script("return window.sent.length")
                time.sleep(12)
                assert driver.execute_script("return window.sent.length") == count, "Submission after Stop"
                print(f"Firefox smoke passed ({args.editor}): automatic panel, settings, starter, repeat, manual stop.")
    finally:
        server.shutdown()
        server.server_close()


if __name__ == "__main__":
    main()

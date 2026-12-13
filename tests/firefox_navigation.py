"""Real Firefox reload and explicit conversation-end recovery.

Only the disposable loopback extension is allowed to navigate on the
synthetic origin. Production navigation policy and service holds are unchanged.
"""
import json
import tempfile
import threading
import time
from http.server import ThreadingHTTPServer
from pathlib import Path

from selenium import webdriver
from selenium.webdriver.common.by import By
from selenium.webdriver.firefox.options import Options
from selenium.webdriver.support.ui import WebDriverWait

from firefox_smoke import Handler, build_fixture_extension


def main():
    server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    origin = f"http://127.0.0.1:{server.server_port}"
    try:
        with tempfile.TemporaryDirectory() as tmp:
            archive = build_fixture_extension(Path(tmp), navigation_origin=origin)
            options = Options()
            options.add_argument("-headless")
            with webdriver.Firefox(options=options) as driver:
                driver.install_addon(str(archive), temporary=True)
                driver.get(origin + "/")
                wait = WebDriverWait(driver, 60)

                def js(source):
                    return driver.execute_script(source)

                def control(name):
                    return driver.find_element(
                        By.ID, "autocontinue-firefox-panel"
                    ).shadow_root.find_element(By.ID, name)

                def enabled(name):
                    def locate(_):
                        element = control(name)
                        return element if element.is_enabled() else False
                    return wait.until(locate)

                def verified_at_least(number):
                    def ready(_):
                        words = control("count").text.split()
                        return len(words) >= 2 and words[0].isdigit() and int(words[0]) >= number and words[1] == "verified"
                    wait.until(ready)

                def stop():
                    enabled("stop").click()
                    wait.until(lambda _: not control("stop").is_enabled())

                try:
                    for name, text in (("starter", "Offline navigation starter"), ("repeat", "Offline navigation repeat")):
                        field = enabled(name)
                        field.clear()
                        field.send_keys(text)
                    enabled("save-settings").click()
                    enabled("enable").click()
                    verified_at_least(2)
                    stop()

                    # This is an explicit synthetic conversation-length event,
                    # not a usage/rate/account restriction.
                    old_document = js("return window.fixtureDocumentId")
                    js("""
                        const alert = document.createElement('div');
                        alert.setAttribute('role','alert');
                        alert.textContent = 'This conversation has reached its maximum length';
                        document.body.append(alert);
                    """)
                    enabled("enable").click()
                    wait.until(lambda _: js("return window.fixtureDocumentId") not in (None, old_document))
                    verified_at_least(2)
                    assert js("return window.sent.slice(0,2)") == [
                        "Offline navigation starter", "Offline navigation repeat"]
                    print("Verified new-document recovery from synthetic conversation end.", flush=True)

                    stop()
                    old_document = js("return window.fixtureDocumentId")
                    driver.get(origin + "/")
                    assert js("return window.fixtureDocumentId") != old_document
                    assert enabled("starter").get_attribute("value") == "Offline navigation starter"
                    assert enabled("repeat").get_attribute("value") == "Offline navigation repeat"
                    enabled("enable")
                    time.sleep(8)
                    assert js("return window.sent.length") == 0, "Reload reactivated stopped run"
                    print("Stop and saved settings survived a full-document navigation.", flush=True)
                except Exception:
                    print("Navigation diagnostic:", json.dumps(js("""
                        const root = document.getElementById('autocontinue-firefox-panel')?.shadowRoot;
                        return {path: location.pathname, sent: window.sent, status: root?.getElementById('status')?.textContent,
                            count: root?.getElementById('count')?.textContent,
                            log: root?.getElementById('log')?.value};
                    """)), flush=True)
                    raise
    finally:
        server.shutdown()
        server.server_close()


if __name__ == "__main__":
    main()

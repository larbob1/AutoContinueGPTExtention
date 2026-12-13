"""Real Firefox confirmed submission recovery across a same-conversation reload.
The fixture persists synthetic turns in tab sessionStorage, not real account data.
"""
import argparse
import json
import tempfile
import threading
from http.server import ThreadingHTTPServer
from pathlib import Path
from selenium import webdriver
from selenium.webdriver.common.by import By
from selenium.webdriver.firefox.options import Options
from selenium.webdriver.support.ui import WebDriverWait
from firefox_smoke import Handler, build_fixture_extension


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--phase", choices=("starter", "repeat"), default="repeat")
    args = parser.parse_args()
    target = 1 if args.phase == "starter" else 2
    server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    try:
        with tempfile.TemporaryDirectory() as tmp:
            archive = build_fixture_extension(Path(tmp))
            options = Options()
            options.add_argument("-headless")
            with webdriver.Firefox(options=options) as driver:
                driver.install_addon(str(archive), temporary=True)
                driver.get(f"http://127.0.0.1:{server.server_port}/?reload={'starter' if target == 1 else '1'}")
                wait = WebDriverWait(driver, 60)

                def js(source):
                    return driver.execute_script(source)

                def control(name):
                    return driver.find_element(By.ID, "autocontinue-firefox-panel").shadow_root.find_element(By.ID, name)

                def enabled(name):
                    def locate(_):
                        element = control(name)
                        return element if element.is_enabled() else False
                    return wait.until(locate)

                def count():
                    words = control("count").text.split()
                    return int(words[0]) if words and words[0].isdigit() else -1

                try:
                    for name, value in (("starter", "Offline reload starter"), ("repeat", "Offline reload repeat")):
                        field = enabled(name)
                        field.clear()
                        field.send_keys(value)
                    enabled("save-settings").click()
                    enabled("enable").click()
                    wait.until(lambda _: js("return window.sent.length") == target)
                    wait.until(lambda _: "response pending" in control("status").text.lower())
                    assert count() == target - 1, "Incomplete response was counted"
                    old_doc = js("return window.fixtureDocumentId")
                    old_ids = js("return Array.from(document.querySelectorAll('[data-message-id]'), e=>e.dataset.messageId)")
                    driver.refresh()
                    assert js("return window.fixtureDocumentId") != old_doc
                    new_ids = js("return Array.from(document.querySelectorAll('[data-message-id]'), e=>e.dataset.messageId)")
                    assert new_ids[:len(old_ids)] == old_ids, "Fixture failed to restore baseline"
                    wait.until(lambda _: count() >= target)
                    wait.until(lambda _: js("return window.sent.length") >= 2)
                    assert js("return window.sent.slice(0,2)") == ["Offline reload starter", "Offline reload repeat"]
                    wait.until(lambda _: js("return window.sent.length") >= 3)
                    wait.until(lambda _: count() >= 3)
                    assert js("return window.sent.filter(x=>x==='Offline reload starter').length") == 1
                    enabled("stop").click()
                    wait.until(lambda _: not control("stop").is_enabled())
                    print(f"{args.phase} reload passed: durable evidence, verified completion, resumed continuation.", flush=True)
                except Exception:
                    print("Reload diagnostic:", json.dumps(js("""
                        const root = document.getElementById('autocontinue-firefox-panel')?.shadowRoot;
                        return {sent:window.sent,status:root?.getElementById('status')?.textContent,
                            count:root?.getElementById('count')?.textContent,log:root?.getElementById('log')?.value};
                    """)), flush=True)
                    raise
    finally:
        server.shutdown()
        server.server_close()


if __name__ == "__main__":
    main()

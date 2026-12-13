"""Offline Firefox fault recovery: no external service or account.
All faults are injected in the synthetic document, never the extension.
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
    try:
        with tempfile.TemporaryDirectory() as tmp:
            archive = build_fixture_extension(Path(tmp))
            options = Options()
            options.add_argument("-headless")
            with webdriver.Firefox(options=options) as driver:
                driver.install_addon(str(archive), temporary=True)
                driver.get(f"http://127.0.0.1:{server.server_port}/?editor=contenteditable&faults=1")
                wait = WebDriverWait(driver, 60)

                def control(name):
                    return driver.find_element(
                        By.ID, "autocontinue-firefox-panel"
                    ).shadow_root.find_element(By.ID, name)

                def enabled(name):
                    def locate(_):
                        element = control(name)
                        return element if element.is_enabled() else False
                    return wait.until(locate)

                def js(source):
                    return driver.execute_script(source)

                def sent():
                    return js("return window.sent.length")

                def status_contains(fragment):
                    wait.until(lambda _: fragment in control("status").text.lower())

                try:
                    for field, value in (("starter", "Offline fault starter"), ("repeat", "Offline fault repeat")):
                        element = enabled(field)
                        element.clear()
                        element.send_keys(value)
                    enabled("save-settings").click()
                    enabled("enable")

                    js("document.querySelector('form').hidden = true")
                    enabled("enable").click()
                    status_contains("message editor not found")
                    time.sleep(5)
                    assert sent() == 0, "Submission without composer"
                    print("Missing composer protected", flush=True)

                    js("""
                        const form = document.querySelector('form');
                        const attachment = document.createElement('span');
                        attachment.dataset.testid = 'file-preview-test';
                        attachment.textContent = 'Synthetic attachment';
                        form.append(attachment); form.hidden = false;
                    """)
                    status_contains("protected")
                    time.sleep(5)
                    assert sent() == 0, "Submission with attachment"
                    print("Attachment protected", flush=True)

                    js("""
                        document.querySelector('[data-testid=file-preview-test]').remove();
                        document.querySelector('[data-testid=send-button]').hidden = true;
                    """)
                    wait.until(lambda _: js("return document.querySelector('#prompt-textarea').innerText") == "Offline fault starter")
                    time.sleep(5)
                    assert sent() == 0, "Submission without visible Send"
                    js("document.querySelector('[data-testid=send-button]').hidden = false")

                    wait.until(lambda _: sent() == 1)
                    assert js("return !!document.querySelector('main > [data-testid=stop-button]')")
                    time.sleep(6)
                    assert sent() == 1, "Premature second submission during relocated Stop"
                    assert control("count").text.startswith("0 verified"), "Partial response counted"
                    wait.until(lambda _: sent() >= 2)
                    wait.until(lambda _: control("count").text.split()[0].isdigit()
                               and int(control("count").text.split()[0]) >= 2)
                    assert js("return window.sent.slice(0,2)") == ["Offline fault starter", "Offline fault repeat"]
                    print("Composer and send restored; relocated Stop respected; progress recovered", flush=True)

                    enabled("stop").click()
                    wait.until(lambda _: not control("stop").is_enabled())
                    baseline = sent()
                    js("""
                        const banner = document.createElement('div');
                        banner.id = 'synthetic-limit';
                        banner.setAttribute('role', 'alert');
                        banner.textContent = 'Usage limit reached';
                        document.body.append(banner);
                    """)
                    enabled("enable").click()
                    status_contains("usage limit")
                    time.sleep(5)
                    assert sent() == baseline, "Submission during explicit usage hold"
                    js("document.querySelector('#synthetic-limit').remove()")
                    status_contains("waiting for confirmed availability")
                    time.sleep(5)
                    assert sent() == baseline, "Unconfirmed availability bypassed hold"
                    enabled("stop").click()
                    wait.until(lambda _: not control("stop").is_enabled())
                    print("Usage hold respected despite banner disappearance", flush=True)
                    print("Firefox fault recovery passed.", flush=True)
                except Exception:
                    print("Fault diagnostic:", json.dumps(js("""
                        const root = document.getElementById('autocontinue-firefox-panel')?.shadowRoot;
                        return {sent: window.sent, status: root?.getElementById('status')?.textContent,
                            count: root?.getElementById('count')?.textContent,
                            log: root?.getElementById('log')?.value};
                    """)), flush=True)
                    raise
    finally:
        server.shutdown()
        server.server_close()


if __name__ == "__main__":
    main()

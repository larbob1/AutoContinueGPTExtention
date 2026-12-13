"""Isolated synthetic conversations in one real Firefox process.

Never connects to ChatGPT. The existing loopback-only extension builder
is reused unchanged. The foreground tab is left alone during each
observation window to exercise background-tab scheduling.
"""
import argparse
import json
import tempfile
import threading
import time
from http.server import ThreadingHTTPServer
from pathlib import Path

from selenium.webdriver.common.by import By
from selenium.webdriver.firefox.options import Options
from selenium.webdriver.support.ui import WebDriverWait

from firefox_smoke import Handler, build_fixture_extension, start_firefox

def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--tabs", type=int, choices=(3, 8, 20), default=3)
    args = parser.parse_args()
    tab_count = args.tabs
    first_window, second_window = {3: (110, 45), 8: (240, 120), 20: (600, 300)}[tab_count]
    server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    try:
        with tempfile.TemporaryDirectory() as tmp:
            archive = build_fixture_extension(Path(tmp))
            options = Options()
            options.add_argument("-headless")
            driver, startup_log = start_firefox(options, Path(tmp))
            with driver:
                driver.install_addon(str(archive), temporary=True)
                wait = WebDriverWait(driver, 60)
                tabs = []

                def control(name):
                    return driver.find_element(
                        By.ID, "autocontinue-firefox-panel"
                    ).shadow_root.find_element(By.ID, name)

                def enabled(name):
                    def locate(_):
                        element = control(name)
                        return element if element.is_enabled() else False
                    return wait.until(locate)

                def activate(handle):
                    driver.switch_to.window(handle)

                def observe(handle):
                    activate(handle)
                    return driver.execute_script("""
                        const panel = document.getElementById('autocontinue-firefox-panel')?.shadowRoot;
                        return {sent: [...window.sent],
                            status: panel?.getElementById('status')?.textContent,
                            count: panel?.getElementById('count')?.textContent,
                            log: panel?.getElementById('log')?.value};
                    """)

                try:
                    # Configure all tabs independently before enabling any.
                    for i in range(tab_count):
                        if i:
                            driver.switch_to.new_window("tab")
                        editor = "contenteditable" if i % 2 else "textarea"
                        driver.get(f"http://127.0.0.1:{server.server_port}/?editor={editor}&tab={i}")
                        tabs.append(driver.current_window_handle)
                        starter = enabled("starter")
                        starter.clear()
                        starter.send_keys(f"Offline starter {i}")
                        repeat = enabled("repeat")
                        repeat.clear()
                        repeat.send_keys(f"Offline repeat {i}")
                        enabled("save-settings").click()
                        enabled("enable")
                        assert driver.execute_script("return window.sent.length") == 0

                    for handle in tabs:
                        activate(handle)
                        enabled("enable").click()
                        enabled("stop")

                    # Leave the last tab in the foreground. Do not switch
                    # between tabs to help timers or inspect progress.
                    time.sleep(first_window)
                    first = [observe(handle) for handle in tabs]
                    print("First observation:", json.dumps([{**x, "log": (x["log"] or "")[-1500:]} for x in first]), flush=True)
                    def verified(result):
                        words = (result["count"] or "").split()
                        return int(words[0]) if words and words[0].isdigit() else -1

                    for i, result in enumerate(first):
                        sent = result["sent"]
                        assert len(sent) >= 2, f"Tab {i} failed to make two submissions"
                        assert 1 <= verified(result) <= len(sent), f"Tab {i} has invalid verified progress"
                        assert sent[0] == f"Offline starter {i}", f"Wrong starter in tab {i}"
                        assert all(s == f"Offline repeat {i}" for s in sent[1:]), (
                            f"Unexpected duplicate starter or cross-tab prompt in tab {i}"
                        )

                    # Stop only tab zero, leaving all other tabs running.
                    activate(tabs[0])
                    enabled("stop").click()
                    wait.until(lambda _: not control("stop").is_enabled())
                    stopped_count = len(observe(tabs[0])["sent"])
                    before = [observe(h) for h in tabs[1:]]
                    time.sleep(second_window)
                    after = [observe(handle) for handle in tabs]
                    print("Second observation:", json.dumps([{**x, "log": (x["log"] or "")[-1500:]} for x in after]), flush=True)
                    assert len(after[0]["sent"]) == stopped_count, "Stopped tab submitted again"
                    for i in range(1, tab_count):
                        sent = after[i]["sent"]
                        assert len(sent) > len(before[i-1]["sent"]), f"Tab {i} stopped submitting"
                        assert verified(after[i]) > verified(before[i-1]), f"Tab {i} stopped verifying responses"
                        assert verified(after[i]) <= len(sent), f"Tab {i} overcounted responses"
                        assert sent[0] == f"Offline starter {i}"
                        assert all(s == f"Offline repeat {i}" for s in sent[1:])
                    print(f"{tab_count}-tab smoke passed: per-tab verified progress, prompt isolation and isolated Stop.")
                finally:
                    for handle in tabs:
                        try:
                            activate(handle)
                            button = control("stop")
                            if button.is_enabled():
                                button.click()
                                wait.until(lambda _: not control("stop").is_enabled())
                        except Exception as error:
                            print("Fixture cleanup:", type(error).__name__, flush=True)
    finally:
        server.shutdown()
        server.server_close()


if __name__ == "__main__":
    main()

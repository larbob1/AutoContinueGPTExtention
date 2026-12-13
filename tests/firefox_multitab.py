"""Three isolated synthetic conversations in one real Firefox process.

Never connects to ChatGPT. The existing loopback-only extension builder
is reused unchanged. The foreground tab is left alone during each
observation window to exercise background-tab scheduling.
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

TAB_COUNT = 3
FIRST_WINDOW_SECONDS = 110
SECOND_WINDOW_SECONDS = 45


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
                            log: panel?.getElementById('log')?.value};
                    """)

                try:
                    # Configure all tabs independently before enabling any.
                    for i in range(TAB_COUNT):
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
                    time.sleep(FIRST_WINDOW_SECONDS)
                    first = [observe(handle) for handle in tabs]
                    print("First observation:", json.dumps(first), flush=True)
                    for i, result in enumerate(first):
                        sent = result["sent"]
                        assert len(sent) >= 2, f"Tab {i} failed to make two submissions"
                        assert sent[0] == f"Offline starter {i}", f"Wrong starter in tab {i}"
                        assert all(s == f"Offline repeat {i}" for s in sent[1:]), (
                            f"Unexpected duplicate starter or cross-tab prompt in tab {i}"
                        )

                    # Stop only tab zero, leaving the other two running.
                    activate(tabs[0])
                    enabled("stop").click()
                    wait.until(lambda _: not control("stop").is_enabled())
                    stopped_count = len(observe(tabs[0])["sent"])
                    before = [len(observe(h)["sent"]) for h in tabs[1:]]
                    time.sleep(SECOND_WINDOW_SECONDS)
                    after = [observe(handle) for handle in tabs]
                    print("Second observation:", json.dumps(after), flush=True)
                    assert len(after[0]["sent"]) == stopped_count, "Stopped tab submitted again"
                    for i in range(1, TAB_COUNT):
                        sent = after[i]["sent"]
                        assert len(sent) > before[i-1], f"Tab {i} stopped progressing"
                        assert sent[0] == f"Offline starter {i}"
                        assert all(s == f"Offline repeat {i}" for s in sent[1:])
                    print("Multi-tab smoke passed: per-tab progress, prompt isolation and isolated Stop.")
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

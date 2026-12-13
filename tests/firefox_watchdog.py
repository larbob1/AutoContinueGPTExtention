"""Real Firefox independent watchdog alarm and durable progress observation.

A disposable loopback extension exposes only synthetic monitor metadata
through a test-only read-only probe. Production code and permissions are unchanged.
"""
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
    server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    origin = f"http://127.0.0.1:{server.server_port}"
    try:
        with tempfile.TemporaryDirectory() as tmp:
            archive = build_fixture_extension(Path(tmp), watchdog_origin=origin)
            options = Options()
            options.add_argument("-headless")
            with webdriver.Firefox(options=options) as driver:
                driver.install_addon(str(archive), temporary=True)
                driver.get(origin + "/")
                wait = WebDriverWait(driver, 150)

                def control(name):
                    return driver.find_element(By.ID, "autocontinue-firefox-panel").shadow_root.find_element(By.ID, name)

                def enabled(name):
                    def locate(_):
                        element = control(name)
                        return element if element.is_enabled() else False
                    return wait.until(locate)

                def probe():
                    raw = driver.execute_script("return document.documentElement.getAttribute('data-offline-watchdog')")
                    return json.loads(raw) if raw is not None else None

                def monitor():
                    return (probe() or {}).get("monitor")

                try:
                    for name, value in (("starter", "Offline watchdog starter"), ("repeat", "Offline watchdog repeat")):
                        field = enabled(name)
                        field.clear()
                        field.send_keys(value)
                    enabled("save-settings").click()
                    enabled("enable").click()
                    wait.until(lambda _: (probe() or {}).get("alarmScheduled") is True
                               and (probe() or {}).get("tabDiscovered") is True
                               and (probe() or {}).get("storageReadable") is True)
                    print("Watchdog alarm registered and loopback tab discovered.", flush=True)
                    # Wait for the real one-minute browser alarm to record
                    # durable progress. Do not invoke a synthetic tick.
                    wait.until(lambda _: (monitor() or {}).get("sequence", 0) >= 1)
                    first = monitor()
                    assert first["critical"] is False
                    wait.until(lambda _: (monitor() or {}).get("sequence", 0) > first["sequence"])
                    second = monitor()
                    assert second["lastClock"] > first["lastClock"]
                    assert second["critical"] is False
                    assert second["sequence"] <= driver.execute_script("return window.sent.length")
                    enabled("stop").click()
                    wait.until(lambda _: not control("stop").is_enabled())
                    wait.until(lambda _: (probe() or {}).get("storageReadable") is True
                               and (probe() or {}).get("alarmScheduled") is True
                               and monitor() is None)
                    print("Firefox watchdog passed: independent alarms, durable progress advancement, cleanup after Stop.", flush=True)
                except Exception:
                    print("Watchdog diagnostic:", json.dumps({
                        "probe": probe(), "status": control("status").text,
                        "count": control("count").text, "log": control("log").get_attribute("value")
                    }), flush=True)
                    raise
    finally:
        server.shutdown()
        server.server_close()


if __name__ == "__main__":
    main()

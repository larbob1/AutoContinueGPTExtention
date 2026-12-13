"""Real-time offline endurance and independent failure detection.

Two loopback fixtures share one Firefox process. No live service, account,
accelerated clock, timer override, or manual wake is used.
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


def longest_completion_gap(started, completed, finished):
    """Include startup and trailing silence, not just gaps between responses."""
    if not started <= finished:
        raise AssertionError("Endurance clock reversed")
    if any(not started <= stamp <= finished for stamp in completed):
        raise AssertionError("Completion timestamp outside observation interval")
    boundaries = [started, *completed, finished]
    gaps = [right - left for left, right in zip(boundaries, boundaries[1:])]
    if any(gap < 0 for gap in gaps):
        raise AssertionError("Completion clock reversed")
    return max(gaps)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--minutes", type=int, choices=(35, 120), default=35)
    args = parser.parse_args()
    server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    origin = f"http://127.0.0.1:{server.server_port}"
    try:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            archive = build_fixture_extension(root, watchdog_origin=origin)
            options = Options()
            options.add_argument("-headless")
            driver, _ = start_firefox(options, root)
            with driver:
                driver.install_addon(str(archive), temporary=True)
                wait = WebDriverWait(driver, 60)
                handles = []

                def control(name):
                    return driver.find_element(By.ID, "autocontinue-firefox-panel").shadow_root.find_element(By.ID, name)

                def enabled(name):
                    def locate(_):
                        element = control(name)
                        return element if element.is_enabled() else False
                    return wait.until(locate)

                def probe():
                    raw = driver.execute_script("return document.documentElement.getAttribute('data-offline-watchdog')")
                    return json.loads(raw) if raw else {}

                def snapshot():
                    return {
                        "probe": probe(),
                        "count": control("count").text,
                        "status": control("status").text,
                        "sent": driver.execute_script("return [...window.sent]"),
                        "completedAt": driver.execute_script("return [...window.completedAt]"),
                        "now": driver.execute_script("return Date.now()"),
                        "log": (control("log").get_attribute("value") or "")[-1500:],
                    }

                try:
                    for i, label in enumerate(("healthy", "blocked")):
                        if i:
                            driver.switch_to.new_window("tab")
                        handles.append(driver.current_window_handle)
                        driver.get(origin + "/?endurance=" + label)
                        for field, value in (("starter", f"Offline {label} starter"), ("repeat", f"Offline {label} repeat")):
                            element = enabled(field)
                            element.clear()
                            element.send_keys(value)
                        enabled("save-settings").click()
                        enabled("enable")
                        if label == "blocked":
                            # A truly unavailable composer: no prompt can be
                            # inserted or submitted, and no live service is involved.
                            driver.execute_script("document.querySelector('form').hidden = true")
                        enabled("enable").click()
                        enabled("stop")
                        wait.until(lambda _: probe().get("alarmScheduled") is True and probe().get("tabDiscovered") is True)
                    # Keep the blocked tab in the foreground for the entire
                    # window. No polling or focus changes assist healthy timers.
                    began = time.monotonic()
                    time.sleep(args.minutes * 60)
                    assert time.monotonic() - began >= args.minutes * 60
                    blocked = snapshot()
                    driver.switch_to.window(handles[0])
                    healthy = snapshot()
                    print("Endurance observations:", json.dumps({"healthy": healthy, "blocked": blocked}), flush=True)

                    for result in (healthy, blocked):
                        assert result["probe"].get("storageReadable") is True
                        assert result["probe"].get("alarmScheduled") is True
                        assert result["probe"].get("monitor") is not None
                    hm, bm = healthy["probe"]["monitor"], blocked["probe"]["monitor"]
                    assert hm["sequence"] >= args.minutes // 3, "Healthy tab made insufficient progress"
                    assert hm["sequence"] <= len(healthy["completedAt"]) <= len(healthy["sent"]), "Healthy tab overcounted completed responses"
                    longest_gap = longest_completion_gap(hm["startedAt"], healthy["completedAt"], healthy["now"])
                    print(f"Longest healthy completion gap: {longest_gap / 1000:.1f} seconds", flush=True)
                    assert longest_gap <= 5 * 60 * 1000, "Healthy tab had a progress gap exceeding five minutes"
                    assert healthy["sent"][0] == "Offline healthy starter"
                    assert all(s == "Offline healthy repeat" for s in healthy["sent"][1:])
                    assert hm["critical"] is False, "Healthy tab reported an overdue incident"
                    assert 0 <= healthy["now"] - hm["lastProgressAt"] <= 5 * 60 * 1000, "Healthy tab stopped progressing"
                    assert bm["sequence"] == 0 and blocked["sent"] == [] and blocked["completedAt"] == [], "Blocked tab made an unexpected submission"
                    assert bm["critical"] is True, "Thirty-minute incident not recorded"
                    assert bm["lastClock"] - bm["startedAt"] >= 30 * 60 * 1000
                    assert "30+ min without response" in blocked["count"], "Overdue indication missing"
                    print(f"{args.minutes}-minute endurance passed: bounded background completion gaps and independent overdue detection.", flush=True)
                finally:
                    for handle in handles:
                        driver.switch_to.window(handle)
                        try:
                            if control("stop").is_enabled():
                                enabled("stop").click()
                                wait.until(lambda _: not control("stop").is_enabled())
                        except Exception as error:
                            print("Cleanup diagnostic:", type(error).__name__, flush=True)
    finally:
        server.shutdown()
        server.server_close()


if __name__ == "__main__":
    main()

"""Full Firefox restart with a disposable profile and loopback fixture.

Temporary addon storage is retained using Mozilla's documented development
preferences, only within this test profile. No production preferences change.
"""
import tempfile
import threading
import time
from http.server import ThreadingHTTPServer
from pathlib import Path

from selenium.webdriver.common.by import By
from selenium.webdriver.firefox.options import Options
from selenium.webdriver.support.ui import WebDriverWait
from selenium.common.exceptions import NoSuchWindowException

from firefox_smoke import Handler, build_fixture_extension, start_firefox


def main():
    server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    origin = f"http://127.0.0.1:{server.server_port}"
    try:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            archive = build_fixture_extension(root)
            profile = root / "profile"
            profile.mkdir()
            def launch(label):
                logs = root / label
                logs.mkdir()
                options = Options()
                options.add_argument("-headless")
                options.add_argument("-profile")
                options.add_argument(str(profile))
                options.set_preference("extensions.webextensions.keepStorageOnUninstall", True)
                options.set_preference("extensions.webextensions.keepUuidOnUninstall", True)
                options.set_preference("browser.startup.page", 3)
                options.set_preference("browser.sessionstore.resume_from_crash", True)
                options.set_preference("browser.sessionstore.interval", 1000)
                options.set_preference("browser.sessionstore.resume_session_once", True)
                driver, _ = start_firefox(options, logs)
                return driver

            def controls(driver):
                wait = WebDriverWait(driver, 60)
                def control(name):
                    return driver.find_element(By.ID, "autocontinue-firefox-panel").shadow_root.find_element(By.ID, name)
                def enabled(name):
                    def locate(_):
                        element = control(name)
                        return element if element.is_enabled() else False
                    return wait.until(locate)
                def verified(number):
                    def ready(_):
                        words = control("count").text.split()
                        return len(words) >= 2 and words[0].isdigit() and int(words[0]) >= number and words[1] == "verified"
                    wait.until(ready)
                return wait, control, enabled, verified

            with launch("before-restart") as driver:
                assert Path(driver.capabilities["moz:profile"]).resolve() == profile.resolve()
                driver.install_addon(str(archive), temporary=True)
                driver.get(origin + "/")
                wait, control, enabled, verified = controls(driver)
                for name, value in (("starter", "Offline restart starter"), ("repeat", "Offline restart repeat")):
                    field = enabled(name)
                    field.clear()
                    field.send_keys(value)
                enabled("save-settings").click()
                enabled("enable").click()
                verified(2)
                # Deliberately leave the synthetic run active at browser shutdown.
                # Its session lease must not survive, but its saved prompts must.
                assert control("stop").is_enabled()
                old_doc = driver.execute_script("return window.fixtureDocumentId")
                old_pid = driver.capabilities.get("moz:processID")
                old_url = driver.current_url
                time.sleep(2)
                print("Closing Firefox with an active synthetic run.", flush=True)

            with launch("after-restart") as driver:
                assert Path(driver.capabilities["moz:profile"]).resolve() == profile.resolve()
                if old_pid is not None and driver.capabilities.get("moz:processID") is not None:
                    assert driver.capabilities["moz:processID"] != old_pid
                def restored(_):
                    for handle in driver.window_handles:
                        try:
                            driver.switch_to.window(handle)
                            if driver.current_url == old_url:
                                return handle
                        except NoSuchWindowException:
                            continue
                    return False
                WebDriverWait(driver, 60).until(restored)
                # Reinstall the same temporary extension, as Firefox removes it
                # on shutdown. Do not replace the restored tab with a fresh tab.
                driver.install_addon(str(archive), temporary=True)
                wait, control, enabled, verified = controls(driver)
                assert enabled("starter").get_attribute("value") == "Offline restart starter"
                assert enabled("repeat").get_attribute("value") == "Offline restart repeat"
                enabled("enable")
                assert not control("stop").is_enabled()
                assert driver.execute_script("return window.fixtureDocumentId") != old_doc
                time.sleep(12)
                assert driver.execute_script("return window.sent.length") == 0, "Restart silently armed the restored tab"
                print("Restored prompts and confirmed no automatic reactivation.", flush=True)
                # Explicitly re-enable only the loopback fixture.
                # The restored /c/ route has no persisted fixture turns, so use
                # a fresh blank document in the same tab before the new run.
                driver.get(origin + "/")
                enabled("enable").click()
                verified(2)
                assert driver.execute_script("return window.sent.slice(0,2)") == [
                    "Offline restart starter", "Offline restart repeat"]
                enabled("stop").click()
                wait.until(lambda _: not control("stop").is_enabled())
                print("Full Firefox restart gate passed.", flush=True)
    finally:
        server.shutdown()
        server.server_close()


if __name__ == "__main__":
    main()

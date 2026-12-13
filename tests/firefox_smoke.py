"""Offline browser smoke: exact engine and panel, deliberately failing storage."""
import argparse
import functools
import threading
import time
from pathlib import Path
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from selenium import webdriver
from selenium.webdriver.common.by import By
from selenium.webdriver.firefox.options import Options
from selenium.webdriver.support.ui import WebDriverWait

ROOT = Path(__file__).resolve().parents[1]

class Handler(SimpleHTTPRequestHandler):
    def do_GET(self):
        if self.path.split("?")[0] == "/":
            self.path = "/tests/fixture.html"
        super().do_GET()

def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--editor", choices=["contenteditable", "textarea"], default="contenteditable")
    args = parser.parse_args()
    server = ThreadingHTTPServer(("127.0.0.1", 0), functools.partial(Handler, directory=str(ROOT)))
    threading.Thread(target=server.serve_forever, daemon=True).start()
    options = Options()
    options.add_argument("-headless")
    try:
        with webdriver.Firefox(options=options) as driver:
            driver.get(f"http://127.0.0.1:{server.server_port}/?editor={args.editor}")
            wait = WebDriverWait(driver, 35)
            def control(name):
                return driver.find_element(By.ID, "autocontinue-firefox-panel").shadow_root.find_element(By.ID, name)
            starter = wait.until(lambda _: control("starter"))
            assert starter.is_enabled() and control("repeat").is_enabled() and control("name").is_enabled()
            starter.send_keys("Offline starter")
            repeat = control("repeat")
            repeat.clear()
            repeat.send_keys("Offline repeat")
            control("enable").click()
            wait.until(lambda _: driver.execute_script("return window.sent.length") >= 2)
            assert driver.execute_script("return window.sent.slice(0,2)") == ["Offline starter", "Offline repeat"]
            assert driver.execute_script("return window.composedInputs") >= 2
            assert control("starter").is_enabled()
            control("stop").click()
            count = driver.execute_script("return window.sent.length")
            time.sleep(5)
            assert driver.execute_script("return window.sent.length") == count
            driver.execute_script("""const e=document.createElement('div');e.setAttribute('role','alert');e.textContent='Usage limit reached';document.body.append(e)""")
            control("enable").click()
            wait.until(lambda _: "usage limit" in control("status").text.lower())
            time.sleep(3)
            assert driver.execute_script("return window.sent.length") == count
            print("Offline Firefox smoke passed:", args.editor)
    finally:
        server.shutdown()
        server.server_close()

if __name__ == "__main__":
    main()

"""Install the exact unsigned candidate in disposable Firefox.

Unlike the synthetic integration tests, this test does not rewrite the
manifest, host permissions, ID, or scripts. No live account is contacted.
"""
import argparse
import hashlib
import json
import tempfile
import threading
from http.server import ThreadingHTTPServer
from pathlib import Path
from zipfile import ZipFile

from selenium.webdriver.firefox.options import Options
from selenium.webdriver.support.ui import WebDriverWait

from firefox_smoke import Handler, ROOT, start_firefox


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("archive", type=Path)
    args = parser.parse_args()
    archive = args.archive.resolve()
    digest = hashlib.sha256(archive.read_bytes()).hexdigest()
    assert archive.with_suffix(archive.suffix + ".sha256").read_text().split()[0] == digest
    with ZipFile(archive) as package:
        manifest = json.loads(package.read("manifest.json"))
        assert package.read("manifest.json") == (ROOT / "manifest.json").read_bytes()
        expected_id = manifest["browser_specific_settings"]["gecko"]["id"]
    server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    try:
        with tempfile.TemporaryDirectory() as tmp:
            options = Options()
            options.add_argument("-headless")
            driver, _ = start_firefox(options, Path(tmp))
            with driver:
                installed = driver.install_addon(str(archive), temporary=True)
                assert installed == expected_id, "Unexpected installed extension identity"
                driver.get(f"http://127.0.0.1:{server.server_port}/")
                WebDriverWait(driver, 20).until(
                    lambda d: d.execute_script("return document.readyState") == "complete"
                )
                # The real candidate must not inject into the offline fixture.
                # A deterministic browser-side observation window checks this
                # even after the document_idle content-script entry point.
                result = driver.execute_async_script("""
                    const done = arguments[arguments.length - 1];
                    setTimeout(() => done({
                        panel: !!document.getElementById("autocontinue-firefox-panel"),
                        sent: window.sent?.length
                    }), 5000);
                """)
                assert result == {"panel": False, "sent": 0}, result
                driver.uninstall_addon(installed)
                assert hashlib.sha256(archive.read_bytes()).hexdigest() == digest
                print("Exact candidate installed and removed; unrelated origin untouched.")
                print(f"Tested SHA-256: {digest}")
    finally:
        server.shutdown()
        server.server_close()


if __name__ == "__main__":
    main()

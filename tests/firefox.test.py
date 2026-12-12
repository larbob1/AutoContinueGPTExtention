"""Run the actual packaged Firefox add-on against an isolated HTTPS fixture.

All browser traffic is sent to a loopback proxy. Only chatgpt.com:443 is
served, from the shared offline test fixture; no real account is used.
"""
import http.server
import json
import pathlib
import re
import ssl
import subprocess
import tempfile
import threading
import time

from selenium import webdriver
from selenium.webdriver.firefox.options import Options
from selenium.webdriver.support.ui import WebDriverWait

ROOT = pathlib.Path(__file__).resolve().parents[1]
fixture_source = (ROOT / "tests/browser.test.cjs").read_text()
fixture = json.loads(re.search(r"^const fixture=(.+);$", fixture_source, re.M)[1]).encode()
version = json.loads((ROOT / "manifest.json").read_text())["version"]
archive = ROOT / "dist" / f"AutoContinue-{version}-firefox.zip"

class Fixture(http.server.BaseHTTPRequestHandler):
    def do_GET(self):
        body = fixture if self.path != "/favicon.ico" else b""
        self.send_response(200 if body else 204)
        self.send_header("Content-Type", "text/html; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("Connection", "close")
        self.end_headers()
        self.wfile.write(body)
    def log_message(self, *_):
        pass

class Proxy(http.server.BaseHTTPRequestHandler):
    def do_CONNECT(self):
        if self.path.lower() != "chatgpt.com:443":
            self.send_error(403)
            return
        self.send_response(200, "Connection Established")
        self.end_headers()
        self.wfile.flush()
        self.close_connection = True
        try:
            with self.server.tls.wrap_socket(self.connection, server_side=True) as conn:
                Fixture(conn, self.client_address, self.server)
        except (OSError, ssl.SSLError):
            pass
    def do_GET(self):
        self.send_error(403)
    def log_message(self, *_):
        pass

def run():
    with tempfile.TemporaryDirectory() as td:
        cert, key = pathlib.Path(td) / "cert.pem", pathlib.Path(td) / "key.pem"
        subprocess.run(["openssl", "req", "-x509", "-newkey", "rsa:2048",
                        "-nodes", "-days", "1", "-keyout", str(key), "-out", str(cert),
                        "-subj", "/CN=chatgpt.com", "-addext", "subjectAltName=DNS:chatgpt.com"],
                       check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        with http.server.ThreadingHTTPServer(("127.0.0.1", 0), Proxy) as proxy:
            proxy.tls = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
            proxy.tls.load_cert_chain(cert, key)
            proxy.tls.set_alpn_protocols(["http/1.1"])
            threading.Thread(target=proxy.serve_forever, daemon=True).start()
            options = Options()
            options.add_argument("-headless")
            options.accept_insecure_certs = True
            for k, v in {
                "network.proxy.type": 1,
                "network.proxy.http": "127.0.0.1",
                "network.proxy.http_port": proxy.server_port,
                "network.proxy.ssl": "127.0.0.1",
                "network.proxy.ssl_port": proxy.server_port,
                "network.proxy.no_proxies_on": "",
                "network.http.http3.enable": False,
                "network.trr.mode": 5,
                "network.dns.disablePrefetch": True,
                "network.prefetch-next": False,
                "browser.startup.homepage": "about:blank",
            }.items():
                options.set_preference(k, v)
            driver = None
            try:
                driver = webdriver.Firefox(options=options)
                print("Firefox", driver.capabilities.get("browserVersion"), flush=True)
                driver.install_addon(str(archive), temporary=True)
                driver.get("https://chatgpt.com/c/fixture")
                assert driver.title == "Offline chat fixture", driver.title
                def js(code, *args):
                    return driver.execute_script(code, *args)
                def wait(code, timeout=35):
                    return WebDriverWait(driver, timeout, poll_frequency=.2).until(lambda _: js(code))
                def ui(code, *args):
                    return js("const s=document.querySelector('#auto-continue-v8')?.shadowRoot;" + code, *args)
                def click(selector):
                    ui("s.querySelector(arguments[0]).click()", selector)
                def log():
                    return js("return JSON.parse(sessionStorage.getItem('received')||'[]')")
                wait("return document.querySelector('#auto-continue-v8')?.shadowRoot?.querySelector('#saved')?.textContent.includes('No prompt saved')")
                assert ui("return s.querySelector('button').textContent") == "Enable"
                print("PASS Firefox automatic panel, no toolbar interaction", flush=True)
                ui("const e=s.querySelector('textarea');e.value='Offline fixture starter';e.dispatchEvent(new Event('input',{bubbles:true}));")
                click("#save")
                wait("return document.querySelector('#auto-continue-v8')?.shadowRoot?.querySelector('#saved')?.textContent.includes('Assigned')")
                ui("const fields=s.querySelectorAll('#timing-fields input');const values=[60,60,1,1,1,1,5,5,1,5,5,1];fields.forEach((f,i)=>{f.value=values[i];f.dispatchEvent(new Event('input',{bubbles:true}));})")
                click("#timing-save")
                wait("return document.querySelector('#auto-continue-v8')?.shadowRoot?.querySelector('#timing-status')?.textContent==='Saved for this tab.'")
                click("button")
                wait("return JSON.parse(sessionStorage.getItem('received')||'[]').length>=2")
                assert log()[:2] == ["great lets continue"] * 2
                print("PASS Firefox rich-text insertion and two continuations", flush=True)
                js("document.querySelector('#auto-continue-v8').remove()")
                wait("return document.querySelector('#auto-continue-v8')?.shadowRoot?.querySelector('button')?.textContent==='Stop'")
                js("sessionStorage.setItem('failures','2')")
                wait("return JSON.parse(sessionStorage.getItem('received')||'[]').includes('Offline fixture starter')", 45)
                attempts = js("return JSON.parse(sessionStorage.getItem('attempts'))")
                index = attempts.index("Offline fixture starter")
                assert index >= 4 and attempts[index-2:index] == ["great lets continue"] * 2
                assert len(attempts) - len(log()) == 2
                assert js("return JSON.parse(sessionStorage.getItem('homes')).length") >= 1
                wait("const r=JSON.parse(sessionStorage.getItem('received')||'[]');return r.includes('Offline fixture starter')&&r.at(-1)==='great lets continue'")
                print("PASS Firefox panel remount, two failed sends, rollover, starter and follow-up", flush=True)
                js("const e=document.querySelector('#failure');e.textContent='Too many requests';e.hidden=false;")
                wait("return document.querySelector('#auto-continue-v8')?.shadowRoot?.querySelector('p')?.textContent.includes('service usage limit')")
                frozen = js("return sessionStorage.getItem('attempts')")
                time.sleep(3.5)
                assert js("return sessionStorage.getItem('attempts')") == frozen
                assert ui("return s.querySelector('button').textContent") == "Stop"
                click("button")
                wait("return /^Off(?: · \\d+ sent)?$/.test(document.querySelector('#auto-continue-v8')?.shadowRoot?.querySelector('p')?.textContent||'')")
                time.sleep(2)
                driver.refresh()
                wait("return document.querySelector('#auto-continue-v8')?.shadowRoot?.querySelector('#saved')?.textContent.includes('Assigned')")
                assert ui("return s.querySelector('button').textContent") == "Enable"
                time.sleep(3.5)
                assert js("return sessionStorage.getItem('attempts')") == frozen
                print("PASS Firefox service hold and Stop across reload", flush=True)
            except Exception:
                if driver:
                    try:
                        print("Failure diagnostics:", driver.current_url, driver.execute_script(
                            "return {status:document.querySelector('#auto-continue-v8')?.shadowRoot?.querySelector('p')?.textContent,attempts:sessionStorage.getItem('attempts'),received:sessionStorage.getItem('received')}"), flush=True)
                    except Exception:
                        pass
                raise
            finally:
                if driver:
                    driver.quit()
                proxy.shutdown()

if __name__ == "__main__":
    run()

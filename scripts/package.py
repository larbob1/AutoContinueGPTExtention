#!/usr/bin/env python3
"""Create installable Firefox and Chromium extension ZIPs from the same source."""
import json
from pathlib import Path
from zipfile import ZipFile, ZIP_DEFLATED

root = Path(__file__).resolve().parents[1]
manifest = json.loads((root / "manifest.json").read_text())
version = manifest["version"]
out = root / "dist"
out.mkdir(exist_ok=True)
files = ["timings.js", "engine.js", "background.js", "content.js", "popup.html", "popup.js", "README.txt"]
for browser in ("firefox", "chromium"):
    m = json.loads(json.dumps(manifest))
    extra = {}
    if browser == "chromium":
        m.pop("browser_specific_settings", None)
        m["minimum_chrome_version"] = "102"
        m["background"] = {"service_worker": "worker.js"}
        extra["worker.js"] = b'importScripts("timings.js", "background.js");\n'
    destination = out / f"AutoContinue-{version}-{browser}.zip"
    with ZipFile(destination, "w", ZIP_DEFLATED) as z:
        z.writestr("manifest.json", json.dumps(m, indent=2) + "\n")
        for name in files:
            z.write(root / name, name)
        for name, data in extra.items():
            z.writestr(name, data)
    with ZipFile(destination) as z:
        assert z.testzip() is None
        assert set(z.namelist()) == {"manifest.json", *files, *extra}
        for name in m["content_scripts"][0]["js"]:
            assert name in z.namelist()
        if browser == "firefox":
            assert all(name in z.namelist() for name in m["background"]["scripts"])
        else:
            assert m["background"]["service_worker"] in z.namelist()
    print(destination.name)

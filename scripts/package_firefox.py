"""Build a deterministic, unsigned Firefox development candidate.

No fixture substitutions, credentials, private data or source transformations.
Run only from a trusted checkout. Signing and publication are separate steps.
"""
import argparse
import hashlib
import json
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo

ROOT = Path(__file__).resolve().parents[1]
HOSTS = ["https://chatgpt.com/*", "https://chat.openai.com/*"]
BACKGROUND = ["store.js","firefox-bridge.js","state-transport.js","progress-watchdog.js","progress-supervisor.js","action-scheduler.js","background.js"]
CONTENT = ["core.js","runtime.js","page-observer.js","page-actions.js","state-transport.js","panel.js","content-controller.js","content.js"]
FILES = sorted({"manifest.json", *BACKGROUND, *CONTENT})


def build(root, output):
    root = Path(root).resolve()
    output = Path(output).resolve()
    manifest_path = root / "manifest.json"
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    # Fail closed on unexpected manifest capabilities, scripts or origins.
    expected = {"manifest_version", "name", "version", "description",
                "browser_specific_settings", "permissions", "host_permissions",
                "background", "content_scripts", "action"}
    if set(manifest) != expected or manifest["manifest_version"] != 3:
        raise ValueError("Unexpected manifest structure")
    if manifest["action"] != {"default_title": "AutoContinue: Stop current tab"}:
        raise ValueError("Unexpected toolbar action")
    if set(manifest["permissions"]) != {"storage", "sessions", "tabs", "alarms"}:
        raise ValueError("Unexpected permissions")
    if manifest["host_permissions"] != HOSTS:
        raise ValueError("Unexpected host access")
    if manifest["background"] != {"scripts": BACKGROUND}:
        raise ValueError("Unexpected background scripts")
    if manifest["content_scripts"] != [{"matches": HOSTS, "js": CONTENT,
                                        "run_at": "document_idle", "all_frames": False}]:
        raise ValueError("Unexpected content scripts or frame access")
    if manifest["browser_specific_settings"] != {
        "gecko": {"id": "auto-continue-rewrite@local.example", "strict_min_version": "128.0"}
    }:
        raise ValueError("Unexpected Firefox identity or settings; review package policy")
    data = {}
    for name in FILES:
        path = root / name
        if path.is_symlink() or not path.is_file() or path.resolve().parent != root:
            raise ValueError(f"Missing or unsafe package source: {name}")
        data[name] = path.read_bytes()
    if output in [root / name for name in FILES]:
        raise ValueError("Output would overwrite source")
    output.parent.mkdir(parents=True, exist_ok=True)
    with ZipFile(output, "w") as archive:
        for name in FILES:
            info = ZipInfo(name, (1980, 1, 1, 0, 0, 0))
            info.create_system = 3
            info.external_attr = 0o100644 << 16
            info.compress_type = ZIP_DEFLATED
            archive.writestr(info, data[name], compresslevel=9)
    with ZipFile(output) as archive:
        if archive.namelist() != FILES or archive.testzip() is not None:
            raise ValueError("Invalid package archive")
        if any(archive.read(name) != data[name] for name in FILES):
            raise ValueError("Package content mismatch")
    digest = hashlib.sha256(output.read_bytes()).hexdigest()
    output.with_suffix(output.suffix + ".sha256").write_text(
        digest + "  " + output.name + "\n", encoding="utf-8")
    print(f"Unsigned development candidate: {output.name} ({len(FILES)} files)")
    print(f"SHA-256: {digest}")
    return digest


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, default=ROOT / "dist" / "autocontinue-dev.xpi")
    args = parser.parse_args()
    build(ROOT, args.output)

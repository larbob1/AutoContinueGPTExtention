"""Offline candidate package checks."""
import json
import shutil
import tempfile
import unittest
from pathlib import Path
from zipfile import ZipFile
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
from package_firefox import build, FILES, ROOT


class PackagingTests(unittest.TestCase):
    def test_reproducible_exact_sources(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            a, b = root / "a.xpi", root / "b.xpi"
            self.assertEqual(build(ROOT, a), build(ROOT, b))
            self.assertEqual(a.read_bytes(), b.read_bytes())
            with ZipFile(a) as archive:
                self.assertEqual(archive.namelist(), FILES)
                for name in FILES:
                    self.assertEqual(archive.read(name), (ROOT / name).read_bytes())
            self.assertTrue(a.with_suffix(".xpi.sha256").is_file())

    def test_reject_unexpected_capabilities(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            for name in FILES:
                shutil.copyfile(ROOT / name, root / name)
            path = root / "manifest.json"
            original = json.loads(path.read_text())
            for change in (
                {"host_permissions": ["<all_urls>"]},
                {"permissions": ["storage", "sessions", "tabs", "alarms", "cookies"]},
                {"background": {"scripts": ["../outside.js"]}},
                {"content_scripts": []},
                {"externally_connectable": {"matches": ["https://example.org/*"]}},
            ):
                path.write_text(json.dumps({**original, **change}))
                with self.assertRaises(ValueError):
                    build(root, root / "candidate.xpi")
            path.write_text(json.dumps(original))
            (root / "core.js").unlink()
            with self.assertRaises(ValueError):
                build(root, root / "candidate.xpi")
            self.assertFalse((root / "candidate.xpi").exists())


if __name__ == "__main__":
    unittest.main()

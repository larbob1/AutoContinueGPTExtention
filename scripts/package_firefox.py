"""Package the six Firefox extension files, with stable ZIP metadata."""
import argparse
import hashlib
import json
from pathlib import Path
from zipfile import ZipFile, ZipInfo, ZIP_STORED

ROOT = Path(__file__).resolve().parents[1]


def build(output):
    manifest = json.loads((ROOT / 'manifest.json').read_text(encoding='utf-8'))
    names = sorted({'manifest.json', 'README.txt', manifest['action']['default_popup'],
                    'popup.js', *manifest.get('background', {}).get('scripts', []),
                    *(name for script in manifest['content_scripts'] for name in script['js'])})
    output = Path(output).resolve()
    if any(Path(name).name != name or (ROOT / name).is_symlink()
           or not (ROOT / name).is_file() or output == ROOT / name for name in names):
        raise ValueError('Unsafe package path')
    output.parent.mkdir(parents=True, exist_ok=True)
    with ZipFile(output, 'w') as archive:
        for name in names:
            info = ZipInfo(name, (1980, 1, 1, 0, 0, 0))
            info.create_system = 3
            info.external_attr = 0o100644 << 16
            info.compress_type = ZIP_STORED
            archive.writestr(info, (ROOT / name).read_bytes())
    with ZipFile(output) as archive:
        assert archive.namelist() == names and archive.testzip() is None
        assert all(archive.read(name) == (ROOT / name).read_bytes() for name in names)
    digest = hashlib.sha256(output.read_bytes()).hexdigest()
    output.with_suffix(output.suffix + '.sha256').write_text(digest + '  ' + output.name + '\n', encoding='ascii')
    print(f'{output}: {len(names)} exact source files; SHA-256 {digest}')


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--output', type=Path, default=ROOT / 'dist' / 'autocontinue-dev.xpi')
    build(parser.parse_args().output)

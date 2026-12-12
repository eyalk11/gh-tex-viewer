"""Package gh-tex-viewer into a Chrome Web Store-ready zip archive."""

import json
import os
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent
INCLUDE = [
    "manifest.json",
    "background.js",
    "content.js",
    "render.js",
    "options.html",
    "options.js",
    "overlay.css",
    "icons",
    "vendor",
]


def main() -> None:
    manifest = json.loads((ROOT / "manifest.json").read_text(encoding="utf-8"))
    version = manifest["version"]
    dist_dir = ROOT / "dist"
    dist_dir.mkdir(exist_ok=True)
    out_zip = dist_dir / f"gh-tex-viewer-v{version}.zip"

    with zipfile.ZipFile(out_zip, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        for entry in INCLUDE:
            path = ROOT / entry
            if not path.exists():
                raise FileNotFoundError(f"Missing required extension path: {path}")
            if path.is_file():
                zf.write(path, entry)
            else:
                for file_path in sorted(path.rglob("*")):
                    if file_path.is_file():
                        arcname = file_path.relative_to(ROOT).as_posix()
                        zf.write(file_path, arcname)

    print(f"Created {out_zip} ({out_zip.stat().st_size} bytes)")


if __name__ == "__main__":
    main()

import json
import shutil
import zipfile
from pathlib import Path
from typing import Any

from chessvision._utils import get_model_path

ROOT = Path(__file__).resolve().parent
MANIFESTS_DIR = ROOT / "manifests"
DIST = ROOT.parent / "dist"
TARGETS = ("chrome", "firefox")
EXCLUDED_PARTS = {"build.py", "manifests"}


def merge_manifests(base: dict[str, Any], override: dict[str, Any]) -> dict[str, Any]:
    merged = dict(base)
    for key, value in override.items():
        if isinstance(merged.get(key), list) and isinstance(value, list):
            merged[key] = [*merged[key], *value]
        else:
            merged[key] = value
    return merged


def should_exclude(path: Path) -> bool:
    relative_parts = path.relative_to(ROOT).parts
    return path.suffix == ".onnx" or any(
        part.startswith((".", "_")) or part in EXCLUDED_PARTS for part in relative_parts
    )


def build() -> None:
    DIST.mkdir(exist_ok=True)
    model_path = get_model_path()

    base_manifest = json.loads(
        (MANIFESTS_DIR / "base.json").read_text(encoding="utf-8")
    )
    version = base_manifest["version"]

    static_files = sorted(
        path for path in ROOT.rglob("*") if path.is_file() and not should_exclude(path)
    )

    for target in TARGETS:
        override_manifest = json.loads(
            (MANIFESTS_DIR / f"{target}.json").read_text(encoding="utf-8")
        )
        manifest = merge_manifests(base_manifest, override_manifest)

        target_dir = DIST / target
        if target_dir.exists():
            shutil.rmtree(target_dir)
        target_dir.mkdir(parents=True)

        (target_dir / "manifest.json").write_text(
            json.dumps(manifest, indent=2) + "\n", encoding="utf-8"
        )
        shutil.copy2(model_path, target_dir / model_path.name)
        for path in static_files:
            destination = target_dir / path.relative_to(ROOT)
            destination.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(path, destination)

        zip_path = DIST / f"chessvision-{target}-v{version}.zip"
        with zipfile.ZipFile(zip_path, "w", zipfile.ZIP_DEFLATED) as zip_file:
            for file_path in sorted(p for p in target_dir.rglob("*") if p.is_file()):
                zip_file.write(file_path, file_path.relative_to(target_dir).as_posix())

        size_mb = zip_path.stat().st_size / (1024 * 1024)
        print(
            f"Built {target_dir.relative_to(ROOT.parent)} and {zip_path.name} ({size_mb:.2f} MB)"
        )


if __name__ == "__main__":
    build()

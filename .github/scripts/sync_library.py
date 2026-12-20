#!/usr/bin/env python3
"""Sync main-branch script folders and scripting-repo.json from dist artifacts.

Mirrors the validation rules of ScriptingApp/scripts discover.py so that a
script accepted here will also be accepted by the official discovery scanner.

Usage:
    # validate only (no files touched)
    python3 .github/scripts/sync_library.py --map .github/publish-map.json --dist /path/to/dist

    # validate, then replace managed folders and regenerate scripting-repo.json
    python3 .github/scripts/sync_library.py --map .github/publish-map.json --dist /path/to/dist --apply
"""
from __future__ import annotations

import argparse
import json
import os
import re
import shutil
import sys
import tempfile
import unicodedata
import zipfile
from hashlib import sha256
from pathlib import Path, PurePosixPath

SLUG_RE = re.compile(r"^[a-z0-9]+(?:-[a-z0-9]+)*$")
SEMVER_RE = re.compile(r"^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$")
TAG_RE = re.compile(r"[a-z0-9-]{1,24}")
MAX_SCRIPT_BYTES = 20 * 1024 * 1024
LFS_MARKER = b"version https://git-lfs.github.com/spec/v1\n"
ALLOWED_SUFFIXES = (".zip", ".scripting")
PROTECTED_NAMES = {".git", ".github", "readme.md", "license", "scripting-repo.json"}


class MapError(Exception):
    pass


def unique_pairs(pairs):
    result = dict(pairs)
    if len(result) != len(pairs):
        raise ValueError("Duplicate JSON key")
    return result


def loads_strict(text: str):
    return json.loads(text, object_pairs_hook=unique_pairs)


def text_field(value) -> str:
    if not isinstance(value, str):
        return ""
    return " ".join(value.split())


def load_map(path: Path) -> dict:
    try:
        data = loads_strict(path.read_text(encoding="utf-8-sig"))
    except Exception as exc:
        raise MapError(f"無法解析 {path}: {exc}") from exc

    if not isinstance(data, dict):
        raise MapError("publish-map.json 必須是物件")
    if data.get("schemaVersion") != 1:
        raise MapError("publish-map.json: schemaVersion 必須是 1")
    scripts = data.get("scripts")
    if not isinstance(scripts, dict) or not scripts:
        raise MapError("publish-map.json: scripts 必須是非空物件")

    excluded = data.get("excluded")
    if excluded is not None and not isinstance(excluded, dict):
        raise MapError("publish-map.json: excluded 必須是物件")

    seen_slugs: set[str] = set()
    seen_paths: set[str] = set()
    out: dict[str, dict] = {}
    for archive, entry in scripts.items():
        if (not isinstance(archive, str) or not archive or archive in (".", "..")
                or Path(archive).name != archive or "/" in archive or "\\" in archive):
            raise MapError(f"無效的 archive 名稱: {archive!r}")
        if not archive.endswith(ALLOWED_SUFFIXES):
            raise MapError(f"archive 必須是 .zip 或 .scripting: {archive!r}")
        if not isinstance(entry, dict):
            raise MapError(f"{archive}: 項目必須是物件")

        slug = entry.get("slug")
        if not isinstance(slug, str) or not SLUG_RE.fullmatch(slug) or not (2 <= len(slug) <= 48):
            raise MapError(f"{archive}: 無效 slug: {slug!r}")

        rel = entry.get("path")
        if (not isinstance(rel, str) or not SLUG_RE.fullmatch(rel) or len(rel) > 64
                or rel.casefold() in PROTECTED_NAMES):
            raise MapError(f"{archive}: 無效 path: {rel!r}（只允許單層小寫 kebab-case，且不可使用保留名稱）")

        tags_raw = entry.get("tags")
        tags: list[str] = []
        if tags_raw is not None:
            if not isinstance(tags_raw, list):
                raise MapError(f"{archive}: tags 必須是陣列")
            for tag in tags_raw:
                if not isinstance(tag, str) or not TAG_RE.fullmatch(tag):
                    raise MapError(f"{archive}: 無效 tag: {tag!r}")
                if tag not in tags:
                    tags.append(tag)
            if len(tags) > 8:
                raise MapError(f"{archive}: tags 最多 8 個")

        if slug in seen_slugs:
            raise MapError(f"{archive}: slug 重複: {slug!r}")
        if rel.casefold() in seen_paths:
            raise MapError(f"{archive}: path 重複: {rel!r}")
        seen_slugs.add(slug)
        seen_paths.add(rel.casefold())
        out[archive] = {"slug": slug, "path": rel, "tags": tags}
    return out


def read_archive(path: Path) -> dict[str, bytes]:
    files: dict[str, bytes] = {}
    total = 0
    with zipfile.ZipFile(path) as zf:
        for info in zf.infolist():
            name = info.filename
            if info.is_dir() or name.endswith("/"):
                continue
            if info.flag_bits & 0x1:
                raise ValueError(f"加密的 zip entry: {name}")
            mode = (info.external_attr >> 16) & 0o170000
            if mode == 0o120000:
                raise ValueError(f"不允許 symlink: {name}")
            if "\\" in name or name.startswith("/"):
                raise ValueError(f"不安全的路徑: {name!r}")
            parts = name.split("/")
            if any(part in ("", ".", "..") for part in parts):
                raise ValueError(f"不安全的路徑: {name!r}")
            if parts[0] == "__MACOSX":
                continue
            if parts[-1] in (".DS_Store", "Thumbs.db"):
                continue
            if ".git" in parts:
                raise ValueError(f"封存檔不可包含 .git: {name}")
            rel = unicodedata.normalize("NFC", "/".join(parts))
            data = zf.read(info)
            total += len(data)
            if total > MAX_SCRIPT_BYTES * 4:
                raise ValueError("封存檔解開後過大")
            files[rel] = data
    if not files:
        raise ValueError("封存檔是空的")
    return files


def strip_single_wrapper(files: dict[str, bytes]) -> tuple[dict[str, bytes], str | None]:
    """Drop a single shared top-level folder (legacy zips built with `zip -r x.zip Dir`)."""
    if "script.json" in files:
        return files, None
    tops = {name.split("/", 1)[0] for name in files}
    if len(tops) == 1 and all("/" in name for name in files):
        top = next(iter(tops))
        stripped = {name.split("/", 1)[1]: data for name, data in files.items()}
        if "script.json" in stripped:
            return stripped, top
    return files, None


def tree_hash(files: dict[str, bytes]) -> str:
    lines: list[str] = []
    for name, data in files.items():
        if name in (".DS_Store", ".gitkeep") or name.endswith("/.DS_Store") or name.endswith("/.gitkeep"):
            continue
        if (name.startswith(".git/") or "/.git/" in name or name.startswith("node_modules/")
                or "/node_modules/" in name):
            continue
        rel = unicodedata.normalize("NFC", name)
        lines.append(f"{sha256(data).hexdigest()}  {rel}\n")
    lines.sort(key=lambda s: s.split("  ", 1)[1].encode("utf-8"))
    return sha256("".join(lines).encode("utf-8")).hexdigest()


def validate_script(archive: str, entry: dict, files: dict[str, bytes]) -> dict:
    errors: list[str] = []
    warnings: list[str] = []

    raw = files.get("script.json")
    if raw is None:
        raise ValueError("script.json 必須位於腳本根目錄（正規化後仍找不到）")
    try:
        metadata = loads_strict(raw.decode("utf-8-sig"))
    except Exception as exc:
        raise ValueError(f"script.json 無效: {exc}") from exc
    if not isinstance(metadata, dict):
        raise ValueError("script.json 必須是物件")

    localized_names = metadata.get("localizedNames")
    display_name = ""
    if isinstance(localized_names, dict):
        display_name = text_field(localized_names.get("en"))
    if not display_name:
        display_name = text_field(metadata.get("name"))
    if not display_name:
        errors.append("script.json: 缺少 name（且 localizedNames.en 為空）")
    if not isinstance(metadata.get("icon"), str) or not metadata["icon"].strip():
        errors.append("script.json: 缺少 icon")
    if not isinstance(metadata.get("color"), str) or not metadata["color"].strip():
        errors.append("script.json: 缺少 color")

    entry_file = metadata.get("entry") or "index.tsx"
    if not isinstance(entry_file, str) or entry_file not in files:
        errors.append(f"entry 檔案不存在: {entry_file!r}")

    for name, data in files.items():
        if data.startswith(LFS_MARKER):
            errors.append(f"未解析的 Git LFS 指標: {name}")

    total_bytes = sum(len(data) for data in files.values())
    if total_bytes > MAX_SCRIPT_BYTES:
        errors.append(
            f"腳本大小 {total_bytes:,} B 超過上限 {MAX_SCRIPT_BYTES:,} B (20 MiB)"
        )

    version = metadata.get("version")
    if not isinstance(version, str) or not SEMVER_RE.fullmatch(version):
        warnings.append(f"version 缺失或非 SemVer，索引會記為 0.0.0: {version!r}")

    summary_en = ""
    localized_descriptions = metadata.get("localizedDescriptions")
    if isinstance(localized_descriptions, dict):
        summary_en = text_field(localized_descriptions.get("en"))
    if not summary_en:
        summary_en = text_field(metadata.get("description"))
    if not summary_en and not any(k.lower() == "readme.md" for k in files):
        warnings.append("缺少 description / localizedDescriptions.en / README.md，索引摘要會退回名稱")

    if errors:
        raise ValueError("; ".join(errors))

    return {
        "archive": archive,
        "slug": entry["slug"],
        "path": entry["path"],
        "tags": entry["tags"],
        "name": display_name,
        "version": version if isinstance(version, str) and SEMVER_RE.fullmatch(version) else "0.0.0",
        "entry": entry_file,
        "bytes": total_bytes,
        "files": len(files),
        "sha256": tree_hash(files),
        "warnings": warnings,
    }


def safe_managed_root(root: Path, rel: str) -> Path:
    if not SLUG_RE.fullmatch(rel) or rel.casefold() in PROTECTED_NAMES:
        raise ValueError(f"拒絕操作非託管路徑: {rel!r}")
    dest = (root / rel).resolve()
    if dest.parent != root.resolve():
        raise ValueError(f"拒絕操作託管範圍外的路徑: {rel!r}")
    return dest


def write_manifest(root: Path, entries: list[dict]) -> None:
    scripts = []
    for meta in entries:
        item = {"slug": meta["slug"], "path": meta["path"]}
        if meta["tags"]:
            item["tags"] = meta["tags"]
        scripts.append(item)
    doc = {"schemaVersion": 1, "scripts": scripts}
    (root / "scripting-repo.json").write_text(
        json.dumps(doc, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--map", required=True, help="path to .github/publish-map.json")
    parser.add_argument("--dist", required=True, help="directory containing dist artifacts")
    parser.add_argument("--root", default=".", help="repository root (main branch checkout)")
    parser.add_argument("--apply", action="store_true", help="write folders and scripting-repo.json")
    args = parser.parse_args()

    root = Path(args.root).resolve()
    map_path = Path(args.map)
    dist_dir = Path(args.dist).resolve()

    try:
        scripts = load_map(map_path)
    except MapError as exc:
        print(f"ERROR: {exc}", file=sys.stderr)
        return 1

    errors: list[str] = []
    results: list[dict] = []
    staged: dict[str, Path] = {}

    with tempfile.TemporaryDirectory(prefix="sync-library-") as tmp:
        tmp_path = Path(tmp)
        for archive, entry in scripts.items():
            src = dist_dir / archive
            if not src.is_file():
                errors.append(f"{archive}: dist 中找不到 {src}")
                continue
            try:
                files = read_archive(src)
                files, stripped = strip_single_wrapper(files)
                meta = validate_script(archive, entry, files)
                meta["stripped"] = stripped
            except Exception as exc:
                errors.append(f"{archive}: {exc}")
                continue

            script_dir = tmp_path / entry["slug"]
            script_dir.mkdir()
            for rel, data in files.items():
                dest = script_dir / PurePosixPath(rel)
                dest.parent.mkdir(parents=True, exist_ok=True)
                # Windows 不接受部分字元；macOS/Linux 上也順便阻擋路徑逃逸
                if not str(dest.resolve()).startswith(str(script_dir.resolve()) + os.sep):
                    errors.append(f"{archive}: 解壓路徑逃逸: {rel!r}")
                    break
                dest.write_bytes(data)
            else:
                staged[entry["path"]] = script_dir
                results.append(meta)
                continue

        if errors:
            print(f"驗證失敗（{len(errors)} 個錯誤），未修改任何檔案：", file=sys.stderr)
            for message in errors:
                print(f"  - {message}", file=sys.stderr)
            return 1

        print(f"驗證通過：{len(results)} 個腳本")
        header = f"{'slug':<16} {'path':<16} {'name':<16} {'ver':<8} {'size':>10}  {'sha256':<12} files"
        print(header)
        print("-" * len(header))
        for meta in results:
            print(
                f"{meta['slug']:<16} {meta['path']:<16} {meta['name']:<16} {meta['version']:<8} "
                f"{meta['bytes']:>10,}  {meta['sha256'][:12]} {meta['files']:>5}"
            )
            if meta["stripped"]:
                print(f"  note: {meta['archive']} 多包了一層 {meta['stripped']}/，已自動剝除（請修正 producer）")
            for warning in meta["warnings"]:
                print(f"  warn: {meta['archive']}: {warning}")

        if not args.apply:
            print("dry-run：未寫入任何檔案")
            return 0

        new_paths = {meta["path"] for meta in results}
        old_manifest = root / "scripting-repo.json"
        old_paths: set[str] = set()
        if old_manifest.is_file():
            try:
                previous = loads_strict(old_manifest.read_text(encoding="utf-8-sig"))
                for item in previous.get("scripts", []):
                    if isinstance(item, dict) and isinstance(item.get("path"), str):
                        old_paths.add(item["path"])
            except Exception as exc:
                print(f"warn: 忽略無法解析的舊 scripting-repo.json: {exc}", file=sys.stderr)

        for rel in sorted(old_paths - new_paths):
            try:
                dest = safe_managed_root(root, rel)
            except ValueError as exc:
                print(f"warn: {exc}", file=sys.stderr)
                continue
            if dest.exists():
                shutil.rmtree(dest)
                print(f"removed stale folder: {rel}")

        for meta in results:
            dest = safe_managed_root(root, meta["path"])
            if dest.exists():
                shutil.rmtree(dest)
            shutil.copytree(staged[meta["path"]], dest)
            print(f"wrote folder: {meta['path']}")

        write_manifest(root, results)
        print("wrote scripting-repo.json")
        return 0


if __name__ == "__main__":
    raise SystemExit(main())

#!/usr/bin/env python3
"""Build dist/catalog.json from games.yml and GitHub Releases on GamesHub."""

from __future__ import annotations

import argparse
import datetime as dt
import json
import os
import re
import sys
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any

try:
    import yaml
except ImportError:
    print("ERROR: PyYAML is required. Install with: pip install pyyaml", file=sys.stderr)
    sys.exit(1)

STATUS_ORDER = {"playable": 0, "beta": 1, "experiment": 2}
META_COMMENT_RE = re.compile(r"<!--\s*gameshub:\s*(\{.*?\})\s*-->", re.DOTALL)


def slugify(value: str) -> str:
    slug = re.sub(r"[^a-zA-Z0-9]+", "-", value.strip().lower()).strip("-")
    return slug or "game"


MINOR_WORDS = {"of", "and", "the", "in", "on", "to", "a", "an", "for", "by", "at"}


def humanize_repo(repo_name: str) -> str:
    base = repo_name.split("/")[-1]
    spaced = re.sub(r"[-_]+", " ", base)
    spaced = re.sub(r"([a-z0-9])([A-Z])", r"\1 \2", spaced)
    words = spaced.strip().split()
    out: list[str] = []
    for i, word in enumerate(words):
        lower = word.lower()
        if i > 0 and lower in MINOR_WORDS:
            out.append(lower)
        else:
            out.append(word[:1].upper() + word[1:])
    return " ".join(out)


def fetch_json(url: str, token: str | None) -> tuple[Any, dict[str, str]]:
    headers = {
        "Accept": "application/vnd.github+json",
        "User-Agent": "GamesHub-Catalog-Builder/1.0",
    }
    if token:
        headers["Authorization"] = f"Bearer {token}"
    req = urllib.request.Request(url, headers=headers)
    with urllib.request.urlopen(req, timeout=30) as resp:
        data = json.loads(resp.read().decode("utf-8"))
        resp_headers = {k.lower(): v for k, v in resp.headers.items()}
        return data, resp_headers


def fetch_text(url: str, token: str | None) -> str | None:
    headers = {"User-Agent": "GamesHub-Catalog-Builder/1.0"}
    if token:
        headers["Authorization"] = f"Bearer {token}"
    req = urllib.request.Request(url, headers=headers)
    try:
        with urllib.request.urlopen(req, timeout=20) as resp:
            return resp.read().decode("utf-8", errors="replace")
    except (urllib.error.URLError, TimeoutError):
        return None


def fetch_all_releases(repo: str, token: str | None) -> list[dict[str, Any]]:
    releases: list[dict[str, Any]] = []
    page = 1
    while True:
        url = f"https://api.github.com/repos/{repo}/releases?per_page=100&page={page}"
        batch, headers = fetch_json(url, token)
        if not isinstance(batch, list) or not batch:
            break
        releases.extend(batch)
        link = headers.get("link", "")
        if 'rel="next"' not in link or len(batch) < 100:
            break
        page += 1
    return releases


def parse_meta_comment(body: str) -> dict[str, Any]:
    match = META_COMMENT_RE.search(body or "")
    if not match:
        return {}
    try:
        parsed = json.loads(match.group(1))
        return parsed if isinstance(parsed, dict) else {}
    except json.JSONDecodeError:
        return {}


def strip_meta_comment(body: str) -> str:
    return META_COMMENT_RE.sub("", body or "").strip()


def classify_platform(asset_name: str) -> tuple[str, str]:
    lower = asset_name.lower()
    if lower in ("sha256sums.txt", "sha256sums"):
        return ("checksums", "SHA-256 Checksums")
    if "win-x64" in lower or "win64" in lower or "windows" in lower:
        return ("windows", "Windows (x64)")
    if "linux-x64" in lower or "linux64" in lower or "linux" in lower:
        return ("linux", "Linux (x64)")
    if "osx-arm64" in lower or "macos-arm64" in lower or "apple-silicon" in lower or "darwin-arm64" in lower:
        return ("macos-arm64", "macOS (Apple Silicon)")
    if "osx-x64" in lower or "macos-x64" in lower or "darwin-x64" in lower:
        return ("macos-x64", "macOS (Intel)")
    return ("other", "Archive")


def parse_checksums(text: str | None) -> dict[str, str]:
    result: dict[str, str] = {}
    if not text:
        return result
    for line in text.splitlines():
        parts = line.strip().split()
        if len(parts) >= 2 and re.fullmatch(r"[0-9a-fA-F]{64}", parts[0]):
            filename = parts[-1].lstrip("*")
            result[filename] = parts[0].lower()
    return result


def match_game_index(
    release: dict[str, Any],
    meta: dict[str, Any],
    by_slug: dict[str, int],
    by_repo: dict[str, int],
) -> int | None:
    meta_slug = str(meta.get("slug", "")).strip().lower()
    if meta_slug and meta_slug in by_slug:
        return by_slug[meta_slug]

    meta_repo = str(meta.get("repo", "")).strip().lower()
    if meta_repo and meta_repo in by_repo:
        return by_repo[meta_repo]

    tag = str(release.get("tag_name", "")).strip().lower()
    # Match longest prefix first so e.g. rootintootinshootin3d beats rootintootinshootin
    for slug in sorted(by_slug.keys(), key=len, reverse=True):
        if tag.startswith(f"{slug}-") or tag == slug:
            return by_slug[slug]
    for repo_name in sorted(by_repo.keys(), key=len, reverse=True):
        if tag.startswith(f"{repo_name}-") or tag == repo_name:
            return by_repo[repo_name]
    return None


def release_sort_key(rel: dict[str, Any]) -> tuple[int, str]:
    # Put non-nightly stable/beta releases first when timestamps tie, then newest first
    is_nightly = 0 if rel.get("channel") == "nightly" else 1
    ts = rel.get("published_at") or ""
    return (is_nightly, ts)


def build_catalog(
    config_path: Path,
    hub_repo_override: str | None,
    offline: bool,
    mock_releases_path: Path | None,
) -> dict[str, Any]:
    raw_cfg = yaml.safe_load(config_path.read_text(encoding="utf-8"))
    if not isinstance(raw_cfg, dict):
        raise ValueError(f"Invalid YAML root in {config_path}")

    owner = str(raw_cfg.get("owner", "")).strip()
    hub_name = str(raw_cfg.get("hub_repo", "GamesHub")).strip()
    hub_repo = (
        hub_repo_override
        or os.environ.get("GITHUB_REPOSITORY")
        or (f"{owner}/{hub_name}" if owner else hub_name)
    )

    entries: list[dict[str, Any]] = []
    by_slug: dict[str, int] = {}
    by_repo: dict[str, int] = {}

    for order_idx, item in enumerate(raw_cfg.get("games") or []):
        if not isinstance(item, dict) or item.get("hidden") is True:
            continue
        repo_raw = str(item.get("repo", "")).strip()
        if not repo_raw:
            continue
        repo_short = repo_raw.split("/")[-1]
        status = str(item.get("status", "experiment")).strip().lower()
        if status not in STATUS_ORDER:
            status = "experiment"

        alias = str(item.get("alias", "")).strip() or None
        display_name = alias or humanize_repo(repo_short)
        slug = str(item.get("slug", "")).strip().lower() or slugify(alias or repo_short)

        cfg_aot = item.get("aot")
        cfg_aot = cfg_aot if isinstance(cfg_aot, bool) else None

        game_entry: dict[str, Any] = {
            "slug": slug,
            "repo": repo_short,
            "alias": alias,
            "display_name": display_name,
            "status": status,
            "description": str(item.get("description", "")).strip(),
            "tags": [str(t) for t in (item.get("tags") or [])],
            "accent": str(item.get("accent", "#60a5fa")).strip(),
            "cover": item.get("cover"),
            "controls": [str(c) for c in (item.get("controls") or [])],
            "aot": None,
            "build_mode": None,
            "_cfg_aot": cfg_aot,
            "_order": order_idx,
            "latest_release": None,
            "releases": [],
        }

        idx = len(entries)
        entries.append(game_entry)
        by_slug[slug] = idx
        by_repo[repo_short.lower()] = idx
        if "/" in repo_raw:
            by_repo[repo_raw.lower()] = idx

    token = os.environ.get("GITHUB_TOKEN") or os.environ.get("GH_TOKEN")
    raw_releases: list[dict[str, Any]] = []
    if mock_releases_path is not None:
        raw_releases = json.loads(mock_releases_path.read_text(encoding="utf-8"))
    elif not offline:
        try:
            raw_releases = fetch_all_releases(hub_repo, token)
        except urllib.error.HTTPError as exc:
            print(f"WARNING: GitHub API returned {exc.code} for {hub_repo}: {exc.reason}", file=sys.stderr)
            if exc.code != 404:
                raise

    for rel in raw_releases:
        if not isinstance(rel, dict) or rel.get("draft"):
            continue
        body = str(rel.get("body") or "")
        meta = parse_meta_comment(body)
        idx = match_game_index(rel, meta, by_slug, by_repo)
        if idx is None:
            continue

        tag_name = str(rel.get("tag_name") or "")
        version = str(meta.get("version") or "").strip()
        if not version:
            slug_prefix = entries[idx]["slug"] + "-"
            version = tag_name[len(slug_prefix):] if tag_name.lower().startswith(slug_prefix) else tag_name
        channel = str(meta.get("channel") or ("nightly" if "nightly" in tag_name.lower() else "stable")).lower()

        checksums_url: str | None = None
        checksum_map: dict[str, str] = {}
        assets_raw = rel.get("assets") or []
        for asset in assets_raw:
            if str(asset.get("name", "")).lower() in ("sha256sums.txt", "sha256sums"):
                checksums_url = asset.get("browser_download_url")
                break

        if checksums_url and not offline and mock_releases_path is None:
            checksum_map = parse_checksums(fetch_text(checksums_url, token))

        raw_build_modes = meta.get("build_modes")
        build_modes = (
            {str(k).lower(): str(v).lower() for k, v in raw_build_modes.items()}
            if isinstance(raw_build_modes, dict)
            else {}
        )
        rel_build_mode = str(meta.get("build_mode") or "").strip().lower() or None
        if rel_build_mode not in ("aot", "jit", "partial"):
            rel_build_mode = None
        if isinstance(meta.get("aot"), bool):
            rel_aot: bool | None = meta["aot"]
        elif rel_build_mode == "aot":
            rel_aot = True
        elif rel_build_mode in ("jit", "partial"):
            rel_aot = False
        else:
            rel_aot = None

        assets_out: list[dict[str, Any]] = []
        for asset in assets_raw:
            name = str(asset.get("name") or "")
            plat_key, plat_label = classify_platform(name)
            if plat_key == "checksums":
                continue
            asset_mode: str | None = None
            name_lower = name.lower()
            for rid_key, mode_val in build_modes.items():
                if rid_key in name_lower and mode_val in ("aot", "jit"):
                    asset_mode = mode_val
                    break
            assets_out.append(
                {
                    "name": name,
                    "platform": plat_key,
                    "label": plat_label,
                    "size": int(asset.get("size") or 0),
                    "download_count": int(asset.get("download_count") or 0),
                    "download_url": str(asset.get("browser_download_url") or ""),
                    "sha256": checksum_map.get(name),
                    "build_mode": asset_mode,
                }
            )

        platform_rank = {"windows": 0, "linux": 1, "macos-arm64": 2, "macos-x64": 3, "other": 4}
        assets_out.sort(key=lambda a: (platform_rank.get(a["platform"], 9), a["name"]))

        entries[idx]["releases"].append(
            {
                "tag": tag_name,
                "name": str(rel.get("name") or tag_name),
                "version": version,
                "channel": channel,
                "commit": meta.get("commit"),
                "aot": rel_aot,
                "build_mode": rel_build_mode,
                "prerelease": bool(rel.get("prerelease")),
                "published_at": rel.get("published_at") or rel.get("created_at"),
                "html_url": str(rel.get("html_url") or ""),
                "body": strip_meta_comment(body),
                "checksums_url": checksums_url,
                "assets": assets_out,
            }
        )

    for entry in entries:
        entry["releases"].sort(key=lambda r: r.get("published_at") or "", reverse=True)
        # Prefer newest non-nightly release as headline; fall back to newest release (e.g. nightly)
        stable = [r for r in entry["releases"] if r.get("channel") != "nightly"]
        entry["latest_release"] = stable[0] if stable else (entry["releases"][0] if entry["releases"] else None)

        cfg_aot = entry.pop("_cfg_aot", None)
        latest = entry["latest_release"]
        if latest is not None and latest.get("build_mode") in ("aot", "jit", "partial"):
            entry["build_mode"] = latest["build_mode"]
            entry["aot"] = bool(latest.get("aot"))
        elif cfg_aot is not None:
            entry["aot"] = cfg_aot
            entry["build_mode"] = "aot" if cfg_aot else "jit"
        else:
            entry["aot"] = None
            entry["build_mode"] = None

    entries.sort(key=lambda g: (STATUS_ORDER.get(g["status"], 9), g["_order"]))
    for entry in entries:
        entry.pop("_order", None)

    counts = {
        "total": len(entries),
        "playable": sum(1 for g in entries if g["status"] == "playable"),
        "beta": sum(1 for g in entries if g["status"] == "beta"),
        "experiment": sum(1 for g in entries if g["status"] == "experiment"),
        "published": sum(1 for g in entries if g["latest_release"] is not None),
        "aot": sum(1 for g in entries if g.get("aot") is True),
    }

    return {
        "generated_at": dt.datetime.now(dt.timezone.utc).isoformat(),
        "hub_repo": hub_repo,
        "counts": counts,
        "games": entries,
    }


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--config", default="games.yml", type=Path, help="Path to games.yml")
    parser.add_argument("--output", default="dist/catalog.json", type=Path, help="Output JSON path")
    parser.add_argument("--repo", default=None, help="Override GitHub repo (owner/name)")
    parser.add_argument("--offline", action="store_true", help="Skip GitHub API requests")
    parser.add_argument("--mock-releases", default=None, type=Path, help="Local JSON fixture of releases")
    args = parser.parse_args()

    catalog = build_catalog(
        config_path=args.config,
        hub_repo_override=args.repo,
        offline=args.offline,
        mock_releases_path=args.mock_releases,
    )

    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(json.dumps(catalog, indent=2) + "\n", encoding="utf-8")
    print(
        f"Wrote {args.output}: {catalog['counts']['total']} games "
        f"({catalog['counts']['published']} with releases)."
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

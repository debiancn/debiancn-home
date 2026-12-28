#!/usr/bin/env python3
"""Refresh packages-upstream.json from upstream package indexes.

The script intentionally keeps the last known version when an upstream lookup
fails.  This makes it safe to run from the daily GitHub Actions workflow: a
temporary Arch/AUR/GitHub outage must not break the website build.
"""

from __future__ import annotations

import argparse
import datetime as dt
import json
import os
import re
import subprocess
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
UPSTREAM_FILE = ROOT / "packages-upstream.json"
USER_AGENT = "debiancn-upstream-updater"
HTTP_TIMEOUT = 20

# Packages whose upstream release lives in the Arch Linux official repository.
ARCH_PACKAGES = {
    "aria2-fast": "aria2",
    "libaria2-fast-0": "aria2",
    "libaria2-fast-0-dev": "aria2",
    "dive": "dive",
    "dns-over-https": "dns-over-https",
    "gifski": "gifski",
    "lazydocker": "lazydocker",
    "lazygit": "lazygit",
    "lightdm-webkit2-greeter": "lightdm-webkit2-greeter",
    "minieap": "minieap",
    "ttyd": "ttyd",
}

# Packages tracked by an AUR package.  Some community packages use a
# differently named AUR package (for example google-chrome-dev for
# google-chrome-unstable), so this is an explicit mapping on purpose.
AUR_PACKAGES = {
    "anydesk": "anydesk-bin",
    "chrome-remote-desktop": "chrome-remote-desktop",
    "crossover": "crossover",
    "devdocs": "devdocs-desktop",
    "dufs": "dufs",
    "foxitreader": "foxitreader",
    "frpc": "frpc",
    "frps": "frps",
    "google-chrome-beta": "google-chrome-beta",
    "google-chrome-stable": "google-chrome",
    "google-chrome-unstable": "google-chrome-dev",
    "gotop": "gotop",
    "haroopad": "haroopad",
    "komorebi": "komorebi",
    "kreogist-mu": "kreogist-mu",
    "linuxqq": "linuxqq",
    "live777": "live777-bin",
    "liveman": "live777-bin",
    "marktext": "marktext",
    "master-pdf-editor": "masterpdfeditor",
    "mentohust": "mentohust",
    "net4mqtt": "live777-bin",
    "netease-cloud-music-gtk": "netease-cloud-music-gtk-bin",
    "nexttrace": "nexttrace",
    "oracle-java8-jdk": "jdk8",
    "overture": "overture",
    "qbittorrent-enhanced": "qbittorrent-enhanced",
    "qbittorrent-enhanced-nox": "qbittorrent-enhanced",
    "simplenote": "simplenote-electron-bin",
    "sogoupinyin": "fcitx-sogoupinyin",
    "sublime-merge": "sublime-merge",
    "sublime-text": "sublime-text-4",
    "sublime-text-dev": "sublime-text-dev",
    "typora": "typora",
    "vi": "vi",
    "wechat": "wechat-universal-bwrap",
    "whepfrom": "live777-bin",
    "whipinto": "live777-bin",
    "wps-office": "wps-office",
    "wps-office-fonts": "wps-office-fonts",
    "xnview": "xnviewmp",
}

# Some AUR pkgver strings use a different separator than the Debian package.
AUR_TRANSFORMS = {
    "linuxqq": lambda value: value.replace("_", "-"),
}

# GitHub projects that publish a release whose tag is the upstream version.
GITHUB_RELEASES = {
    "code": "microsoft/vscode",
}

# GitHub projects without a GitHub Release but with useful tags.  The tags API
# is asked for the newest tag only; the curated list below is known to return
# the current release tag first.
GITHUB_TAGS = {
    "apt-nosync": ("cdluminate/apt-nosync", None),
    "debiancn-keyring": ("debiancn/debiancn-keyring", lambda value: value.replace("_", "~")),
    "deepin-editor": ("linuxdeepin/deepin-editor", None),
    "fooyin": ("fooyin/fooyin", None),
    "golang-golang-x-image-dev": ("golang/image", None),
    "mtproxy": ("TelegramMessenger/MTProxy", None),
    "rsync-huai": ("tuna/rsync", None),
}

# These packages are kept from packages-upstream.json.  They either have no
# automated release feed or use a version scheme that is not exposed as a
# simple tag (for example a snapshot pseudo-version).
MANUAL_PACKAGES = {
    "deepin-qml-widgets",
    "golang-github-burntsushi-freetype-go-dev",
    "golang-github-burntsushi-graphics-go-dev",
    "golang-github-burntsushi-xgbutil-dev",
    "libjs-dmanual-dev",
    "libqcef1",
    "lilydict",
    "python3-dae",
    "unzip-iconv",
}


def http_json(url: str, headers: dict[str, str] | None = None):
    request_headers = {"User-Agent": USER_AGENT}
    if headers:
        request_headers.update(headers)
    request = urllib.request.Request(url, headers=request_headers)
    with urllib.request.urlopen(request, timeout=HTTP_TIMEOUT) as response:
        return json.loads(response.read().decode("utf-8"))


def github_headers() -> dict[str, str]:
    token = os.environ.get("GITHUB_TOKEN")
    headers = {"Accept": "application/vnd.github+json"}
    if token:
        headers["Authorization"] = f"Bearer {token}"
    return headers


def clean_tag(value: str | None) -> str | None:
    if not value:
        return None
    value = value.strip()
    value = re.sub(r"^v(?=\d)", "", value)
    return value or None


def clean_package_version(value: str | None) -> str | None:
    """Turn an AUR [epoch:]pkgver-pkgrel string into a display version."""
    if not value:
        return None
    value = value.strip()
    if ":" in value:
        value = value.split(":", 1)[1]
    if "-" in value:
        value = value.rsplit("-", 1)[0]
    return value or None


def version_gt(a: str, b: str) -> bool:
    """Return True when Debian's version comparison considers a > b."""
    if not b:
        return bool(a)
    if not a:
        return False
    try:
        result = subprocess.run(
            ["dpkg", "--compare-versions", a, "gt", b],
            capture_output=True,
            check=False,
        )
        if result.returncode == 0:
            return True
        if result.returncode == 1:
            return False
    except FileNotFoundError:
        pass
    # The action runner and the repository host both have dpkg.  Keep a
    # deterministic fallback for local use on unusual systems.
    return a > b


def latest_version(versions: list[str]) -> str | None:
    best = None
    for version in versions:
        if version and (best is None or version_gt(version, best)):
            best = version
    return best


def fetch_arch(package: str) -> str | None:
    url = "https://archlinux.org/packages/search/json/?name=" + urllib.parse.quote(package)
    data = http_json(url)
    results = data.get("results") or []
    return latest_version([
        result.get("pkgver")
        for result in results
        if isinstance(result, dict)
    ])


def fetch_aur(packages: list[str]) -> dict[str, str]:
    versions: dict[str, str] = {}
    batch_size = 30
    for offset in range(0, len(packages), batch_size):
        batch = packages[offset:offset + batch_size]
        query = "&".join(
            "arg[]=" + urllib.parse.quote(package, safe="")
            for package in batch
        )
        data = http_json("https://aur.archlinux.org/rpc/v5/info?" + query)
        for result in data.get("results") or []:
            if not isinstance(result, dict):
                continue
            name = result.get("Name")
            version = clean_package_version(result.get("Version"))
            if name and version:
                versions[name] = version
    return versions


def fetch_github_release(repository: str) -> str | None:
    data = http_json(
        f"https://api.github.com/repos/{repository}/releases/latest",
        headers=github_headers(),
    )
    return clean_tag(data.get("tag_name"))


def fetch_github_tag(repository: str) -> str | None:
    data = http_json(
        f"https://api.github.com/repos/{repository}/tags?per_page=1",
        headers=github_headers(),
    )
    if data:
        return clean_tag(data[0].get("name"))
    return None


def base_package(name: str) -> str:
    return re.sub(r"-(?:dbgsym|dbg)$", "", name)


def update(
    data: dict,
    previous_packages: dict[str, str] | None = None,
) -> tuple[dict, list[tuple[str, str, str]], list[str], list[str]]:
    old_packages = data.get("packages") or {}
    previous_packages = previous_packages or {}

    # Start from the source file, but also keep versions already published on
    # debiancn.org.  The published file may contain a newer value from an
    # earlier run (for example when an upstream API was temporarily down).
    packages = dict(old_packages)
    for name, previous in previous_packages.items():
        if name in packages and version_gt(previous, packages[name]):
            packages[name] = previous
    baseline = dict(packages)

    changed: list[tuple[str, str, str]] = []
    warnings: list[str] = []

    # Arch Linux official repository.
    arch_versions: dict[str, str | None] = {}
    for arch_name in sorted(set(ARCH_PACKAGES.values())):
        try:
            arch_versions[arch_name] = fetch_arch(arch_name)
        except (urllib.error.URLError, TimeoutError, ValueError) as error:
            warnings.append(f"Arch {arch_name}: {error}")
            arch_versions[arch_name] = None
        time.sleep(0.2)

    # AUR (one batched API call per 30 packages).
    aur_versions: dict[str, str] = {}
    try:
        aur_versions = fetch_aur(sorted(set(AUR_PACKAGES.values())))
    except (urllib.error.URLError, TimeoutError, ValueError) as error:
        warnings.append(f"AUR: {error}")

    # GitHub releases and tags.
    release_versions: dict[str, str] = {}
    for repository in sorted(set(GITHUB_RELEASES.values())):
        try:
            version = fetch_github_release(repository)
            if version:
                release_versions[repository] = version
        except (urllib.error.URLError, TimeoutError, ValueError) as error:
            warnings.append(f"GitHub release {repository}: {error}")

    tag_versions: dict[str, str] = {}
    for repository in sorted({
        repository for repository, _ in GITHUB_TAGS.values()
    }):
        try:
            version = fetch_github_tag(repository)
            if version:
                tag_versions[repository] = version
        except (urllib.error.URLError, TimeoutError, ValueError) as error:
            warnings.append(f"GitHub tags {repository}: {error}")

    for name, old in sorted(baseline.items()):
        candidate = None
        if name in ARCH_PACKAGES:
            candidate = arch_versions.get(ARCH_PACKAGES[name])
        elif name in AUR_PACKAGES:
            candidate = aur_versions.get(AUR_PACKAGES[name])
            transform = AUR_TRANSFORMS.get(name)
            if candidate and transform:
                candidate = transform(candidate)
        elif name in GITHUB_RELEASES:
            candidate = release_versions.get(GITHUB_RELEASES[name])
        elif name in GITHUB_TAGS:
            repository, transform = GITHUB_TAGS[name]
            candidate = tag_versions.get(repository)
            if candidate and transform:
                candidate = transform(candidate)

        if candidate and version_gt(candidate, old):
            packages[name] = candidate
            changed.append((name, old, candidate))

    # Debug symbol packages follow their source package.  They are not listed
    # separately in the source maps above.
    for name, old in sorted(baseline.items()):
        if name in ARCH_PACKAGES or name in AUR_PACKAGES or name in GITHUB_RELEASES or name in GITHUB_TAGS:
            continue
        if not re.search(r"-(?:dbgsym|dbg)$", name):
            continue
        base = base_package(name)
        if base in packages:
            packages[name] = packages[base]
            if packages[name] != old:
                changed.append((name, old, packages[name]))

    data["packages"] = dict(sorted(packages.items()))
    manual = sorted(name for name in MANUAL_PACKAGES if name in old_packages)
    return data, changed, warnings, manual


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--dry-run", action="store_true", help="print changes without writing the file")
    parser.add_argument(
        "--previous-url",
        default="https://debiancn.org/packages-upstream.json",
        help="published upstream table to merge before checking upstream sources",
    )
    parser.add_argument("--no-previous", action="store_true", help="do not fetch the published table")
    args = parser.parse_args()

    data = json.loads(UPSTREAM_FILE.read_text(encoding="utf-8"))
    previous_packages: dict[str, str] = {}
    previous_updated = None
    if not args.no_previous and args.previous_url:
        try:
            previous_data = http_json(args.previous_url)
            previous_packages = previous_data.get("packages") or {}
            previous_updated = previous_data.get("updated")
        except Exception as error:
            print(f"warning: previous published table unavailable ({error})")

    data, changed, warnings, manual = update(data, previous_packages)

    for warning in warnings:
        print(f"warning: {warning}")
    if manual:
        print("manual (kept as-is): " + ", ".join(manual))
    for name, old, new in changed:
        print(f"{name}: {old} -> {new}")

    if changed:
        data["updated"] = dt.datetime.now(dt.timezone.utc).date().isoformat()
    else:
        dates = [value for value in (data.get("updated"), previous_updated) if value]
        data["updated"] = max(dates) if dates else dt.datetime.now(dt.timezone.utc).date().isoformat()

    if not args.dry_run:
        UPSTREAM_FILE.write_text(
            json.dumps(data, ensure_ascii=False, indent=2) + "\n",
            encoding="utf-8",
        )

    if changed:
        print(f"Updated {len(changed)} package(s).")
    else:
        print("No upstream version changes.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

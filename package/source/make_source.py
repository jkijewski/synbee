#!/usr/bin/env python3
"""Writes SynBee's Package Center source: a static site that DSM reads as a package source.

Usage: make_source.py SPK --out DIR --link-base URL --site-url URL [--copy-spk]

  SPK          the released package, for example ~/hub-builds/synbee-1.1.1-0082-x86_64.spk
  --out        the folder to write (emptied first): index.json, icons, screenshots, index.html
  --link-base  where the .spk is downloaded from, without the file name, for example
               https://github.com/jkijewski/synbee/releases/download/v1.1.1
  --site-url   the address the folder is served at, for example https://jkijewski.github.io/synbee
  --copy-spk   also copy the .spk into the folder, to serve everything from one place when testing

index.json answers DSM's package-source request in the shape spkrepo serves to DSM 7:
{"packages": [ ... ]}, one entry per package, the newest version. DSM compares the entry's version
with the installed one to offer updates, downloads "link", and checks the file against "md5" and "size".
The file is static, so every DSM gets the same answer; the package's own INFO (arch, os_min_ver)
still decides whether a NAS can install it. No download counts: nothing counts them, and Package Center
would show 0.
"""
import argparse
import hashlib
import html
import json
import os
import shutil
import sys
import tarfile

ROOT = os.path.normpath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", ".."))
# Screenshots shown in Package Center, from the user guide (taken in the simulator, no real home's names).
SCREENSHOTS = ["devices.png", "rooms.png", "actions.png", "automation-editor.png", "gateway.png", "app-users.png"]


def read_info(spk):
    """The INFO file of an SPK as a dict (key="value" lines, as build.sh writes them)."""
    with tarfile.open(spk) as tar:
        names = tar.getnames()
        info_text = tar.extractfile("INFO").read().decode("utf-8")
        icons = {n: tar.extractfile(n).read() for n in ("PACKAGE_ICON.PNG", "PACKAGE_ICON_256.PNG") if n in names}
        wizards = {n.split("/", 1)[1] for n in names if n.startswith("WIZARD_UIFILES/") and n.count("/") == 1}
    info = {}
    for line in info_text.splitlines():
        if "=" not in line:
            continue
        key, value = line.split("=", 1)
        if len(value) >= 2 and value[0] == value[-1] == '"':
            value = value[1:-1]
        info[key.strip()] = value
    return info, icons, wizards


def file_digest(path, algorithm):
    h = hashlib.new(algorithm)
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def main():
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("spk")
    p.add_argument("--out", required=True)
    p.add_argument("--link-base", required=True)
    p.add_argument("--site-url", required=True)
    p.add_argument("--copy-spk", action="store_true")
    a = p.parse_args()

    info, icons, wizards = read_info(a.spk)
    for field in ("package", "version", "displayname", "description", "arch"):
        if not info.get(field):
            sys.exit(f"{a.spk}: INFO lacks {field}")
    if "PACKAGE_ICON.PNG" not in icons or "PACKAGE_ICON_256.PNG" not in icons:
        sys.exit(f"{a.spk}: the package icons are missing")
    name, version = info["package"], info["version"]
    spk_name = os.path.basename(a.spk)
    if spk_name != f"{name}-{version}-{info['arch']}.spk":
        sys.exit(f"{spk_name} doesn't match its INFO ({name} {version} {info['arch']})")
    site = a.site_url.rstrip("/")

    out = a.out
    if os.path.isdir(out):
        for entry in os.listdir(out):
            if entry == ".git":  # a git worktree of the gh-pages branch keeps its .git file
                continue
            path = os.path.join(out, entry)
            shutil.rmtree(path) if os.path.isdir(path) and not os.path.islink(path) else os.remove(path)
    os.makedirs(os.path.join(out, "icons"), exist_ok=True)
    os.makedirs(os.path.join(out, "screenshots"), exist_ok=True)

    # File names carry the version, so DSM's caches never show an older icon.
    icon_small = f"icons/{name}-{version}-64.png"
    icon_large = f"icons/{name}-{version}-256.png"
    with open(os.path.join(out, icon_small), "wb") as f:
        f.write(icons["PACKAGE_ICON.PNG"])
    with open(os.path.join(out, icon_large), "wb") as f:
        f.write(icons["PACKAGE_ICON_256.PNG"])
    shots = []
    for shot in SCREENSHOTS:
        shutil.copyfile(os.path.join(ROOT, "docs", "images", "guide", shot), os.path.join(out, "screenshots", shot))
        shots.append(f"{site}/screenshots/{shot}")

    # The package has install and upgrade wizards, so DSM may not install or upgrade it without showing them.
    quiet_install = "install_uifile" not in wizards
    quiet_upgrade = "upgrade_uifile" not in wizards
    entry = {
        "package": name,
        "version": version,
        "dname": info.get("displayname_enu") or info["displayname"],
        "desc": info.get("description_enu") or info["description"],
        "link": f"{a.link_base.rstrip('/')}/{spk_name}",
        "md5": file_digest(a.spk, "md5"),
        "size": os.path.getsize(a.spk),
        "thumbnail": [f"{site}/{icon_small}", f"{site}/{icon_large}"],
        "thumbnail_retina": [f"{site}/{icon_large}", f"{site}/{icon_large}"],
        "snapshot": shots,
        "qinst": quiet_install,
        "qupgrade": quiet_upgrade,
        "qstart": quiet_install,
        "deppkgs": None,
        "conflictpkgs": None,
    }
    for src, dst in (("changelog", "changelog"), ("maintainer", "maintainer"), ("maintainer_url", "maintainer_url"),
                     ("distributor", "distributor"), ("distributor_url", "distributor_url")):
        if info.get(src):
            entry[dst] = info[src]
    if info.get("beta") == "yes":
        entry["beta"] = True

    with open(os.path.join(out, "index.json"), "w", encoding="utf-8") as f:
        json.dump({"packages": [entry]}, f, ensure_ascii=False, indent=1)
        f.write("\n")
    if a.copy_spk:
        shutil.copyfile(a.spk, os.path.join(out, spk_name))
    # GitHub Pages: serve the files as they are, without Jekyll.
    open(os.path.join(out, ".nojekyll"), "w").close()

    # A page for people who open the address in a browser.
    e = html.escape
    page = f"""<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>SynBee package source for Synology DSM</title>
<link rel="icon" href="{e(icon_small)}">
<style>
body {{ font: 16px/1.5 system-ui, sans-serif; max-width: 44rem; margin: 2rem auto; padding: 0 1rem; color: #1d2430; }}
header {{ display: flex; gap: 1rem; align-items: center; }}
code {{ background: #eef1f5; padding: .1rem .35rem; border-radius: 4px; overflow-wrap: anywhere; }}
.muted {{ color: #5b6573; }}
</style>
</head>
<body>
<header><img src="{e(icon_large)}" width="72" height="72" alt=""><h1>SynBee for Synology DSM</h1></header>
<p>This is SynBee's package source. Add it to Package Center once, and SynBee installs and updates like any other package.</p>
<ol>
<li>In DSM, open <b>Package Center → Settings → Package Sources</b>, choose <b>Add</b>, and enter<br>
Name: <code>SynBee</code><br>Location: <code>{e(site)}/index.json</code></li>
<li>Open <b>Community</b> in Package Center, and install <b>SynBee</b>. Package Center says the package comes from a third party and isn't verified by Synology; agree to continue.</li>
</ol>
<p>Current version: <b>{e(version)}</b> for Intel and AMD models (<code>{e(info['arch'])}</code>), DSM 7.2 or later.
Direct download: <a href="{e(entry['link'])}">{e(spk_name)}</a>.</p>
<p class="muted">SynBee is an independent project, not affiliated with or endorsed by Synology Inc. It is provided "as is", without any warranty.
<a href="https://github.com/jkijewski/synbee">Source, documentation and support</a>.</p>
</body>
</html>
"""
    with open(os.path.join(out, "index.html"), "w", encoding="utf-8") as f:
        f.write(page)
    print(f"{out}: {name} {version}, md5 {entry['md5']}, {entry['size']} bytes")


if __name__ == "__main__":
    main()

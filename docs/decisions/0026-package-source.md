# 0026. SynBee's own Package Center source, static on GitHub

## Decision

SynBee is distributed through its own package source. Users add one address in **Package Center → Settings → Package Sources**; SynBee then appears under **Community**, installs from there, and its updates show in Package Center like any other package's.

- **The source is a static file:** `https://jkijewski.github.io/synbee/index.json`, served by GitHub Pages from the `gh-pages` branch. It answers DSM's package-source request in the shape [spkrepo](https://github.com/SynoCommunity/spkrepo) serves to DSM 7, `{"packages": [ ... ]}`, with one entry for SynBee: its newest version, name, description, change log, icons, screenshots, download link, `md5` and `size`. DSM compares the version with the installed one to offer an update, and checks the downloaded file against `md5` and `size`.
- **DSM asks with a plain GET**, adding its model, platform (`arch=kvmx64`, not `x86_64`), DSM build and language as query parameters, so a static host answers it. It adds similar parameters to the download link; GitHub ignores them.
- **The packages stay on GitHub releases.** The entry's link is the release asset (`…/releases/download/vX.Y.Z/synbee-X.Y.Z-NNNN-x86_64.spk`), the same file anyone can download and install by hand.
- **`package/source/release.sh`** publishes a release in a fixed order: tag, GitHub release with the `.spk`, `.sha256` and `.build` files, a download of the published `.spk` checked against the build's sha256, and only then the new `index.json`. A NAS therefore never sees a version whose file isn't there yet. The script refuses a version older than the one the source already offers, and without `--publish` it only writes a preview. `package/source/make_source.py` writes the source from the `.spk` alone, so the entry always matches the file.
- The entry declares that the package has install and upgrade wizards (`qinst`, `qupgrade` and `qstart` false), so Package Center always shows them: the disclaimer, the data folder, the ports, and the upgrade's password choice.
- **Unsigned.** The packages aren't signed by Synology. DSM 7.2 installs them from a source after the user agrees to its notice that the package comes from a third party and isn't verified by Synology, as for Manual Install; there is no trust setting to change.

## Why

- **No server of our own and no Synology service.** A static file on GitHub needs no hosting, patching or database, and costs nothing. SynBee makes no outside connections itself ([0005](0005-home-network-only.md)); the source is read by DSM's Package Center, which the owner turns on by adding it.
- **The same answer for everyone is enough.** spkrepo picks entries per architecture and DSM version because it serves many packages and builds. SynBee publishes one package for one architecture (`x86_64`), and each `.spk` still states its own `arch` and `os_min_ver`, which DSM checks before installing.
- **Release assets, not Pages, for the packages.** Pages allows 100 MB per file and 1 GB per site, and release assets are already where the packages are, with their checksums and build records.
- **Published from the build machine, not by a GitHub Action.** Packages are built and tested on Virtual DSM locally ([0018](0018-test-levels.md)) before release; the script publishes exactly that file.

## Alternatives considered

- **Synology's Package Center.** Synology didn't accept SynBee.
- **Manual install only.** Works, but every update means finding and downloading the next file, and nobody hears about updates.
- **An spkrepo server, or a small worker answering DSM.** Could filter by architecture and DSM version and count downloads, but needs hosting and maintenance for nothing SynBee needs now.
- **SynoCommunity's source.** Takes packages built with its spksrc framework; SynBee has its own build.

## Consequences

- Users add one address, once.
- An update shows the next time Package Center reads its sources after `release.sh --publish`. It reads them on its own schedule and caches them in between, so an update isn't seen at once.
- GitHub sees the address of each NAS that reads the source or downloads a package, as with any download from GitHub.
- Should SynBee publish more than one architecture, a static file can't offer each NAS its own build: the source then needs one address per architecture, or a server that answers by architecture.

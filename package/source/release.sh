#!/bin/bash
# Publishes a built SynBee package: a GitHub release with the .spk, then the Package Center source.
# Usage: release.sh VERSION [--publish]
#   VERSION    the package version, for example 1.1.1-0082; the x86_64 package must be in ~/hub-builds
#   --publish  really publish. Without it, the source is only written to ~/hub-builds/package-source-VERSION
#              for a look, and nothing leaves this computer.
# What --publish does, in order:
#   1. tags the package's source commit vX.Y.Z and pushes the tag;
#   2. makes the GitHub release vX.Y.Z with the .spk, .sha256 and .build files, its notes from CHANGELOG.md;
#   3. downloads the .spk from the release and checks its sha256;
#   4. writes the source (make_source.py) into the gh-pages branch, commits and pushes it.
# GitHub Pages then serves it, and every NAS with the source added sees the update the next time
# Package Center reads its sources.
set -euo pipefail

VERSION="${1:?usage: release.sh VERSION [--publish]}"
PUBLISH="${2:-}"
[ -z "$PUBLISH" ] || [ "$PUBLISH" = "--publish" ] || { echo "Unknown option: $PUBLISH" >&2; exit 1; }
printf '%s' "$VERSION" | grep -Eq '^[0-9]+\.[0-9]+\.[0-9]+-[0-9]{4}$' || { echo "Bad version: $VERSION" >&2; exit 1; }
RELEASE="${VERSION%-*}"
TAG="v$RELEASE"
ARCH="x86_64"
REMOTE="${REMOTE:-github}"
PAGES_BRANCH="gh-pages"

SRC="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$SRC/../.." && pwd)"
OUT="$HOME/hub-builds"
SPK="$OUT/synbee-$VERSION-$ARCH.spk"

remote_url=$(git -C "$ROOT" remote get-url "$REMOTE")
REPO=$(printf '%s' "$remote_url" | sed -E 's#^(https://github\.com/|git@github\.com:)##; s#\.git$##')
OWNER="${REPO%%/*}"
NAME="${REPO#*/}"
SITE_URL="https://$OWNER.github.io/$NAME"
LINK_BASE="https://github.com/$REPO/releases/download/$TAG"

# The package and its companions, as build.sh wrote them.
for f in "$SPK" "$SPK.sha256" "$SPK.build"; do [ -f "$f" ] || { echo "Missing $f (build it with package/synbee-spk/build.sh $VERSION $ARCH)" >&2; exit 1; }; done
(cd "$OUT" && sha256sum -c --quiet "$(basename "$SPK").sha256")
commit=$(sed -n 's/^source commit: //p' "$SPK.build")
git -C "$ROOT" cat-file -e "$commit^{commit}" 2>/dev/null || { echo "The package's source commit $commit isn't in this repository" >&2; exit 1; }
info_version=$(tar -xOf "$SPK" INFO | sed -n 's/^version="\(.*\)"$/\1/p')
[ "$info_version" = "$VERSION" ] || { echo "The package says it is $info_version, not $VERSION" >&2; exit 1; }

# Never publish a Node.js whose checksums' signature wasn't verified (a build made without gpgv).
node_signature=$(sed -n 's/^node signature: //p' "$SPK.build")
[ "$node_signature" = "verified" ] || { echo "The signature of Node.js's checksums wasn't verified for this build (${node_signature:-not recorded}): install gpgv and build again" >&2; exit 1; }

# Never publish an outdated Node.js: the package's must be the newest of its release line.
node_version=$(sed -n 's/^node: \(v[0-9.]*\) .*/\1/p' "$SPK.build")
newest_node=$(curl -sfL https://nodejs.org/dist/index.json | python3 -I -c '
import json, sys
line = sys.argv[1].split(".")[0] + "."
print(max((r["version"] for r in json.load(sys.stdin) if r["version"].startswith(line)), key=lambda v: [int(x) for x in v[1:].split(".")]))' "$node_version")
[ "$node_version" = "$newest_node" ] || { echo "The package has Node.js $node_version, but $newest_node is out: raise NODE_VERSION in build.sh and build again" >&2; exit 1; }

# Release notes: this release's section of CHANGELOG.md, as of the package's source commit.
notes=$(git -C "$ROOT" show "$commit:CHANGELOG.md" | awk -v r="$RELEASE" '$0 ~ "^## "r" " {on=1; next} /^## / {on=0} on' | sed '/./,$!d')
[ -n "$notes" ] || { echo "CHANGELOG.md at $commit has no section for $RELEASE" >&2; exit 1; }

# Never offer an older version than the source already does: DSM would ignore it, and users would be stuck.
build_no="${VERSION##*-}"
if git -C "$ROOT" fetch -q "$REMOTE" "$PAGES_BRANCH" 2>/dev/null; then
    current=$(git -C "$ROOT" show "FETCH_HEAD:index.json" 2>/dev/null | python3 -I -c 'import json,sys; print(json.load(sys.stdin)["packages"][0]["version"])' 2>/dev/null || true)
    if [ -n "$current" ]; then
        echo "The source offers $current now."
        [ "${current##*-}" -le "$build_no" ] || { echo "Refusing to replace $current with the older $VERSION" >&2; exit 1; }
    fi
else
    echo "No $PAGES_BRANCH branch on $REMOTE yet: this is the source's first version."
fi

if [ "$PUBLISH" != "--publish" ]; then
    preview="$OUT/package-source-$VERSION"
    python3 -I "$SRC/make_source.py" "$SPK" --out "$preview" --link-base "$LINK_BASE" --site-url "$SITE_URL"
    echo
    echo "Preview only; nothing was published. With --publish, this would:"
    echo "  tag $commit as $TAG and push it to $REMOTE ($REPO)"
    echo "  make the GitHub release $TAG with $(basename "$SPK") and its .sha256 and .build"
    echo "  publish $preview to the $PAGES_BRANCH branch, served at $SITE_URL/index.json"
    echo "Release notes:"
    printf '%s\n' "$notes"
    exit 0
fi

command -v gh >/dev/null || { echo "The GitHub CLI (gh) is needed to publish" >&2; exit 1; }
gh auth status -h github.com >/dev/null

# 1. Tag.
if git -C "$ROOT" rev-parse -q --verify "refs/tags/$TAG" >/dev/null; then
    [ "$(git -C "$ROOT" rev-parse "$TAG^{commit}")" = "$commit" ] || { echo "$TAG exists and points elsewhere than $commit" >&2; exit 1; }
else
    git -C "$ROOT" tag -a "$TAG" -m "SynBee $RELEASE" "$commit"
fi
git -C "$ROOT" push "$REMOTE" "refs/tags/$TAG"

# 2. GitHub release. An existing release keeps its files; one that differs from this build stops the script.
if gh release view "$TAG" -R "$REPO" >/dev/null 2>&1; then
    echo "Release $TAG exists."
else
    gh release create "$TAG" -R "$REPO" --verify-tag --title "SynBee $RELEASE" --notes "$notes"
fi
assets=$(gh release view "$TAG" -R "$REPO" --json assets -q '.assets[].name')
missing=()
for f in "$SPK" "$SPK.sha256" "$SPK.build"; do
    grep -qxF "$(basename "$f")" <<<"$assets" || missing+=("$f")
done
[ ${#missing[@]} -eq 0 ] || gh release upload "$TAG" -R "$REPO" "${missing[@]}"

# 3. What users will download is this build.
check="$(mktemp -d)"
trap 'rm -rf -- "$check"' EXIT
curl -sfL --retry 3 -o "$check/download.spk" "$LINK_BASE/$(basename "$SPK")"
[ "$(sha256sum < "$check/download.spk" | cut -d' ' -f1)" = "$(cut -d' ' -f1 "$SPK.sha256")" ] \
    || { echo "The release's $(basename "$SPK") differs from $SPK; the source is not updated" >&2; exit 1; }
rm -f -- "$check/download.spk"

# 4. The package source, on the gh-pages branch: one commit on top of the last, made without a local branch.
pages="$check/pages"
parent=""
if git -C "$ROOT" fetch -q "$REMOTE" "$PAGES_BRANCH" 2>/dev/null; then parent=$(git -C "$ROOT" rev-parse FETCH_HEAD); fi
git -C "$ROOT" worktree add -q --detach "$pages" "${parent:-HEAD}"
trap 'git -C "$ROOT" worktree remove --force "$pages" 2>/dev/null; rm -rf -- "$check"' EXIT
[ -n "$parent" ] || git -C "$pages" read-tree --empty
python3 -I "$SRC/make_source.py" "$SPK" --out "$pages" --link-base "$LINK_BASE" --site-url "$SITE_URL"
git -C "$pages" add -A
tree=$(git -C "$pages" write-tree)
source_commit=$(git -C "$pages" commit-tree "$tree" ${parent:+-p "$parent"} -m "Package source: SynBee $VERSION")
# Not forced: if the branch moved meanwhile, the push is refused and nothing is lost.
git -C "$ROOT" push "$REMOTE" "$source_commit:refs/heads/$PAGES_BRANCH"

echo "Published SynBee $VERSION: $SITE_URL/index.json (GitHub Pages takes a minute or two)."

#!/usr/bin/env bash
# Makes a tag and a release page on GitHub for every version of Hemi the companion that does
# not have one yet. A tag is a bookmark on one exact state of the code.
#
# It reads companion/versions.tsv (version, a tab, then the commit it bookmarks, oldest first;
# the word main in place of a commit means main as it is when this runs) and
# takes each release's words from that version's section in companion/CHANGELOG.md.
# It only ever adds. A version that already has a tag is left exactly as it is.
#
# Try it without changing anything: DRY_RUN=1 .github/scripts/release-versions.sh
set -euo pipefail

cd "$(dirname "$0")/../../companion"
newest=$(tail -n 1 versions.tsv | cut -f 1)

while IFS=$'\t' read -r version commit; do
  [ -n "$version" ] || continue
  tag="v$version"
  if git rev-parse --quiet --verify "refs/tags/$tag" >/dev/null; then
    echo "$tag is already there"
    continue
  fi
  # "main" stands for the state of main right now: the change that added this version.
  [ "$commit" = "main" ] && commit=$(git rev-parse HEAD)
  git cat-file -e "$commit^{commit}"

  # This version's section of the changelog, without its heading.
  notes=$(awk -v start="## $version," '
    index($0, start) == 1 { inside = 1; next }
    inside && /^## / { exit }
    inside { print }
  ' CHANGELOG.md)
  if [ -z "${notes//[[:space:]]/}" ]; then
    echo "CHANGELOG.md has no section for $version" >&2
    exit 1
  fi

  latest=false
  [ "$version" = "$newest" ] && latest=true

  if [ -n "${DRY_RUN:-}" ]; then
    echo "would make $tag at $commit (latest: $latest)"
    echo "$notes" | sed 's/^/    /'
    continue
  fi
  gh release create "$tag" --target "$commit" --title "Hemi $version" --notes "$notes" --latest="$latest"
  echo "made $tag"
done < versions.tsv

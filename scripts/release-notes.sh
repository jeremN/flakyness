#!/usr/bin/env bash
# Print the CHANGELOG.md section of one version, without its heading.
# Usage: scripts/release-notes.sh 0.4.0
set -euo pipefail

version="${1:?usage: release-notes.sh <version>}"
notes="$(awk -v version="$version" '
  /^## / { found = ($2 == version); next }
  found { print }
' CHANGELOG.md)"

if [ -z "${notes//[[:space:]]/}" ]; then
  echo "::error file=CHANGELOG.md::no section for version $version" >&2
  exit 1
fi
printf '%s\n' "$notes" | sed '/./,$!d'

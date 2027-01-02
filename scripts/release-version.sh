#!/usr/bin/env bash
# Decide whether this push publishes a version (docker-publish.yml). Prints
# `version`, `latest` and `publish` lines for $GITHUB_OUTPUT.
#
# - On a tag: the tag must match the manifests, and it is always published.
# - On main: published when the version in the manifests has no tag yet.
set -euo pipefail

version="$(jq -r .version package.json)"
if [ "$GITHUB_REF_TYPE" = tag ]; then version="${GITHUB_REF_NAME#v}"; fi

for manifest in package.json apps/api/package.json apps/dashboard/package.json; do
  found="$(jq -r .version "$manifest")"
  if [ "$found" != "$version" ]; then
    echo "::error file=$manifest::version is $found, expected $version" >&2
    exit 1
  fi
done

publish=true
if [ "$GITHUB_REF_TYPE" != tag ]; then
  # An empty answer means no such tag; a failed lookup stops the script.
  tag="$(git ls-remote --tags origin "refs/tags/v$version")"
  if [ -n "$tag" ]; then
    publish=false
  else
    # Checked before the images are pushed, not after.
    scripts/release-notes.sh "$version" > /dev/null
  fi
fi

# A pre-release such as v0.2.0-rc.1 must not become `latest`.
case "$version" in
  *-*) latest=false ;;
  *) latest=true ;;
esac

echo "version=$version"
echo "latest=$latest"
echo "publish=$publish"

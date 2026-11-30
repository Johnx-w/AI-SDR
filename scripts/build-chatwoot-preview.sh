#!/usr/bin/env bash
set -euo pipefail

project="$(cd "$(dirname "$0")/.." && pwd)"
source_dir="${CHATWOOT_SOURCE_DIR:-/opt/chatwoot-dev}"
source_dir="$(cd "$source_dir" && pwd)"
ref=f4a557e92b461634de7c7a241ceb479ad672bf22
work="$(mktemp -d)"
trap 'rm -rf -- "$work"' EXIT
target="${CHATWOOT_PREVIEW_DIST:-$project/node_modules/.cache/chatwoot-preview}"

git -C "$source_dir" archive "$ref" | tar -x -C "$work"
ln -s "$source_dir/node_modules" "$work/node_modules"
cp "$project"/vendor/chatwoot-preview/* "$work/"
(
  cd "$work"
  NODE_PATH="$source_dir/node_modules/.pnpm/node_modules" \
    node node_modules/vite/bin/vite.js build --config preview.vite.mjs --outDir "$work/bundle"
)
for asset in assets/images/dashboard dashboard brand-assets audio integrations; do
  mkdir -p "$work/bundle/$(dirname "$asset")"
  cp -R "$work/public/$asset" "$work/bundle/$asset"
done
cp "$work/LICENSE" "$work/bundle/LICENSE.txt"
mkdir -p "$target/chatwoot-preview"
cp -R "$work/bundle/." "$target/chatwoot-preview/"

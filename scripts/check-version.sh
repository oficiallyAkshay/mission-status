#!/bin/bash
# Fails when a change to a plugin keeps that plugin's version. Each merged plugin change is a release, and the
# installed copies update themselves only to a newer version (see the auto-update section of docs/product-plan.md).
# A test-only change is not a release: installed copies run no tests, so each plugin's tests folder is left out.
# Every folder under plugins/ is checked; a plugin new at the head has nothing to compare.
# Usage: scripts/check-version.sh <base commit> <head commit>
set -euo pipefail
base="$1"; head="$2"
version_at() { git show "$1:$2" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>console.log(JSON.parse(s).version))'; }
failed=0
for dir in $(git ls-tree -d --name-only "$head" plugins/); do
  manifest="$dir/.claude-plugin/plugin.json"
  if ! git cat-file -e "$base:$manifest" 2>/dev/null; then
    echo "[$(date -u +%FT%TZ)] $dir is new at $(version_at "$head" "$manifest")"
    continue
  fi
  if git diff --quiet "$base" "$head" -- "$dir" ":(exclude)$dir/tests"; then
    echo "[$(date -u +%FT%TZ)] $dir is unchanged outside its tests: no new version needed"
    continue
  fi
  before=$(version_at "$base" "$manifest"); after=$(version_at "$head" "$manifest")
  if [ "$before" = "$after" ]; then
    echo "[$(date -u +%FT%TZ)] $dir changed but its version is still $after: raise \"version\" in $manifest" >&2
    failed=1
  else
    echo "[$(date -u +%FT%TZ)] $dir version $before -> $after"
  fi
done
exit "$failed"

#!/bin/bash
# Fails when a change to a plugin does not raise that plugin's version above main's. Each merged plugin change is a release, and the
# installed copies update themselves only to a newer version (see the auto-update section of docs/product-plan.md).
# A test-only change is not a release: installed copies run no tests, so each plugin's tests folder is left out.
# Every folder under plugins/ is checked; a plugin new at the head has nothing to compare.
# Usage: scripts/check-version.sh <base commit> <head commit>
set -euo pipefail
base="$1"; head="$2"
# newer <a> <b>: exit 0 when version a is above version b, compared by number; a version that is not x.y.z is never newer.
newer() { node -e 'const p=v=>(/^(\d+)\.(\d+)\.(\d+)$/.exec(v)||process.exit(1)).slice(1).map(Number);const a=p(process.argv[1]),b=p(process.argv[2]);const i=a.findIndex((n,k)=>n!==b[k]);process.exit(i>=0&&a[i]>b[i]?0:1)' "$1" "$2"; }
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
  elif ! newer "$after" "$before"; then
    echo "[$(date -u +%FT%TZ)] $dir version $after is not newer than $before: raise \"version\" in $manifest above it" >&2
    failed=1
  else
    echo "[$(date -u +%FT%TZ)] $dir version $before -> $after"
  fi
done
exit "$failed"

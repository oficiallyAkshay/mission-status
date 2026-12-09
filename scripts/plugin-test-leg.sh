#!/bin/bash
# Runs only the named test files of a plugin. `claude plugin test` runs every test file under a folder, so each plugin
# named is copied to a temporary folder with its other test files removed, and the engine tests that copy.
# usage: bash scripts/plugin-test-leg.sh plugins/<name>/tests/<file>.test.tsx ...
# Exits non-zero when a named file is missing, is not a plugin test file, or a test fails. CLAUDE_BIN: the engine.
ROOT="$(cd "$(dirname "$0")/.." && pwd)" || exit 2
[ "$#" -gt 0 ] || { echo "usage: $0 plugins/<name>/tests/<file>.test.tsx ..." >&2; exit 2; }
WORK="$(mktemp -d)" || exit 2
trap 'rm -rf "$WORK"' EXIT
PLUGINS=()
for file in "$@"; do
  case "$file" in
    plugins/*/*.test.ts | plugins/*/*.test.tsx) ;;
    *) echo "not a plugin test file: $file" >&2; exit 2 ;;
  esac
  [ -f "$ROOT/$file" ] || { echo "no such test file: $file" >&2; exit 2; }
  plugin="${file#plugins/}"; plugin="${plugin%%/*}"
  [ -d "$WORK/$plugin" ] || { cp -R "$ROOT/plugins/$plugin" "$WORK/$plugin" || exit 2; PLUGINS+=("$plugin"); }
done
for plugin in "${PLUGINS[@]}"; do
  # Remove each test file of this plugin that is not named.
  while IFS= read -r -d '' copy; do
    keep=0
    for file in "$@"; do [ "$copy" = "$WORK/${file#plugins/}" ] && keep=1; done
    [ "$keep" = 1 ] || rm "$copy"
  done < <(find "$WORK/$plugin" \( -name '*.test.ts' -o -name '*.test.tsx' \) -print0)
  echo "testing $plugin: $(cd "$WORK/$plugin" && find . \( -name '*.test.ts' -o -name '*.test.tsx' \) | sort | tr '\n' ' ')"
  "${CLAUDE_BIN:-claude}" plugin test "$WORK/$plugin" || exit 1
done

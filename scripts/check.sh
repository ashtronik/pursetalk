#!/bin/bash
# Every check that has to pass before a merge. Same command on a laptop, in CI and in cloud sessions.
# List every folder that has a package.json.
DIRS="."
# A missing check is a failure. The only way round it is a line in scripts/check-exceptions.txt that Ash approved:
#   app-smoke | why this project can't have it | approved by Ash 2026-12-29
cd "$(dirname "$0")/.." || exit 1
export CI=1
LOG="$(mktemp -d)"; trap 'rm -rf "$LOG"' EXIT
FAILED=""; PASSED=0; LATER=""
run() { # name, folder, command...
  local n="$1" d="$2"; shift 2
  (cd "$d" && "$@") >"$LOG/$n" 2>&1; echo $? >"$LOG/$n.code"
}
script() { # folder key, folder, npm script
  local why
  if (cd "$2" && node -e 'process.exit(require("./package.json").scripts?.[process.argv[1]] ? 0 : 1)' "$3") 2>/dev/null; then run "$1-$3" "$2" npm run "$3"; return; fi
  why="$(grep -E "^$1-$3 *\|.*[^ |].*\| *approved by Ash 20[0-9]{2}-[0-9]{2}-[0-9]{2}" scripts/check-exceptions.txt 2>/dev/null | head -n 1)"
  if [ -n "$why" ]; then echo "EXCEPTION $why"; return; fi
  echo "This project has no \"$3\" script in $2/package.json. Add the check." >"$LOG/$1-$3"; echo 1 >"$LOG/$1-$3.code"
}
report() {
  local c n
  for c in "$LOG"/*.code; do
    [ -e "$c" ] || continue
    n="$(basename "$c" .code)"
    if [ "$(cat "$c")" = 0 ]; then echo "PASS $n"; PASSED=$((PASSED + 1)); else echo "FAIL $n"; tail -n 40 "$LOG/$n"; FAILED="$FAILED $n"; fi
    rm -f "$c"
  done
}
for d in $DIRS; do
  k="$(echo "$d" | tr '/' '-')"; [ "$k" = . ] && k=app
  # A project with no packages has nothing to install; one with packages must have a lock file, or npm ci fails here.
  if [ ! -d "$d/node_modules" ] && { [ -f "$d/package-lock.json" ] || grep -qi 'dependencies"' "$d/package.json"; }; then run "$k-install" "$d" npm ci --no-audit --no-fund; report; fi
  for s in lint typecheck test; do script "$k" "$d" "$s" & done; wait; report
  script "$k" "$d" build; report
  script "$k" "$d" smoke; report # opens the built site and visits its pages
  # Compares the pages with the data. Not required yet: it says so when it is missing, and counts once a project has it.
  if grep -q '"data"' "$d/package.json" 2>/dev/null; then
    if [ -n "${GITHUB_ACTIONS:-}${PHONE:-}" ]; then script "$k" "$d" data; report; else LATER="$LATER $k-data"; fi
  else echo "NOT TESTED $k-data: nothing compares this project's pages with its data (scripts/page-data.mjs)"; fi
  # Taps everything at phone sizes. Runs on GitHub, or here with PHONE=1, to keep the laptop free.
  if [ -n "${GITHUB_ACTIONS:-}${PHONE:-}" ] || ! grep -q '"phone"' "$d/package.json" 2>/dev/null; then script "$k" "$d" phone; report; else LATER="$LATER $k-phone"; fi
done
[ -z "$FAILED" ] && [ "$PASSED" = 0 ] && FAILED=" nothing-was-checked"
[ -z "$FAILED" ] || { echo "Failed:$FAILED"; exit 1; }
if [ -n "$LATER" ]; then echo "Passed on this computer. NOT TESTED yet:$LATER (runs on GitHub; PHONE=1 runs it here)"; else echo "All checks passed"; fi

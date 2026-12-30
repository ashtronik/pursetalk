#!/bin/bash
# The phone test on every page, in five parts at once, each with its own copy of the app. One run after the other takes far longer.
cd "$(dirname "$0")/.." || exit 1
GROUPS_OF_PAGES="/,/setup,/setup/bills,/privacy /home,/savings /talk /plan,/activity /bills,/settings"
# Every page the server knows must be in a group, and nothing else: a new page can't be left out unnoticed.
node --input-type=module -e '
  import { PATHS } from "./shared/paths.ts";
  const listed = process.argv[1].split(/[ ,]/), missing = PATHS.filter((p) => !listed.includes(p)), unknown = listed.filter((p) => !PATHS.includes(p));
  if (missing.length || unknown.length || new Set(listed).size !== listed.length) { console.error("FAULT scripts/phone.sh: pages not tested: " + (missing.join(", ") || "none") + "; not a page, or listed twice: " + (unknown.join(", ") || "see the list")); process.exit(1); }
' "$GROUPS_OF_PAGES" || exit 1
LOG="$(mktemp -d)"; trap 'rm -rf "$LOG"' EXIT
port=4171; pids=()
for pages in $GROUPS_OF_PAGES; do
  count=$(echo "$pages" | tr ',' '
' | wc -l | tr -d ' ')
  node scripts/phone-taps.mjs "http://localhost:$port" --serve "PORT=$port FRESH=1 node scripts/practice.ts" --pages "$pages" --max "$count" --parallel 1 "$@" >"$LOG/$port" 2>&1 &
  pids+=($!); port=$((port + 1))
done
failed=0
for p in "${pids[@]}"; do wait "$p" || failed=1; done
grep -hv "more pages were found but not visited" "$LOG"/*
exit $failed

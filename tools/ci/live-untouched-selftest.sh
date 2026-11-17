#!/usr/bin/env bash
# tools/ci/live-untouched-selftest.sh - proves tools/stage/live-untouched.sh can FAIL (Phase 0a review fix). RUNS ON THE HOST ONLY.
# Builds a throwaway tree under ~/platform/scratch, points the gate at it through its test knobs and applies the changes the gate has to
# catch: a new file, a chmod (ctime only), an rsync -a style write that keeps the old mtime, a content change with the old mtime
# restored, a deleted file, a changed and an added dist file, an allow-listed change. Nothing outside the scratch tree is touched;
# no live tree is read except by the normal gate invocation at the end (read-only).
HERE=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
STAGE=$(cd "$HERE/../stage" 2>/dev/null && pwd || echo "$HOME/platform/tools/stage")
SCRIPT=live-untouched-selftest
. "$STAGE/lib.sh"
S=$(mktemp -d "$PLATFORM/scratch/lu-selftest.XXXXXX")
trap 'rm -rf -- "$S"' EXIT
FAIL=0
ok()  { echo "ok:   $*"; }
bad() { echo "FAIL: $*"; FAIL=1; }

fresh() { # a new scratch tree + baseline + marker
  rm -rf "$S/tree" "$S/base" "$S/marker" "$S/allow"
  mkdir -p "$S/tree/src/a" "$S/tree/dist/x" "$S/tree/node_modules/m" "$S/base/src-sha256"
  echo one > "$S/tree/src/a/one.txt"; echo two > "$S/tree/src/two.txt"; echo three > "$S/tree/top.txt"
  echo d1 > "$S/tree/dist/x/d1.js"; echo d2 > "$S/tree/dist/d2.js"; echo nm > "$S/tree/node_modules/m/i.js"
  ( cd "$S/tree" && find . -type f -not -path './dist/*' -not -path './node_modules/*' | sed 's|^\./||' | sort | xargs sha256sum ) > "$S/base/src-sha256/tree.txt"
  ( cd "$S/tree/dist" && find . -type f | sort | xargs sha256sum ) > "$S/base/dist.sha256"
  sleep 1; touch "$S/marker"; sleep 1
}
gate() { # extra args; output to $S/out; returns the gate's exit code
  LIVE_UNTOUCHED_ROOTS="$S/tree" LIVE_UNTOUCHED_BASELINE="$S/base" LIVE_UNTOUCHED_DIST_ROOT="$S/tree/dist" \
  LIVE_UNTOUCHED_DIST_MANIFEST="$S/base/dist.sha256" PHASE0_MARKER="$S/marker" LIVE_ALLOW_FILE="$S/allow" \
    bash "$STAGE/live-untouched.sh" --marker "$S/marker" "$@" > "$S/out" 2>&1
}
expect_fail() { # description, path fragment that must be listed
  if gate; then bad "$1: gate passed but must fail"; else grep -q -- "$2" "$S/out" && ok "$1: flagged ($2)" || { bad "$1: failed but did not name $2"; sed 's/^/     /' "$S/out"; }; fi
}

fresh; gate && ok "clean tree passes" || { bad "clean tree failed"; sed 's/^/     /' "$S/out"; }

fresh; echo new > "$S/tree/src/added.txt";                                  expect_fail "added file" "src/added.txt"
fresh; chmod 600 "$S/tree/top.txt";                                         expect_fail "chmod only (ctime)" "top.txt"
fresh; cp -p "$S/tree/src/two.txt" "$S/keep.mtime"; echo changed > "$S/tree/src/two.txt"; touch -r "$S/keep.mtime" "$S/tree/src/two.txt"
                                                                            expect_fail "content change, old mtime restored" "src/two.txt"
fresh; mkdir "$S/rs"; echo viarsync > "$S/rs/top.txt"; touch -d '2020-01-01' "$S/rs/top.txt"; rsync -a "$S/rs/top.txt" "$S/tree/top.txt"
                                                                            expect_fail "rsync -a write (source mtime kept)" "top.txt"
fresh; rm "$S/tree/src/a/one.txt";                                          expect_fail "deleted file" "src/a/one.txt"
fresh; rm "$S/tree/src/a/one.txt"; gate; grep -qE '^    d .*src/a ' "$S/out" && ok "deletion also shows its directory" || bad "deleted file's directory not listed"
fresh; echo x >> "$S/tree/dist/d2.js";                                      expect_fail "dist file changed" "dist/d2.js"
fresh; echo x > "$S/tree/dist/x/new.js";                                    expect_fail "dist file added" "dist/x/new.js"
fresh; mkdir "$S/tree/src/newdir";                                          expect_fail "new directory" "src/newdir"
fresh; echo n > "$S/tree/node_modules/m/j.js"; gate && ok "node_modules noise is ignored" || bad "node_modules change failed the gate"

echo "-- allow list"
fresh; echo changed > "$S/tree/src/two.txt"; echo "$S/tree/src/two.txt" > "$S/allow"
if gate; then ok "an allow-listed file change passes"; else bad "allow-listed change still failed"; sed 's/^/     /' "$S/out"; fi
grep -q '^  allowed:' "$S/out" && ok "allowed path reported separately" || bad "allowed path not reported"
fresh; echo changed > "$S/tree/src/two.txt"; echo more > "$S/tree/top.txt"; echo "$S/tree/src/two.txt" > "$S/allow"
expect_fail "an allow-listed change does not excuse another path" "top.txt"
fresh; echo changed > "$S/tree/dist/d2.js"; echo new > "$S/tree/dist/x/n.js"; echo "$S/tree/dist/" > "$S/allow"
if gate; then ok "a prefix entry (dist/) allows everything under it"; else bad "prefix allow failed"; sed 's/^/     /' "$S/out"; fi

echo "-- the real gate, read only"
bash "$STAGE/live-untouched.sh" > "$S/real.out" 2>&1; rc=$?
sed 's/^/   /' "$S/real.out"
echo "   (real gate exit code $rc: informational here; the verdict of the real gate is the live-untouched package)"
[ "$FAIL" = 0 ] && echo "RESULT: live-untouched self-test PASS" || echo "RESULT: live-untouched self-test FAIL"
exit $FAIL

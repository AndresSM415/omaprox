#!/usr/bin/env bash
# Qt's own parser over every QML file that ships. It fails on what would keep the
# panel from loading, which qmllint calls a warning, [syntax]. The other warnings
# are left out: it cannot see Quickshell's types and has one for nearly every
# line. The names are check-qml.mjs's job.
#
# OMARCHY_PATH is where Omarchy is installed, for its shell's modules.
set -uo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.." || exit 2

# Qt 6's own, by its full path first: `qmllint` can be Qt 5's.
LINT=/usr/lib/qt6/bin/qmllint
[[ -x $LINT ]] || LINT=$(command -v qmllint6) || { echo "qmllint is missing: it comes with qt6-declarative" >&2; exit 2; }

mapfile -t FILES < <(find . \( -name node_modules -o -name .git -o -name .claude -o -path ./dev -o -path ./docs \) -prune -o -name '*.qml' -print | sort)
((${#FILES[@]} > 0)) || { echo "no QML files found" >&2; exit 2; }

OUT=$("$LINT" -I "${OMARCHY_PATH:-/usr/share/omarchy}/shell" "${FILES[@]}" 2>&1)
CODE=$?
if grep -A3 -E '^Error|\[syntax' <<<"$OUT"; then exit 1; fi
((CODE == 0)) || { tail -5 <<<"$OUT"; echo "qmllint failed (exit $CODE)" >&2; exit 1; }
echo "✓ ${#FILES[@]} QML files parse"

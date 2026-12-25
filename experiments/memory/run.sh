#!/usr/bin/env bash
set -euo pipefail
umask 077
here=$(cd "$(dirname "$0")" && pwd -P)
root=$(realpath -m "${RILL_HOME:-$HOME/.local/share/rill-memory-trial}")
knowledge=$(realpath -m "${RILL_KNOWLEDGE:-$root/library}")
db=$(realpath -m "${RILL_DB:-$root/memory.sqlite}")
mkdir -p "$root"/{data,work,config,sessions} "$(dirname "$db")"
if [[ -z ${RILL_KNOWLEDGE:-} ]]; then mkdir -p "$knowledge"; fi
[[ -d $knowledge ]] || { echo "Missing knowledge directory" >&2; exit 1; }
pi_bin=$(command -v pi)
cd "$root/work"
isolated=(env -i PATH="$PATH" HOME="$root" TERM="${TERM:-xterm}" LANG="${LANG:-C.UTF-8}"
  RILL_TRIAL_DIR="$root" RILL_DB="$db" RILL_KNOWLEDGE="$knowledge"
  PI_CODING_AGENT_DIR="$root/config" PI_OFFLINE=1)
if [[ ${1:-} == rebuild ]]; then exec "${isolated[@]}" node "$here/rebuild.ts"; fi
exec "${isolated[@]}" "$pi_bin" --offline --no-approve --no-mcp --no-builtin-tools \
  --no-context-files --no-extensions --no-skills --no-themes --no-prompt-templates \
  --session-dir "$root/sessions" --agent-dir "$root/config" -e "$here/extension.ts" "$@"

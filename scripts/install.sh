#!/usr/bin/env bash
# Install dsh-local-memory into the DSH web profile.
#
# What it does:
#   1. Creates local node_modules links for @deepseek-ai/dsh-tools and
#      @deepseek-ai/dsh-llm, so the standalone project can resolve the same
#      packages that the DSH profile already uses.
#   2. Points $DSH_HOME/profiles/web/cordis.patch.yml's local-memory plugin at
#      this project's src/index.mjs (replacing the old profile-local copy).
#
# After running it, restart DSH and open a NEW session for the plugin/tool to
# take effect.

set -euo pipefail

PROJECT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
DSH_HOME="${DSH_HOME:-$HOME/.dsh}"
PROFILE_DIR="$DSH_HOME/profiles/web"
CORDIS_PATCH="$PROFILE_DIR/cordis.patch.yml"
PLUGIN_PATH="$PROJECT_DIR/src/index.mjs"

HARNESS_DIR="$HOME/deepseek-harness"
DSH_TOOLS_SRC="$HARNESS_DIR/packages/core/tools"
DSH_LLM_SRC="$HARNESS_DIR/packages/llm/llm"

echo "[dsh-local-memory] Installing from $PROJECT_DIR"
echo "[dsh-local-memory] DSH profile: $PROFILE_DIR"

if [ ! -d "$PROFILE_DIR" ]; then
  echo "error: DSH web profile directory not found: $PROFILE_DIR" >&2
  exit 1
fi
if [ ! -f "$CORDIS_PATCH" ]; then
  echo "error: cordis.patch.yml not found: $CORDIS_PATCH" >&2
  exit 1
fi

# 1. Local node_modules links for standalone module resolution.
mkdir -p "$PROJECT_DIR/node_modules/@deepseek-ai"
if [ ! -d "$DSH_TOOLS_SRC" ]; then
  echo "error: @deepseek-ai/dsh-tools source not found: $DSH_TOOLS_SRC" >&2
  exit 1
fi
if [ ! -d "$DSH_LLM_SRC" ]; then
  echo "error: @deepseek-ai/dsh-llm source not found: $DSH_LLM_SRC" >&2
  exit 1
fi
ln -sfn "$DSH_TOOLS_SRC" "$PROJECT_DIR/node_modules/@deepseek-ai/dsh-tools"
ln -sfn "$DSH_LLM_SRC" "$PROJECT_DIR/node_modules/@deepseek-ai/dsh-llm"
echo "[dsh-local-memory] node_modules links ready"

# 2. Point the profile's local-memory entry at this project.
cp "$CORDIS_PATCH" "$CORDIS_PATCH.bak-dsh-local-memory"
python3 - "$CORDIS_PATCH" "$PLUGIN_PATH" <<'PY'
import sys

patch_path, plugin_path = sys.argv[1], sys.argv[2]
with open(patch_path, encoding='utf-8') as f:
    lines = f.readlines()

local_memory_index = None
for i, line in enumerate(lines):
    if line.strip() == '- id: local-memory':
        local_memory_index = i
        break

if local_memory_index is None:
    print('error: could not find "- id: local-memory" in cordis.patch.yml', file=sys.stderr)
    print('Add this insert manually and rerun install:', file=sys.stderr)
    print(f'  - id: local-memory\n    name: \'{plugin_path}\'', file=sys.stderr)
    sys.exit(1)

name_index = None
for j in range(local_memory_index + 1, len(lines)):
    stripped = lines[j].strip()
    if stripped.startswith('name:'):
        name_index = j
        break
    if stripped.startswith('- id:') or stripped.startswith('#'):
        break

if name_index is None:
    print('error: could not find a name: line after "- id: local-memory"', file=sys.stderr)
    sys.exit(1)

indent = lines[name_index][:len(lines[name_index]) - len(lines[name_index].lstrip())]
lines[name_index] = f"{indent}name: '{plugin_path}'\n"

with open(patch_path, 'w', encoding='utf-8') as f:
    f.writelines(lines)

print(f'[dsh-local-memory] cordis.patch.yml now points local-memory at: {plugin_path}')
PY

echo
echo "Install complete."
echo "Restart DSH, then open a new session. Existing sessions will not see memory_search."

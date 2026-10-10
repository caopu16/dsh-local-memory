# Usage

Requires DSH 0.2.x (alpha line): `>=0.2.1-alpha.0 <0.3.0`. For what changed
from 0.1.x, see [migration-0.2.md](migration-0.2.md).

## Install / update

### Official DSH plugin install (recommended)

```bash
dsh plugin --profile web add github:caopu16/dsh-local-memory
# or from the harness source tree:
# pnpm dsh plugin --profile web add github:caopu16/dsh-local-memory
```

The package declares `dsh.bundle.patch` and ships committed `lib/` build
output, so the git install does not run a prepare/build script.

### Local development install

```bash
cd ~/dsh-local-memory
bash scripts/install.sh
```

The script rewrites the `local-memory` entry in
`~/.dsh/profiles/web/cordis.patch.yml` to point at this project. After any
plugin source change, rerun the script (or just edit the path once and keep
the project in place). Restart DSH and open a new session.

## Verify installation

```bash
cd ~/dsh-local-memory
npm run smoke
```

The smoke test loads the plugin with a 0.2.x-shaped fake context, registers
`memory_search`, drives one turn through the session projection, and searches a
real memory directory (override with `MEMORY_PROJECT`).

## Manual profile entry

If you are not using the official bundle install, add it manually to
`~/.dsh/profiles/web/cordis.patch.yml`:

```yaml
- insert:
    - id: local-memory
      name: 'dsh-local-memory'
```

Then restart DSH.

## Configuring the plugin

Example `cordis.patch.yml` entry with overrides:

```yaml
- id: local-memory
  name: 'dsh-local-memory'
  config:
    injectDays: 3
    searchMaxResults: 10
    searchMaxLinesPerResult: 8
```

All options are listed in `README.md`.

## memory_search

The tool is exposed to the model automatically. Example model call:

```
memory_search(query: "V22 flyway", top_k: 5)
```

Arguments:

| arg | type | required | description |
| --- | --- | --- | --- |
| `query` | string | yes | keywords or short phrase |
| `top_k` | number | no | number of blocks to return (default 5, max `searchMaxResults`) |

Returned text includes the daily file, `### HH:MM` heading, score, and up to
`searchMaxLinesPerResult` body lines.

## Troubleshooting

### `memory_search` not visible in session

- Plugins load at DSH startup; restart DSH and open a **new** session.
- Confirm `~/.dsh/profiles/web/cordis.patch.yml` points at
  `~/dsh-local-memory/src/index.mjs`.
- Confirm `node_modules/@deepseek-ai/dsh-tools` and `dsh-llm` symlinks exist
  after `scripts/install.sh`.

### Memory stops being captured after a DSH upgrade

Check the installed plugin version against the harness version. Plugin 0.1.x on
DSH 0.2.x captures nothing: it reads the removed `session.events` getter and
silently bails. Upgrade to 0.2.0+ (`dsh plugin --profile web add
github:caopu16/dsh-local-memory`), restart DSH, and open a new session.

### Summarization falls back to raw transcript

- The plugin never drops memory. If `ctx.llm` route resolution fails, it writes
  a `Memory summary unavailable` note plus a truncated raw transcript.
- Set explicit `provider` / `model` in the plugin config to bypass route
  autodetection.

### Memory files are missing

- Memory is stored per project under `<project>/.memsearch/memory/`.
- The injected block only contains the most recent `injectDays` files; older
  files are still searchable with `memory_search`.

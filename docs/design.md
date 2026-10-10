# Design

## Goals

- Provide cross-session memory for DSH without native/vector dependencies.
- Keep storage compatible with the opencode memsearch plugin so both agents can
  read and append to the same daily markdown files.
- Let the model proactively recall older memory with a lightweight tool.

## Non-goals

- Semantic / vector search. The machine cannot run numpy-based embeddings, and
  the existing vector path was never functional here.
- Editing core DSH packages. Everything lives in this standalone plugin project
  and the user-level DSH profile patch.
- Reading arbitrary session history synchronously. DSH 0.2 deprecated that
  access; the per-turn transcript comes from a projection instead. See
  [migration-0.2.md](migration-0.2.md).

## Data flow

```
every committed event
  └─ projection.mjs: fold the open turn's transcript (framework-driven)

turn/end
  └─ capture.mjs: renderTurn (reads the projection, NOT session.events)
       -> summarizeTurn (ctx.llm) -> writeCapture
       -> <project>/.memsearch/memory/YYYY-MM-DD.md

agent/pre-step (step 1)
  └─ inject.mjs: recentMemories (last N daily files)
       -> 'local-memory' snapshot message appended to the turn

memory_search tool
  └─ search.mjs: read all daily files -> split by ### headings
       -> substring scoring -> top_k formatted text
```

## Storage format

Daily file:

```markdown
# 2026-08-26

## Session 08:49

### 08:49
<!-- session:ses_xxx turn:3 db:session:ses_xxx -->
- User ...
- Assistant ...
```

- `### HH:MM` starts one captured turn block.
- The anchor makes capture idempotent and records the originating session id so
  a future tool can trace back to it. The field is still named `db:` to stay
  byte-compatible with the opencode memsearch anchor format.
- The directory is resolved from the session project dir or `MEMSEARCH_DIR`.

## Search scoring

`memory_search` is deliberately simple:

1. Lowercase the query and the haystack.
2. Split the query on whitespace into terms; a Chinese phrase without spaces is
   one term.
3. For each `###` block, score = sum of substring hits per term + 2 × number of
   full-query substring hits.
4. Return the top `top_k` blocks sorted by score.

This is predictable, dependency-free, and sufficient for environment-fact
recall (db addresses, ports, file paths, error messages).

## Plugin registration

The plugin exports `name`, `inject`, and `apply` in Cordis function-plugin
style. `memory_search` is registered with `@deepseek-ai/dsh-tools`
`defineTool` + `ctx.tools.register`, the same mechanism used by built-in DSH
tool plugins such as `tool-fs-search` and `schedule`.

// dsh-local-memory — DSH local cross-session memory plugin.
//
// Why not @zilliz/memsearch-dsh: memsearch CLI depends on pymilvus → numpy, and
// this machine's CPU only has cx16/sse4_2 (below the x86-64-v2 baseline), so
// numpy imports crash. The practical parts of the original plugin were capture
// to markdown + injecting recent md into the prompt. This project implements
// those two plus a pure-JS memory_search tool, with zero native dependencies.
//
// Memory files are shared with the opencode memsearch plugin:
//   <project>/.memsearch/memory/YYYY-MM-DD.md
// Anchor format is aligned:
//   <!-- session:... turn:... db:... -->
// Both sides can read each other's files without overwriting.
//
// Targets DSH 0.2.x (alpha line). Three 0.2 contract changes shape this file:
//   - the synchronous `session.events` getter is gone, so the finished-turn
//     transcript comes from a session projection (see projection.mjs);
//   - there is no shared `plugin` message-source kind, so injected memory
//     declares its own kind (SOURCE_KIND);
//   - `sessionPersistence.locate()` left the public surface, so anchors record
//     the session id instead of a log path.
//
// Installation:
//   dsh plugin --profile web add github:caopu16/dsh-local-memory
// or, for local development: bash scripts/install.sh

import { defineTool } from '@deepseek-ai/dsh-tools'
import { DEFAULTS, MARKER, PLUGIN_NAME, PROJECTION_KEY } from './constants.mjs'
import { definition as turnProjection } from './projection.mjs'
import { projectDirFor, memoryDirFor, sessionLogPath } from './util.mjs'
import {
  captureExists,
  renderTurn,
  summarizeTurn,
  writeCapture,
} from './capture.mjs'
import { recentMemories, createMemoryMessage } from './inject.mjs'
import { searchMemories, formatSearchResults } from './search.mjs'

export const name = PLUGIN_NAME

// llm for summarization, agents for resolving the summarizer route,
// sessionProjections for the folded per-turn transcript capture reads, tools
// for registering memory_search.
export const inject = ['llm', 'agents', 'sessionProjections', 'tools']

export function apply(ctx, config = {}) {
  const opts = { ...DEFAULTS, ...config }

  // The projection is the only sanctioned way to see a finished turn's
  // transcript in 0.2.x, so it must be registered before any capture runs.
  // Registration is an effect on this plugin's fiber: it unregisters with the
  // plugin, and the framework drives `apply` on every committed event.
  if (opts.captureEnabled) {
    ctx.sessionProjections.register(turnProjection)
  }

  // ---- on-demand recall: memory_search scans ALL daily files, not just the
  // recent injected window ----
  if (opts.searchEnabled) {
    const TEXT_OUTPUT = {
      schema: { type: 'string' },
      render: (_args, value) => [{ type: 'text', text: value }],
    }
    ctx.tools.register(defineTool({
      name: 'memory_search',
      description:
        'Search past conversation memories across all daily .memsearch/memory/YYYY-MM-DD.md files. '
        + 'Unlike the injected recent-memory block (only the recent-window days), this searches every '
        + 'historical file using pure keyword/substring scoring — no embeddings, no external services. '
        + 'Use it when the user asks about something that may predate the injected window, or when '
        + 'the injected memories mention only part of an older topic.',
      parameters: {
        query: {
          type: 'string',
          required: true,
          description: 'Search query — keywords or a short phrase to find in past memory entries.',
        },
        top_k: {
          type: 'number',
          description: 'Number of matching turn entries to return (default: 5, max: ' + opts.searchMaxResults + ').',
        },
      },
      output: TEXT_OUTPUT,
      execute(args, exec) {
        const session = exec?.agent?.session
        const projectDir = session ? projectDirFor(session) : process.cwd()
        const memoryDir = memoryDirFor(projectDir)
        const topK = Math.min(
          Math.max(1, Math.floor(args.top_k ?? 5)),
          opts.searchMaxResults,
        )
        const result = searchMemories(memoryDir, args.query, topK)
        return formatSearchResults(args.query, result, opts.searchMaxLinesPerResult)
      },
    }))
  }

  // ---- inject: at the first step of each turn, append recent memories ----
  if (opts.injectEnabled) {
    ctx.on('agent/pre-step', async ({ agent, step, signal }, next) => {
      const decision = await next()
      if (decision.kind === 'reject' || signal.aborted) return decision
      // Only the first step of a turn; later steps are the same tool loop.
      if (step !== 1) return decision
      try {
        const projectDir = projectDirFor(agent.session)
        const memoryDir = memoryDirFor(projectDir)
        const memories = recentMemories(memoryDir, opts.injectDays, opts.injectMaxLinesPerFile)
        if (!memories) return decision
        const text = [
          MARKER,
          '',
          'Memories from recent sessions in this project (auto-captured, may be stale —',
          'verify against the live repo before acting on a specific claim).',
          'These are only the last ' + opts.injectDays + ' day(s). If the topic may be older,',
          'call memory_search to search ALL historical daily memory files.',
          '',
          memories,
        ].join('\n')
        const memoryMessage = await createMemoryMessage(text)
        return { kind: 'enter', messages: [...decision.messages, memoryMessage] }
      } catch (error) {
        ctx.logger?.warn?.('[local-memory] inject failed: ' + error.message)
        return decision
      }
    }, { prepend: true })
  }

  // ---- capture: summarize each finished turn and append to the daily file ----
  if (!opts.captureEnabled) return

  // Serialize summarization: LLM calls are expensive and concurrent writes
  // would scramble daily-file ordering.
  let chain = Promise.resolve()
  const enqueue = (work) => {
    chain = chain.then(work).catch((error) => {
      ctx.logger?.warn?.('[local-memory] capture failed: ' + error.message)
    })
  }

  const processTurn = async (session, event, agent) => {
    const projectDir = projectDirFor(session)
    const memoryDir = memoryDirFor(projectDir)
    const turn = event.data?.turn
    const sessionId = session?.id
    if (!sessionId) return
    if (captureExists(memoryDir, sessionId, turn)) return

    const rendered = renderTurn(ctx, session, event, opts.captureMaxChars)
    if (!rendered) return
    if (rendered.userText.length < opts.minPromptLength) return

    let body = rendered.render
    if (opts.summarizeEnabled) {
      try {
        const summary = await summarizeTurn(ctx, opts, rendered.render, agent)
        if (summary) {
          body = summary
        } else {
          body = '- Memory summary unavailable: summarizer returned empty output.'
        }
      } catch (error) {
        // Never lose memory because summarization failed: fall back to raw
        // transcript (truncated) and note the reason.
        const reason = String(error.message).replace(/\s+/g, ' ').trim()
        body = [
          '- Memory summary unavailable: ' + reason,
          '',
          '<details><summary>raw transcript</summary>',
          '',
          rendered.render.slice(0, 4000),
          '',
          '</details>',
        ].join('\n')
      }
    }

    const dbPath = sessionLogPath(ctx, session)
    const file = writeCapture(memoryDir, body, sessionId, turn, dbPath)
    ctx.logger?.debug?.('[local-memory] captured turn ' + turn + ' -> ' + file)
  }

  ctx.on('session/event', (session, event) => {
    if (event?.type !== 'turn/end') return
    // session/event does not carry the agent; recover it from the registry for
    // the summarizer route, falling back to resolveRoute's full scan.
    let agent
    try {
      agent = (ctx.agents?.list?.() || []).find((a) => a?.session?.id === session?.id)
    } catch { /* resolveRoute will scan if needed */ }
    enqueue(() => processTurn(session, event, agent))
  })
}

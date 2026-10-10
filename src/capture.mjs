// Capture pipeline: render a finished turn, summarize it via ctx.llm, and
// append a markdown entry to <project>/.memsearch/memory/YYYY-MM-DD.md.

import { existsSync, mkdirSync, readdirSync, readFileSync, appendFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { DAILY_FILE_RE, PROJECTION_KEY, SOURCE_KIND, SUMMARIZE_SYSTEM } from './constants.mjs'
import { todayStr, hhmmStr } from './util.mjs'

/**
 * Read the finished turn for this `turn/end` from the session projection.
 *
 * DSH 0.2.x removed the synchronous `session.events` getter this used to scan,
 * and deprecated arbitrary synchronous history reads. The projection keeps the
 * folded transcript up to date as events commit, so capture reads maintained
 * state at the exact turn boundary instead of walking the log.
 */
export function renderTurn(ctx, session, turnEndEvent, maxChars) {
  const turn = turnEndEvent?.data?.turn
  if (typeof turn !== 'number') return null
  const state = ctx.sessionProjections?.stateOf?.(session, PROJECTION_KEY)
  const done = state?.done
  // `done` holds the turn the fold just closed; a mismatch means this event is
  // not the one the projection finished (replay, or a turn with no prompt).
  if (!done || done.turn !== turn) return null
  const render = done.render.slice(0, maxChars).trim()
  if (!render) return null
  return { render, userText: done.userText }
}

/** Whether this turn was already captured (anchor-based idempotency). */
export function captureExists(memoryDir, sessionId, turn) {
  let files
  try {
    files = readdirSync(memoryDir)
  } catch {
    return false
  }
  const anchor = '<!-- session:' + sessionId + ' turn:' + turn + ' '
  for (const file of files) {
    if (!DAILY_FILE_RE.test(file)) continue
    try {
      if (readFileSync(join(memoryDir, file), 'utf-8').includes(anchor)) return true
    } catch { /* unreadable file = treat as not captured; worst case one duplicate */ }
  }
  return false
}

/** Append one memory entry to today's daily file. */
export function writeCapture(memoryDir, body, sessionId, turn, dbPath) {
  mkdirSync(memoryDir, { recursive: true })
  const today = todayStr()
  const hhmm = hhmmStr()
  const file = join(memoryDir, today + '.md')
  if (!existsSync(file)) {
    writeFileSync(file, '# ' + today + '\n\n', 'utf-8')
  }
  const anchor = '<!-- session:' + sessionId + ' turn:' + turn + ' db:' + dbPath + ' -->'
  const entry = '### ' + hhmm + '\n' + anchor + '\n' + body.trim() + '\n\n'
  appendFileSync(file, entry, 'utf-8')
  return file
}

/**
 * Summarize a rendered turn with the in-process ctx.llm.
 * Avoids spawning `dsh --profile headless` per turn (not on PATH, too heavy).
 */
export async function summarizeTurn(ctx, opts, render, agent) {
  const dshLlm = await import('@deepseek-ai/dsh-llm')
  const { createUserMessage, BlockAssembler } = dshLlm

  const route = resolveRoute(ctx, opts, agent)
  if (!route) throw new Error('no LLM route available (set provider+model in plugin config)')

  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), opts.summarizeTimeoutMs)
  timer.unref?.()
  try {
    const messages = [createUserMessage({
      content: [{ type: 'text', text: 'Transcript:\n' + render }],
      source: { kind: SOURCE_KIND },
    })]
    const assembler = new BlockAssembler()
    for await (const chunk of ctx.llm.stream({
      provider: route.provider,
      model: route.model,
      messages,
      system: SUMMARIZE_SYSTEM,
      maxTokens: opts.summarizeMaxTokens,
      signal: controller.signal,
    })) {
      assembler.push(chunk)
    }
    const finish = assembler.finish
    if (finish?.kind === 'error' || finish?.kind === 'aborted') {
      throw new Error(finish.failure?.message || 'summarize stream failed')
    }
    const text = assembler.blocks()
      .filter((b) => b.type === 'text')
      .map((b) => b.text)
      .join('')
      .trim()
    return text || null
  } finally {
    clearTimeout(timer)
  }
}

/**
 * Resolve summarizer route:
 *   1. explicit plugin config provider+model
 *   2. active agent's own options (same model as conversation)
 */
export function resolveRoute(ctx, opts, preferredAgent) {
  if (opts.provider && opts.model) return { provider: opts.provider, model: opts.model }

  const fromAgent = (agent) => {
    const provider = agent?.options?.provider
    const model = agent?.options?.model
    if (typeof provider === 'string' && provider.length > 0
      && typeof model === 'string' && model.length > 0) {
      return { provider, model }
    }
    return null
  }

  const preferred = fromAgent(preferredAgent)
  if (preferred) return preferred

  try {
    for (const agent of ctx.agents?.list?.() || []) {
      const route = fromAgent(agent)
      if (route) return route
    }
  } catch { /* no registry access; caller handles null */ }
  return null
}

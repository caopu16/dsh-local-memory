// Session projection: fold each turn's transcript from committed events.
//
// Why this exists: DSH 0.2.x removed the synchronous `session.events` getter
// that capture used to read a finished turn. Arbitrary synchronous history
// reads are deprecated (`eventAt`/`snapshotEvents`/`ownEvents`) because the
// runtime intends to stop keeping the whole log resident. The sanctioned
// replacement is a projection: a pure fold the framework drives over every
// committed event, so capture reads already-maintained state instead of
// scanning history.

import { PROJECTION_KEY, PROJECTION_STATE_VERSION } from './constants.mjs'
import { textFromContent } from './util.mjs'

/** Empty fold state: no open turn, no finished turn awaiting capture. */
export function initialState() {
  return { open: null, done: null }
}

/**
 * Minimal structural validator standing in for a Zod schema.
 *
 * The registry only ever calls `stateSchema.parse(value)` on a persisted
 * cache row, and discards the row when it throws. Hand-rolling that one
 * method keeps the plugin dependency-free instead of pulling in zod just to
 * describe a two-field object.
 */
export const stateSchema = {
  parse(value) {
    if (value === null || typeof value !== 'object') {
      throw new TypeError('local-memory projection state must be an object')
    }
    const { open, done } = value
    if (open !== null && !isTurnBuffer(open)) {
      throw new TypeError('local-memory projection state has an invalid open turn')
    }
    if (done !== null && !isFinishedTurn(done)) {
      throw new TypeError('local-memory projection state has an invalid finished turn')
    }
    return {
      open: open === null ? null : normalizeBuffer(open),
      done: done === null ? null : done,
    }
  },
}

function isTurnBuffer(value) {
  return typeof value === 'object' && value !== null
    && typeof value.turn === 'number'
    && typeof value.userText === 'string'
    && Array.isArray(value.lines)
    && typeof value.tools === 'object' && value.tools !== null
}

function isFinishedTurn(value) {
  return typeof value === 'object' && value !== null
    && typeof value.turn === 'number'
    && typeof value.userText === 'string'
    && typeof value.render === 'string'
}

function normalizeBuffer(buffer) {
  return {
    turn: buffer.turn,
    userText: buffer.userText,
    lines: buffer.lines.filter((line) => typeof line === 'string'),
    tools: buffer.tools,
  }
}

/**
 * Render one folded turn as plain text.
 * Keeps [User]/[Assistant] text plus a compact tool-name count — not tool
 * arguments or results, which are noisy and recoverable from the session log.
 */
export function renderBuffer(buffer) {
  const lines = ['=== Turn ' + buffer.turn + ' ===', ...buffer.lines]
  const names = Object.keys(buffer.tools)
  if (names.length > 0) {
    const summary = names
      .map((toolName) => ({ toolName, count: buffer.tools[toolName] }))
      .sort((a, b) => b.count - a.count)
      .map(({ toolName, count }) => (count > 1 ? toolName + '\u00d7' + count : toolName))
      .join(', ')
    lines.push('', '[Tools]: ' + summary)
  }
  return lines.join('\n').trim()
}

/**
 * Pure transition driven by the framework on every committed event.
 * Returns the SAME state reference for events this plugin does not care
 * about — an unchanged reference produces zero downstream work, per the unit
 * contract.
 */
export function applyEvent(state, event) {
  if (event.type === 'turn/start') {
    return { open: { turn: event.data.turn, userText: '', lines: [], tools: {} }, done: state.done }
  }
  const open = state.open
  if (open === null) return state

  if (event.type === 'turn/end') {
    if (event.data.turn !== open.turn) return state
    if (open.userText.length === 0) return { open: null, done: state.done }
    return {
      open: null,
      done: { turn: open.turn, userText: open.userText, render: renderBuffer(open) },
    }
  }

  if (event.type === 'user/message') {
    // Only real human prompts. Every injected context (including this
    // plugin's own memory snapshot) carries a producer kind, so filtering on
    // 'user' keeps captured memory from feeding on itself.
    if (event.data.source?.kind !== 'user') return state
    const text = textFromContent(event.data.content)
    if (!text) return state
    return {
      open: {
        ...open,
        userText: open.userText || text,
        lines: [...open.lines, '', '[User]: ' + text],
      },
      done: state.done,
    }
  }

  if (event.type === 'assistant/message') {
    const text = textFromContent(event.data.message?.content)
    if (!text) return state
    return {
      open: { ...open, lines: [...open.lines, '', '[Assistant]: ' + text] },
      done: state.done,
    }
  }

  if (event.type === 'tool/call') {
    const toolName = event.data.name
    if (!toolName) return state
    const count = open.tools[toolName] ?? 0
    return {
      open: { ...open, tools: { ...open.tools, [toolName]: count + 1 } },
      done: state.done,
    }
  }

  return state
}

/** The projection unit registered with `ctx.sessionProjections`. */
export const definition = {
  key: PROJECTION_KEY,
  stateVersion: PROJECTION_STATE_VERSION,
  stateSchema,
  init: initialState,
  apply: applyEvent,
}

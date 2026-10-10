#!/usr/bin/env node
// Smoke test: load the plugin against a fake 0.2.x-shaped ctx, register
// memory_search, drive the projection through a turn, and search a real
// memory directory.

import { apply } from '../src/index.mjs'
import { PROJECTION_KEY } from '../src/constants.mjs'

const MEMORY_PROJECT = process.env.MEMORY_PROJECT || '/home/ubuntu/deepseek-harness'

const registered = []
const projections = new Map()
const states = new Map()

// Stand-in for ctx.sessionProjections: the real registry drives `apply` over
// every committed event and hands back maintained state via stateOf().
const sessionProjections = {
  register: (definition) => {
    projections.set(definition.key, definition)
    return () => projections.delete(definition.key)
  },
  stateOf: (session, key) => states.get(session)?.get(key),
}

function commit(session, event) {
  let perSession = states.get(session)
  if (perSession === undefined) {
    perSession = new Map()
    states.set(session, perSession)
  }
  for (const [key, definition] of projections) {
    const current = perSession.has(key)
      ? perSession.get(key)
      : definition.init(session.header, 0)
    perSession.set(key, definition.apply(current, event))
  }
}

const ctx = {
  tools: { register: (t) => { registered.push(t); return () => {} } },
  sessionProjections,
  on: () => () => {},
  logger: { warn: console.warn, debug: () => {} },
  agents: { list: () => [] },
}

const failures = []
const check = (label, ok) => {
  console.log((ok ? 'ok   ' : 'FAIL ') + label)
  if (!ok) failures.push(label)
}

apply(ctx, { captureEnabled: true, injectEnabled: false, searchEnabled: true })

check('projection registered under ' + PROJECTION_KEY, projections.has(PROJECTION_KEY))

const memorySearch = registered.find((t) => t.name === 'memory_search')
check('memory_search registered', Boolean(memorySearch))

// Drive one turn through the projection, exactly as the framework would.
const session = { id: 'ses_smoke', header: { id: 'ses_smoke', cwd: MEMORY_PROJECT } }
for (const event of [
  { type: 'turn/start', data: { turn: 1 } },
  { type: 'user/message', data: { source: { kind: 'user' }, content: [{ type: 'text', text: 'smoke prompt' }] } },
  { type: 'tool/call', data: { name: 'read' } },
  { type: 'assistant/message', data: { message: { content: [{ type: 'text', text: 'smoke reply' }] } } },
  { type: 'turn/end', data: { turn: 1 } },
]) commit(session, event)

const { renderTurn } = await import('../src/capture.mjs')
const rendered = renderTurn(ctx, session, { data: { turn: 1 } }, 24000)
check('renderTurn reads the folded turn', Boolean(rendered))
check('transcript keeps the prompt', Boolean(rendered) && rendered.render.includes('smoke prompt'))
check('transcript keeps the reply', Boolean(rendered) && rendered.render.includes('smoke reply'))

const { sessionLogPath } = await import('../src/util.mjs')
check('anchor records the session id', sessionLogPath(ctx, session) === 'session:ses_smoke')

if (memorySearch) {
  const result = await memorySearch.execute(
    { query: 'memory', top_k: 3 },
    { agent: { session } },
  )
  check('memory_search returns text', typeof result === 'string' && result.length > 0)
  console.log('\n--- memory_search output ---')
  console.log(result.slice(0, 600))
}

console.log()
if (failures.length > 0) {
  console.error('FAIL: ' + failures.length + ' check(s) failed: ' + failures.join('; '))
  process.exit(1)
}
console.log('PASS: smoke test completed')

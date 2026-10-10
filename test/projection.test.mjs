import { test } from 'node:test'
import assert from 'node:assert/strict'
import { applyEvent, initialState, stateSchema, definition } from '../src/projection.mjs'
import { PROJECTION_KEY } from '../src/constants.mjs'

/** Build the committed-event shape the framework drives `apply` with. */
function userMessage(text, kind = 'user') {
  return { type: 'user/message', data: { source: { kind }, content: [{ type: 'text', text }] } }
}

function assistantMessage(text) {
  return { type: 'assistant/message', data: { message: { content: [{ type: 'text', text }] } } }
}

function fold(events) {
  let state = initialState()
  for (const event of events) state = applyEvent(state, event)
  return state
}

test('folds a complete turn into a renderable transcript', () => {
  const state = fold([
    { type: 'turn/start', data: { turn: 1 } },
    userMessage('check the flyway migration'),
    { type: 'tool/call', data: { name: 'read' } },
    { type: 'tool/call', data: { name: 'read' } },
    { type: 'tool/call', data: { name: 'grep' } },
    assistantMessage('found the V22 mismatch'),
    { type: 'turn/end', data: { turn: 1 } },
  ])
  assert.equal(state.open, null)
  assert.equal(state.done.turn, 1)
  assert.equal(state.done.userText, 'check the flyway migration')
  assert.match(state.done.render, /=== Turn 1 ===/)
  assert.match(state.done.render, /\[User\]: check the flyway migration/)
  assert.match(state.done.render, /\[Assistant\]: found the V22 mismatch/)
  // Tool calls compress to one counted line, highest count first.
  assert.match(state.done.render, /\[Tools\]: read\u00d72, grep/)
})

test('ignores injected context so memory does not feed on itself', () => {
  const state = fold([
    { type: 'turn/start', data: { turn: 1 } },
    userMessage('injected memory block', 'local-memory'),
    { type: 'turn/end', data: { turn: 1 } },
  ])
  // No human prompt in the turn, so nothing is offered for capture.
  assert.equal(state.done, null)
})

test('returns the same state reference for unrelated events', () => {
  const started = fold([{ type: 'turn/start', data: { turn: 1 } }])
  const after = applyEvent(started, { type: 'step/start', data: { turn: 1, step: 1 } })
  assert.ok(Object.is(started, after), 'unchanged reference avoids downstream work')
})

test('ignores events before any turn opens', () => {
  const state = applyEvent(initialState(), assistantMessage('orphan'))
  assert.equal(state.open, null)
  assert.equal(state.done, null)
})

test('a turn/end for a different turn leaves the open turn alone', () => {
  const started = fold([{ type: 'turn/start', data: { turn: 2 } }, userMessage('hi there')])
  const after = applyEvent(started, { type: 'turn/end', data: { turn: 9 } })
  assert.ok(Object.is(started, after))
  assert.equal(after.open.turn, 2)
})

test('stateSchema round-trips a folded state and rejects malformed rows', () => {
  const state = fold([
    { type: 'turn/start', data: { turn: 1 } },
    userMessage('persist me please'),
    { type: 'turn/end', data: { turn: 1 } },
  ])
  // The registry only calls parse() on persisted cache rows.
  const parsed = stateSchema.parse(JSON.parse(JSON.stringify(state)))
  assert.deepEqual(parsed, state)
  assert.throws(() => stateSchema.parse(null), TypeError)
  assert.throws(() => stateSchema.parse({ open: { turn: 'x' }, done: null }), TypeError)
})

test('definition declares the registration contract', () => {
  assert.equal(definition.key, PROJECTION_KEY)
  assert.ok(Number.isSafeInteger(definition.stateVersion) && definition.stateVersion >= 0)
  assert.equal(typeof definition.init, 'function')
  assert.equal(typeof definition.apply, 'function')
})

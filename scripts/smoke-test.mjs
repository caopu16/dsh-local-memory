#!/usr/bin/env node
// Smoke test: load the plugin, register memory_search through a fake ctx, and
// execute it against the real jereh memory directory.

import { apply } from '../src/index.mjs'

const MEMORY_PROJECT = process.env.MEMORY_PROJECT || '/home/ubuntu/project/jereh'

const tools = []
const ctx = {
  tools: { register: (t) => { tools.push(t); return () => {} } },
  on: () => () => {},
  logger: { warn: () => {}, debug: () => {} },
  agents: { list: () => [] },
}

apply(ctx, { captureEnabled: false, injectEnabled: false, searchEnabled: true })

const memorySearch = tools.find((t) => t.name === 'memory_search')
if (!memorySearch) {
  console.error('FAIL: memory_search tool was not registered')
  process.exit(1)
}

const result = await memorySearch.execute(
  { query: 'flyway V22', top_k: 3 },
  { agent: { session: { header: { cwd: MEMORY_PROJECT } } } },
)

if (typeof result !== 'string' || result.length === 0) {
  console.error('FAIL: memory_search returned an empty/non-string result')
  process.exit(1)
}

console.log(result)
console.log('\nPASS: memory_search smoke test completed')

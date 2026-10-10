// Injection: read the N most recent daily files and build a compact snapshot
// message appended at the first step of each turn.

import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { DAILY_FILE_RE, PLUGIN_NAME, SOURCE_KIND } from './constants.mjs'

/**
 * Read the N most recent daily files, keeping headings and bullet lines.
 * Pure file read — no vector search; recent full-text recall is stable for
 * environment-fact memories (db addresses, ports, pitfalls).
 */
export function recentMemories(memoryDir, days, maxLinesPerFile) {
  let files
  try {
    files = readdirSync(memoryDir).filter((f) => DAILY_FILE_RE.test(f)).sort()
  } catch {
    return ''
  }
  if (files.length === 0) return ''
  const picked = files.slice(-days)

  const out = []
  for (const file of picked) {
    let content
    try {
      content = readFileSync(join(memoryDir, file), 'utf-8')
    } catch {
      continue
    }
    const kept = content
      .split('\n')
      .filter((l) => /^#{2,4}\s/.test(l) || l.startsWith('- '))
      .slice(0, maxLinesPerFile)
    if (kept.length > 0) {
      out.push('[' + file + ']', ...kept)
    }
  }
  if (out.length === 0) return ''
  return out.join('\n')
}

/**
 * Build a snapshot context message (does not occupy a real user slot).
 *
 * 0.2.x has no shared catch-all `plugin` source kind — each producer declares
 * its own — so this declares SOURCE_KIND. `form: 'snapshot'` still means a
 * later snapshot from this producer supersedes an earlier one, which is what
 * keeps re-injected memory from stacking up across turns.
 */
export async function createMemoryMessage(text) {
  const { createUserMessage } = await import('@deepseek-ai/dsh-llm')
  return createUserMessage({
    content: [{ type: 'text', text }],
    source: {
      kind: SOURCE_KIND,
      form: 'snapshot',
      sections: [{ name: PLUGIN_NAME, text }],
    },
  })
}

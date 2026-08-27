// Small shared helpers used by capture / inject / search.

import { join } from 'node:path'

/** Local date YYYY-MM-DD (local timezone so daily files follow human days). */
export function todayStr(now = new Date()) {
  const p = (n) => String(n).padStart(2, '0')
  return [now.getFullYear(), p(now.getMonth() + 1), p(now.getDate())].join('-')
}

/** Local time HH:MM. */
export function hhmmStr(now = new Date()) {
  const p = (n) => String(n).padStart(2, '0')
  return p(now.getHours()) + ':' + p(now.getMinutes())
}

/** The project directory for a session; long-running web sessions may differ from process.cwd(). */
export function projectDirFor(session) {
  return session?.header?.cwd || process.cwd()
}

/** Memory directory, same resolution rule as the opencode memsearch plugin. */
export function memoryDirFor(projectDir) {
  const base = process.env.MEMSEARCH_DIR
  return base ? join(base, 'memory') : join(projectDir, '.memsearch', 'memory')
}

/** Extract plain text from an array of content blocks. */
export function textFromContent(content) {
  return (Array.isArray(content) ? content : [])
    .filter((b) => b && b.type === 'text' && typeof b.text === 'string')
    .map((b) => b.text)
    .join('\n')
    .trim()
}

/** Original session log path for anchors; empty string when unavailable. */
export function sessionLogPath(ctx, session) {
  try {
    const loc = ctx.sessionPersistence?.locate?.(session?.header)
    if (loc && typeof loc.path === 'string') return loc.path
  } catch { /* optional capability; missing must not break capture */ }
  return ''
}

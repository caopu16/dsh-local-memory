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

/**
 * Session reference recorded in the anchor's `db:` field.
 *
 * DSH 0.2.x removed `SessionPersistence.locate()` from the public service
 * surface (the jsonl backend made it private, and its async replacement
 * `resolveCurrentLog` is backend-specific). The anchor only needs a stable
 * handle back to the originating session, so record the session id instead of
 * a filesystem path — it stays valid regardless of storage backend, and
 * `dsh session` can resolve it. Still called `db:` to keep the anchor format
 * byte-compatible with the opencode memsearch plugin.
 */
export function sessionLogPath(_ctx, session) {
  const id = session?.header?.id ?? session?.id
  return typeof id === 'string' ? 'session:' + id : ''
}

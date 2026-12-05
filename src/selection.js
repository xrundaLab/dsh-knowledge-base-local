/**
 * Per-session knowledge-base scope chosen in the composer toolbar.
 *
 * The client writes one Session's selected collections here; the agent tools
 * (kb_search / kb_list) and the system-prompt section read them back by the
 * same SessionId. State lives next to settings.json, never inside the corpus,
 * so switching the knowledge root keeps each conversation's scope.
 *
 * Nothing in this module is trusted input: the SessionId and collection names
 * arrive over /kb-api, so both are validated and bounded before they reach the
 * file or a prompt.
 */
import { dirname, join } from 'node:path'
import { readJson, settingsFilePath, writeJsonAtomic } from './util.js'

const FILE_VERSION = 1
const MAX_SESSIONS = 500
const MAX_COLLECTIONS = 64
const MAX_NAME_CHARS = 160
const MAX_SESSION_ID_CHARS = 200
const MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000
/** Session ids are UUIDs or similar opaque tokens; reject paths and controls. */
const SESSION_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]*$/

export function selectionFilePath() {
  return join(dirname(settingsFilePath()), 'sessions.json')
}

/** A SessionId safe to key state by, or '' when the value is not one. */
export function cleanSessionId(value) {
  const text = String(value ?? '').trim()
  if (text === '' || text.length > MAX_SESSION_ID_CHARS) return ''
  return SESSION_ID.test(text) ? text : ''
}

/** Trimmed, de-duplicated collection names; empty entries and junk are dropped. */
export function cleanCollections(value) {
  if (!Array.isArray(value)) return []
  const out = []
  const seen = new Set()
  for (const item of value) {
    if (typeof item !== 'string') continue
    const name = item.trim()
    if (name === '' || name.length > MAX_NAME_CHARS || seen.has(name)) continue
    seen.add(name)
    out.push(name)
    if (out.length >= MAX_COLLECTIONS) break
  }
  return out
}

function normalizeRecord(record) {
  const collections = cleanCollections(record?.collections)
  const updatedAt = String(record?.updatedAt ?? '')
  return { collections, updatedAt: Number.isFinite(Date.parse(updatedAt)) ? updatedAt : new Date(0).toISOString() }
}

/**
 * A small, write-serialized map of SessionId → collections.
 *
 * Reads are synchronous after `load()` so tool execution never awaits disk
 * mid-call; writes update memory first and persist through one promise chain.
 */
export class SessionScopes {
  constructor(filePath = selectionFilePath()) {
    this.filePath = filePath
    this.sessions = new Map()
    this.ready = null
    this.queue = Promise.resolve()
  }

  /** Read the file once; a missing or corrupt file means "no scopes yet". */
  async load() {
    if (this.ready !== null) return this.ready
    this.ready = (async () => {
      const raw = await readJson(this.filePath, null)
      const sessions = raw?.sessions && typeof raw.sessions === 'object' ? raw.sessions : {}
      for (const [sessionId, record] of Object.entries(sessions)) {
        const id = cleanSessionId(sessionId)
        if (id === '') continue
        this.sessions.set(id, normalizeRecord(record))
      }
      this.prune()
      return this
    })()
    return this.ready
  }

  /** Collections selected for one Session; [] means "all collections". */
  collectionsFor(sessionId) {
    const id = cleanSessionId(sessionId)
    if (id === '') return []
    return [...(this.sessions.get(id)?.collections ?? [])]
  }

  /** Whether this Session narrowed its retrieval scope. */
  hasScope(sessionId) {
    return this.collectionsFor(sessionId).length > 0
  }

  /**
   * Replace one Session's scope. An empty list removes the record so the
   * conversation falls back to "all collections" without leaving a stale row.
   * @returns the stored collections.
   */
  async set(sessionId, collections) {
    await this.load()
    const id = cleanSessionId(sessionId)
    if (id === '') throw new Error('invalid session id')
    const names = cleanCollections(collections)
    if (names.length === 0) this.sessions.delete(id)
    else this.sessions.set(id, { collections: names, updatedAt: new Date().toISOString() })
    this.prune()
    await this.persist()
    return names
  }

  /** Follow a collection rename in every Session's saved scope. */
  async renameCollection(from, to) {
    await this.load()
    const source = cleanCollections([from])[0]
    const target = cleanCollections([to])[0]
    if (source === undefined || target === undefined || source === target) return 0
    let changed = 0
    for (const record of this.sessions.values()) {
      if (!record.collections.includes(source)) continue
      record.collections = [...new Set(record.collections.map((name) => (name === source ? target : name)))]
      record.updatedAt = new Date().toISOString()
      changed++
    }
    if (changed > 0) await this.persist()
    return changed
  }

  /** Drop expired rows and keep only the most recently touched MAX_SESSIONS. */
  prune(now = Date.now()) {
    for (const [id, record] of this.sessions) {
      if (!Number.isFinite(Date.parse(record.updatedAt)) || now - Date.parse(record.updatedAt) > MAX_AGE_MS) {
        this.sessions.delete(id)
      }
    }
    if (this.sessions.size > MAX_SESSIONS) {
      const ordered = [...this.sessions.entries()].sort(
        (a, b) => Date.parse(b[1].updatedAt) - Date.parse(a[1].updatedAt),
      )
      this.sessions.clear()
      for (const [id, record] of ordered.slice(0, MAX_SESSIONS)) this.sessions.set(id, record)
    }
  }

  /** Serialize writes so two quick toggles cannot interleave renames. */
  persist() {
    const snapshot = {
      version: FILE_VERSION,
      sessions: Object.fromEntries(this.sessions),
    }
    const run = this.queue.then(
      () => writeJsonAtomic(this.filePath, snapshot),
      () => writeJsonAtomic(this.filePath, snapshot),
    )
    this.queue = run.catch(() => undefined)
    return run
  }
}

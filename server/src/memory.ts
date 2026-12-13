import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

export type FactScope = 'owner' | 'contact'
export type FactKind = 'fact' | 'promise' | 'topic'

export interface Fact {
  id: number
  scope: FactScope
  chatID: string
  kind: FactKind
  text: string
  source: 'user' | 'ai'
  pinned: boolean
  done: boolean
  createdAt: number
  updatedAt: number
}

export interface ContactMemory {
  chatID: string
  name: string
  network: string
  about: string
  updatedAt: number
  lastMessageAt: number
  turnsSinceSummary: number
  factCount?: number
  promiseCount?: number
}

export interface Summary {
  id: number
  chatID: string
  text: string
  fromTs: number
  toTs: number
  createdAt: number
}

export interface Turn {
  chatID: string
  ts: number
  fromMe: boolean
  sender: string
  text: string
}

export interface MemoryExport {
  version: 1
  exportedAt: number
  facts: Fact[]
  contacts: ContactMemory[]
  summaries: Summary[]
  turns: Turn[]
}

const STOP = new Set(('a an and are as at be but by for from has have he her him his i if in into is it its me my no not of on or our she so ' +
  'that the their them then there they this to up us was we were what when where which who will with you your yo u im ive dont do did ' +
  'just like get got ok okay yes yeah hi hey hello please thanks thank').split(' '))

export function tokenize(text: string): string[] {
  return text.toLowerCase().replace(/[’']/g, '').split(/[^a-z0-9\u00c0-\u024f]+/).filter(t => t.length > 1 && !STOP.has(t))
}

const MAX_TURNS_PER_CHAT = 300
const MAX_FACT_CHARS = 500

type Row = Record<string, unknown>

/**
 * The bot's own long-term memory, in one small SQLite file (fits easily in 1 GB RAM).
 * Owner facts (about you), per-contact facts / promises / topics, conversation summaries,
 * and a rolling log of recent messages used to write those summaries.
 */
export class MemoryStore {
  readonly db: DatabaseSync

  constructor(readonly path: string, private readonly now: () => number = Date.now) {
    if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true, mode: 0o700 })
    this.db = new DatabaseSync(path)
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA synchronous = NORMAL;
      CREATE TABLE IF NOT EXISTS facts(
        id INTEGER PRIMARY KEY AUTOINCREMENT, scope TEXT NOT NULL, chat_id TEXT NOT NULL DEFAULT '', kind TEXT NOT NULL DEFAULT 'fact',
        text TEXT NOT NULL, source TEXT NOT NULL DEFAULT 'user', pinned INTEGER NOT NULL DEFAULT 0, done INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
      CREATE INDEX IF NOT EXISTS facts_chat ON facts(scope, chat_id);
      CREATE TABLE IF NOT EXISTS contacts(
        chat_id TEXT PRIMARY KEY, name TEXT NOT NULL DEFAULT '', network TEXT NOT NULL DEFAULT '', about TEXT NOT NULL DEFAULT '',
        updated_at INTEGER NOT NULL DEFAULT 0, last_message_at INTEGER NOT NULL DEFAULT 0, turns_since_summary INTEGER NOT NULL DEFAULT 0);
      CREATE TABLE IF NOT EXISTS summaries(
        id INTEGER PRIMARY KEY AUTOINCREMENT, chat_id TEXT NOT NULL, text TEXT NOT NULL, from_ts INTEGER NOT NULL, to_ts INTEGER NOT NULL, created_at INTEGER NOT NULL);
      CREATE INDEX IF NOT EXISTS summaries_chat ON summaries(chat_id, id);
      CREATE TABLE IF NOT EXISTS turns(
        id INTEGER PRIMARY KEY AUTOINCREMENT, chat_id TEXT NOT NULL, ts INTEGER NOT NULL, from_me INTEGER NOT NULL, sender TEXT NOT NULL DEFAULT '', text TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS turns_chat ON turns(chat_id, id);
    `)
  }

  close(): void {
    this.db.close()
  }

  // ------------------------------------------------------------ facts
  addFact(input: { scope: FactScope; chatID?: string; kind?: FactKind; text: string; source?: 'user' | 'ai'; pinned?: boolean }): Fact {
    const text = cleanFact(input.text)
    if (!text) throw new Error('Fact text is empty')
    const scope: FactScope = input.scope === 'contact' ? 'contact' : 'owner'
    const chatID = scope === 'contact' ? String(input.chatID ?? '') : ''
    if (scope === 'contact' && !chatID) throw new Error('chatID is required for contact facts')
    const kind: FactKind = input.kind === 'promise' || input.kind === 'topic' ? input.kind : 'fact'
    const existing = this.listFacts({ scope, chatID: scope === 'contact' ? chatID : undefined }).find(f => sameText(f.text, text))
    const ts = this.now()
    if (existing) {
      this.db.prepare('UPDATE facts SET updated_at = ? WHERE id = ?').run(ts, existing.id)
      return { ...existing, updatedAt: ts }
    }
    const r = this.db.prepare('INSERT INTO facts(scope, chat_id, kind, text, source, pinned, done, created_at, updated_at) VALUES (?,?,?,?,?,?,0,?,?)')
      .run(scope, chatID, kind, text, input.source === 'ai' ? 'ai' : 'user', input.pinned ? 1 : 0, ts, ts)
    if (scope === 'contact') this.touchContact(chatID)
    return this.getFact(Number(r.lastInsertRowid))!
  }

  getFact(id: number): Fact | undefined {
    const row = this.db.prepare('SELECT * FROM facts WHERE id = ?').get(id) as Row | undefined
    return row ? toFact(row) : undefined
  }

  updateFact(id: number, patch: { text?: string; pinned?: boolean; done?: boolean; kind?: FactKind }): Fact {
    const f = this.getFact(id)
    if (!f) throw new Error('Memory item not found')
    const text = patch.text !== undefined ? cleanFact(patch.text) : f.text
    if (!text) throw new Error('Fact text is empty')
    const kind = patch.kind === 'fact' || patch.kind === 'promise' || patch.kind === 'topic' ? patch.kind : f.kind
    this.db.prepare('UPDATE facts SET text = ?, pinned = ?, done = ?, kind = ?, source = ?, updated_at = ? WHERE id = ?')
      .run(text, (patch.pinned ?? f.pinned) ? 1 : 0, (patch.done ?? f.done) ? 1 : 0, kind, patch.text !== undefined ? 'user' : f.source, this.now(), id)
    return this.getFact(id)!
  }

  deleteFact(id: number): boolean {
    return Number(this.db.prepare('DELETE FROM facts WHERE id = ?').run(id).changes) > 0
  }

  listFacts(opts: { scope?: FactScope; chatID?: string; kind?: FactKind; q?: string; limit?: number } = {}): Fact[] {
    const where: string[] = []
    const args: Array<string | number> = []
    if (opts.scope) { where.push('scope = ?'); args.push(opts.scope) }
    if (opts.chatID !== undefined) { where.push('chat_id = ?'); args.push(opts.chatID) }
    if (opts.kind) { where.push('kind = ?'); args.push(opts.kind) }
    const sql = 'SELECT * FROM facts' + (where.length ? ' WHERE ' + where.join(' AND ') : '') + ' ORDER BY pinned DESC, updated_at DESC, id DESC'
    let rows = (this.db.prepare(sql).all(...args) as Row[]).map(toFact)
    if (opts.q?.trim()) rows = rankFacts(rows, opts.q).filter(r => r.score > 0).map(r => r.fact)
    return rows.slice(0, Math.max(1, Math.min(opts.limit ?? 500, 2000)))
  }

  // ------------------------------------------------------------ contacts
  upsertContact(chatID: string, info: { name?: string; network?: string }): void {
    if (!chatID) return
    this.db.prepare(`INSERT INTO contacts(chat_id, name, network, updated_at) VALUES (?,?,?,?)
      ON CONFLICT(chat_id) DO UPDATE SET name = CASE WHEN excluded.name <> '' THEN excluded.name ELSE contacts.name END,
      network = CASE WHEN excluded.network <> '' THEN excluded.network ELSE contacts.network END`)
      .run(chatID, info.name ?? '', info.network ?? '', this.now())
  }

  setAbout(chatID: string, about: string): ContactMemory {
    this.upsertContact(chatID, {})
    this.db.prepare('UPDATE contacts SET about = ?, updated_at = ? WHERE chat_id = ?').run(about.trim().slice(0, 2000), this.now(), chatID)
    return this.getContact(chatID)!
  }

  getContact(chatID: string): ContactMemory | undefined {
    const row = this.db.prepare('SELECT * FROM contacts WHERE chat_id = ?').get(chatID) as Row | undefined
    return row ? toContact(row) : undefined
  }

  listContacts(): ContactMemory[] {
    const rows = this.db.prepare(`SELECT c.*,
      (SELECT COUNT(*) FROM facts f WHERE f.scope = 'contact' AND f.chat_id = c.chat_id AND f.kind <> 'promise') AS fact_count,
      (SELECT COUNT(*) FROM facts f WHERE f.scope = 'contact' AND f.chat_id = c.chat_id AND f.kind = 'promise' AND f.done = 0) AS promise_count
      FROM contacts c ORDER BY c.last_message_at DESC, c.updated_at DESC`).all() as Row[]
    return rows.map(r => ({ ...toContact(r), factCount: Number(r.fact_count ?? 0), promiseCount: Number(r.promise_count ?? 0) }))
  }

  /** Forget everything about one contact. */
  deleteContact(chatID: string): void {
    this.db.prepare("DELETE FROM facts WHERE scope = 'contact' AND chat_id = ?").run(chatID)
    this.db.prepare('DELETE FROM summaries WHERE chat_id = ?').run(chatID)
    this.db.prepare('DELETE FROM turns WHERE chat_id = ?').run(chatID)
    this.db.prepare('DELETE FROM contacts WHERE chat_id = ?').run(chatID)
  }

  private touchContact(chatID: string): void {
    this.upsertContact(chatID, {})
    this.db.prepare('UPDATE contacts SET updated_at = ? WHERE chat_id = ?').run(this.now(), chatID)
  }

  // ------------------------------------------------------------ message log & summaries
  addTurn(t: Turn): number {
    const text = t.text.trim().slice(0, 2000)
    if (!text || !t.chatID) return this.getContact(t.chatID)?.turnsSinceSummary ?? 0
    this.upsertContact(t.chatID, {})
    this.db.prepare('INSERT INTO turns(chat_id, ts, from_me, sender, text) VALUES (?,?,?,?,?)').run(t.chatID, t.ts, t.fromMe ? 1 : 0, t.sender ?? '', text)
    this.db.prepare('UPDATE contacts SET turns_since_summary = turns_since_summary + 1, last_message_at = ? WHERE chat_id = ?').run(t.ts, t.chatID)
    this.db.prepare(`DELETE FROM turns WHERE chat_id = ? AND id NOT IN (SELECT id FROM turns WHERE chat_id = ? ORDER BY id DESC LIMIT ${MAX_TURNS_PER_CHAT})`).run(t.chatID, t.chatID)
    return this.getContact(t.chatID)?.turnsSinceSummary ?? 0
  }

  recentTurns(chatID: string, n = 40): Turn[] {
    const rows = this.db.prepare('SELECT * FROM turns WHERE chat_id = ? ORDER BY id DESC LIMIT ?').all(chatID, n) as Row[]
    return rows.reverse().map(r => ({ chatID: String(r.chat_id), ts: Number(r.ts), fromMe: Number(r.from_me) === 1, sender: String(r.sender ?? ''), text: String(r.text) }))
  }

  addSummary(chatID: string, text: string, fromTs: number, toTs: number): Summary {
    const clean = text.trim().slice(0, 3000)
    if (!clean) throw new Error('Summary is empty')
    this.upsertContact(chatID, {})
    const r = this.db.prepare('INSERT INTO summaries(chat_id, text, from_ts, to_ts, created_at) VALUES (?,?,?,?,?)').run(chatID, clean, fromTs, toTs, this.now())
    this.db.prepare('UPDATE contacts SET turns_since_summary = 0 WHERE chat_id = ?').run(chatID)
    this.db.prepare('DELETE FROM summaries WHERE chat_id = ? AND id NOT IN (SELECT id FROM summaries WHERE chat_id = ? ORDER BY id DESC LIMIT 30)').run(chatID, chatID)
    return { id: Number(r.lastInsertRowid), chatID, text: clean, fromTs, toTs, createdAt: this.now() }
  }

  listSummaries(chatID?: string, limit = 20): Summary[] {
    const rows = (chatID
      ? this.db.prepare('SELECT * FROM summaries WHERE chat_id = ? ORDER BY id DESC LIMIT ?').all(chatID, limit)
      : this.db.prepare('SELECT * FROM summaries ORDER BY id DESC LIMIT ?').all(limit)) as Row[]
    return rows.map(toSummary)
  }

  deleteSummary(id: number): boolean {
    return Number(this.db.prepare('DELETE FROM summaries WHERE id = ?').run(id).changes) > 0
  }

  // ------------------------------------------------------------ recall
  /** Memory text for a reply prompt: facts about you, this contact, open promises, last summary. */
  recallContext(chatID: string, query: string, limit = 8): string {
    const lines: string[] = []
    const owner = this.listFacts({ scope: 'owner' })
    const ownerPick = pick(owner, query, limit)
    if (ownerPick.length) lines.push('About the owner:', ...ownerPick.map(f => '- ' + f.text))
    const c = this.getContact(chatID)
    const facts = this.listFacts({ scope: 'contact', chatID })
    const promises = facts.filter(f => f.kind === 'promise' && !f.done).slice(0, 5)
    const other = pick(facts.filter(f => f.kind !== 'promise'), query, limit)
    if (c?.about || other.length) {
      lines.push('About ' + (c?.name || 'this person') + ':')
      if (c?.about) lines.push('- ' + c.about)
      lines.push(...other.map(f => '- ' + f.text))
    }
    if (promises.length) lines.push('Promises the owner made to them (still open):', ...promises.map(f => '- ' + f.text))
    const s = this.listSummaries(chatID, 1)[0]
    if (s) lines.push('Earlier conversation summary: ' + s.text)
    return lines.join('\n')
  }

  stats(): { facts: number; ownerFacts: number; contacts: number; summaries: number; turns: number; promises: number } {
    const n = (sql: string) => Number((this.db.prepare(sql).get() as Row).n)
    return {
      facts: n('SELECT COUNT(*) AS n FROM facts'),
      ownerFacts: n("SELECT COUNT(*) AS n FROM facts WHERE scope = 'owner'"),
      contacts: n('SELECT COUNT(*) AS n FROM contacts'),
      summaries: n('SELECT COUNT(*) AS n FROM summaries'),
      turns: n('SELECT COUNT(*) AS n FROM turns'),
      promises: n("SELECT COUNT(*) AS n FROM facts WHERE kind = 'promise' AND done = 0"),
    }
  }

  // ------------------------------------------------------------ export / import (backups)
  exportAll(): MemoryExport {
    return {
      version: 1,
      exportedAt: this.now(),
      facts: (this.db.prepare('SELECT * FROM facts ORDER BY id').all() as Row[]).map(toFact),
      contacts: (this.db.prepare('SELECT * FROM contacts').all() as Row[]).map(toContact),
      summaries: (this.db.prepare('SELECT * FROM summaries ORDER BY id').all() as Row[]).map(toSummary),
      turns: (this.db.prepare('SELECT * FROM turns ORDER BY id').all() as Row[]).map(r => ({ chatID: String(r.chat_id), ts: Number(r.ts), fromMe: Number(r.from_me) === 1, sender: String(r.sender ?? ''), text: String(r.text) })),
    }
  }

  /** Replace all memory with an export (used by restore). */
  importAll(data: MemoryExport): void {
    if (!data || data.version !== 1 || !Array.isArray(data.facts)) throw new Error('Not a SocialBot memory backup')
    this.db.exec('BEGIN')
    try {
      this.db.exec('DELETE FROM facts; DELETE FROM contacts; DELETE FROM summaries; DELETE FROM turns;')
      const f = this.db.prepare('INSERT INTO facts(id, scope, chat_id, kind, text, source, pinned, done, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)')
      for (const x of data.facts) f.run(x.id, x.scope, x.chatID ?? '', x.kind, x.text, x.source, x.pinned ? 1 : 0, x.done ? 1 : 0, x.createdAt, x.updatedAt)
      const c = this.db.prepare('INSERT INTO contacts(chat_id, name, network, about, updated_at, last_message_at, turns_since_summary) VALUES (?,?,?,?,?,?,?)')
      for (const x of data.contacts ?? []) c.run(x.chatID, x.name ?? '', x.network ?? '', x.about ?? '', x.updatedAt ?? 0, x.lastMessageAt ?? 0, x.turnsSinceSummary ?? 0)
      const s = this.db.prepare('INSERT INTO summaries(id, chat_id, text, from_ts, to_ts, created_at) VALUES (?,?,?,?,?,?)')
      for (const x of data.summaries ?? []) s.run(x.id, x.chatID, x.text, x.fromTs, x.toTs, x.createdAt)
      const t = this.db.prepare('INSERT INTO turns(chat_id, ts, from_me, sender, text) VALUES (?,?,?,?,?)')
      for (const x of data.turns ?? []) t.run(x.chatID, x.ts, x.fromMe ? 1 : 0, x.sender ?? '', x.text)
      this.db.exec('COMMIT')
    } catch (err) {
      this.db.exec('ROLLBACK')
      throw err
    }
  }

  isEmpty(): boolean {
    const s = this.stats()
    return s.facts === 0 && s.contacts === 0 && s.summaries === 0
  }
}

/** Keyword relevance with idf weights and light prefix matching. */
export function rankFacts(facts: Fact[], query: string): Array<{ fact: Fact; score: number }> {
  const q = [...new Set(tokenize(query))]
  const docs = facts.map(f => new Set(tokenize(f.text)))
  const df = new Map<string, number>()
  for (const d of docs) for (const t of d) df.set(t, (df.get(t) ?? 0) + 1)
  const N = Math.max(1, facts.length)
  return facts
    .map((fact, i) => {
      let score = 0
      for (const t of q) {
        const d = docs[i]!
        let hit = d.has(t)
        if (!hit && t.length >= 4) for (const w of d) if (w.length >= 4 && (w.startsWith(t.slice(0, 4)) || t.startsWith(w.slice(0, 4)))) { hit = true; break }
        if (hit) score += Math.log(1 + N / (df.get(t) ?? 1))
      }
      return { fact, score }
    })
    .sort((a, b) => b.score - a.score || Number(b.fact.pinned) - Number(a.fact.pinned) || b.fact.updatedAt - a.fact.updatedAt)
}

/** Pinned facts first, then the most relevant, then the newest, up to limit. */
function pick(facts: Fact[], query: string, limit: number): Fact[] {
  const out: Fact[] = facts.filter(f => f.pinned).slice(0, limit)
  for (const r of rankFacts(facts, query)) {
    if (out.length >= limit) break
    if (r.score > 0 && !out.includes(r.fact)) out.push(r.fact)
  }
  for (const f of facts) {
    if (out.length >= Math.min(limit, 4)) break
    if (!out.includes(f)) out.push(f)
  }
  return out.slice(0, limit)
}

function cleanFact(text: string): string {
  return String(text ?? '').replace(/\s+/g, ' ').trim().slice(0, MAX_FACT_CHARS)
}

function sameText(a: string, b: string): boolean {
  const n = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()
  return n(a) === n(b)
}

function toFact(r: Row): Fact {
  return {
    id: Number(r.id), scope: r.scope === 'contact' ? 'contact' : 'owner', chatID: String(r.chat_id ?? ''),
    kind: (r.kind === 'promise' || r.kind === 'topic' ? r.kind : 'fact') as FactKind, text: String(r.text),
    source: r.source === 'ai' ? 'ai' : 'user', pinned: Number(r.pinned) === 1, done: Number(r.done) === 1,
    createdAt: Number(r.created_at), updatedAt: Number(r.updated_at),
  }
}

function toContact(r: Row): ContactMemory {
  return {
    chatID: String(r.chat_id), name: String(r.name ?? ''), network: String(r.network ?? ''), about: String(r.about ?? ''),
    updatedAt: Number(r.updated_at ?? 0), lastMessageAt: Number(r.last_message_at ?? 0), turnsSinceSummary: Number(r.turns_since_summary ?? 0),
  }
}

function toSummary(r: Row): Summary {
  return { id: Number(r.id), chatID: String(r.chat_id), text: String(r.text), fromTs: Number(r.from_ts), toTs: Number(r.to_ts), createdAt: Number(r.created_at) }
}

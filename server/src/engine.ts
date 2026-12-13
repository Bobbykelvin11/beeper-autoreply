import { randomBytes } from 'node:crypto'
import { chatCompletion } from './ai.js'
import { looksLikePidgin, plan as makePlan, type Plan } from './automation.js'
import type { Beeper } from './beeper.js'
import { buildDigest, digestDue } from './digest.js'
import { learnFromChat } from './learn.js'
import type { MemoryStore } from './memory.js'
import { RateLimiter, buildPrompt, cleanReply, humanDelayMs, parseNoteCommand } from './policy.js'
import { pushNotify } from './push.js'
import type { Store } from './store.js'
import type { ChatSettings, Digest, Draft, Handoff, HandoffCategory, IncomingMessage, Mode } from './types.js'

const BOT_PREFIX = '🤖'

export type PushFn = (title: string, body: string, priority?: 'default' | 'high') => Promise<unknown>

export interface EngineDeps {
  store: Store
  beeper: Beeper
  complete?: typeof chatCompletion
  now?: () => number
  setTimer?: (fn: () => void, ms: number) => NodeJS.Timeout
  /** the bot's long-term memory (optional so tests can leave it out) */
  memory?: MemoryStore
  /** push notifications (default: ntfy from settings) */
  push?: PushFn
}

export class Engine {
  readonly limiter: RateLimiter
  private debounce = new Map<string, { timer: NodeJS.Timeout; message: IncomingMessage; plan: Plan }>()
  private scheduled = new Map<string, NodeJS.Timeout>()
  private ownSends = new Map<string, Array<{ text: string; ts: number }>>()
  private learning = new Set<string>()
  private lastLearn = new Map<string, number>()
  private detectedNoteToSelf = ''
  private readonly store: Store
  private readonly beeper: Beeper
  private readonly complete: typeof chatCompletion
  private readonly now: () => number
  private readonly setTimer: (fn: () => void, ms: number) => NodeJS.Timeout
  readonly memory?: MemoryStore
  private readonly pushFn: PushFn

  constructor(deps: EngineDeps) {
    this.store = deps.store
    this.beeper = deps.beeper
    this.complete = deps.complete ?? chatCompletion
    this.now = deps.now ?? Date.now
    this.setTimer = deps.setTimer ?? ((fn, ms) => setTimeout(fn, ms))
    this.memory = deps.memory
    this.pushFn = deps.push ?? ((title, body, priority) => pushNotify(this.store.state.settings.push, title, body, { priority }))
    this.limiter = new RateLimiter(this.now)
    this.limiter.load(this.store.state.sends)
  }

  get noteToSelfChatID(): string {
    return this.store.state.settings.noteToSelf.chatID || this.detectedNoteToSelf
  }

  /** Refresh chat titles/types from Beeper, keeping the user's per-chat choices. */
  async refreshChats(): Promise<void> {
    const chats = await this.beeper.listChats()
    for (const c of chats) {
      const existing = this.store.state.chats[c.id]
      this.store.state.chats[c.id] = {
        chatID: c.id,
        title: c.title,
        network: c.network,
        type: c.type,
        allowed: existing?.allowed ?? false,
        mode: existing?.mode ?? 'default',
        instructions: existing?.instructions ?? '',
        tag: existing?.tag ?? 'normal',
      }
      const parts = c.participants
      if (!this.detectedNoteToSelf && c.type === 'single' && parts.length > 0 && parts.every(p => p.isSelf)) {
        this.detectedNoteToSelf = c.id
      }
    }
    this.store.scheduleSave()
  }

  async onMessage(m: IncomingMessage): Promise<void> {
    if (!this.store.markSeen(`${m.chatID}|${m.id}`)) return
    const settings = this.store.state.settings
    const nts = this.noteToSelfChatID

    if (m.chatID === nts && m.chatID) {
      if (m.isSender && !m.text.startsWith(BOT_PREFIX) && settings.noteToSelf.enabled) await this.handleNoteCommand(m.text)
      return
    }

    if (m.isSender) {
      if (this.isOwnBotSend(m.chatID, m.text)) return
      // The owner replied by hand: stop anything queued for this chat, and remember what they said.
      this.cancelChat(m.chatID, 'you replied yourself')
      const chat = this.store.state.chats[m.chatID]
      if (this.remembers(chat) && isFresh(m, this.now())) this.rememberTurn(chat!, true, m.text, '')
      return
    }

    let chat = this.store.state.chats[m.chatID]
    if (!chat) {
      const c = await this.beeper.getChat(m.chatID)
      if (c) {
        chat = { chatID: c.id, title: c.title, network: c.network, type: c.type, allowed: false, mode: 'default', instructions: '', tag: 'normal' }
        this.store.state.chats[c.id] = chat
        this.store.scheduleSave()
      }
    }

    const usable = !m.isDeleted && !m.isHidden && (!m.type || m.type === 'TEXT') && !!m.text?.trim() && isFresh(m, this.now())
    if (usable && chat?.tag !== 'blocked') {
      this.store.record('incoming', m.chatID, this.now())
      if (this.remembers(chat)) this.rememberTurn(chat!, false, m.text, m.senderName ?? '')
    }

    const p = makePlan({
      settings,
      chat,
      message: m,
      noteToSelfChatID: nts,
      now: new Date(this.now()),
      rules: this.store.state.rules,
      lastAwayAt: this.store.state.lastAway[m.chatID],
    })
    if (p.action === 'ignore') {
      if (chat?.allowed && p.reason !== 'bot is off') this.store.log('info', `Not replying: ${p.reason}`, m.chatID)
      return
    }
    if (p.handoff) await this.flagHandoff(chat, m, p.handoff.category, p.handoff.reason)
    if (p.action === 'handoff') return

    const prev = this.debounce.get(m.chatID)
    if (prev) clearTimeout(prev.timer)
    const timer = this.setTimer(() => {
      this.debounce.delete(m.chatID)
      void this.generate(m.chatID, m, p).catch(err => this.store.log('error', `Reply failed: ${errMsg(err)}`, m.chatID))
    }, Math.max(0, settings.delay.debounceSeconds) * 1000)
    this.debounce.set(m.chatID, { timer, message: m, plan: p })
  }

  /** Make a reply (fixed text or AI) and either queue it for approval or schedule an automatic send. */
  async generate(chatID: string, incoming: IncomingMessage, modeOrPlan: Mode | Plan, reason = ''): Promise<Draft | null> {
    const p: Plan = typeof modeOrPlan === 'string' ? { action: 'reply', mode: modeOrPlan, reason, source: 'ai' } : modeOrPlan
    const mode = p.mode
    const settings = this.store.state.settings
    const chat = this.store.state.chats[chatID]
    let text: string | null
    if (p.cannedText) {
      text = p.cannedText
    } else {
      const history = await this.beeper.history(chatID, settings.historyCount + 5)
      if (!history.some(h => h.id === incoming.id)) {
        history.push({ id: incoming.id, isSender: false, senderName: incoming.senderName, text: incoming.text, timestamp: incoming.timestamp, sortKey: '' })
      }
      const last = history.at(-1)
      if (last?.isSender && !this.isOwnBotSend(chatID, last.text, true)) {
        this.store.log('info', 'Skipped: you already replied', chatID)
        return null
      }
      const pidgin = looksLikePidgin(history.filter(h => !h.isSender).slice(-6).map(h => h.text))
      const memory = this.memory && settings.memory.enabled ? safe(() => this.memory!.recallContext(chatID, incoming.text, settings.memory.recallLimit), '') : ''
      const messages = buildPrompt({ settings, chat, history, memory, instruction: p.instruction, pidgin })
      const raw = await this.complete(settings.provider, messages)
      text = cleanReply(raw, settings)
      if (!text) {
        this.store.log('info', 'AI decided this one needs you (skipped)', chatID)
        this.store.record('skipped', chatID, this.now())
        if (!p.handoff) await this.flagHandoff(chat, incoming, 'ai', 'the AI thinks you should answer this one')
        return null
      }
    }
    const draft: Draft = {
      id: this.newDraftID(),
      chatID,
      chatTitle: chat?.title ?? chatID,
      network: chat?.network ?? '',
      incomingText: incoming.text,
      incomingMessageID: incoming.id,
      text,
      createdAt: this.now(),
      updatedAt: this.now(),
      status: 'pending',
      reason: p.reason || reason,
      source: p.source,
      ...(p.handoff ? { handoff: `${p.handoff.category}: ${p.handoff.reason}` } : {}),
      ...(p.ruleID ? { ruleID: p.ruleID } : {}),
    }
    // supersede older pending drafts for this chat
    for (const d of this.store.state.drafts) {
      if (d.chatID === chatID && d.status === 'pending') {
        d.status = 'superseded'
        d.updatedAt = this.now()
        this.clearScheduled(d.id)
      }
    }
    this.store.state.drafts.push(draft)
    if (p.source === 'away') {
      this.store.state.lastAway[chatID] = this.now()
      this.store.record('away', chatID, this.now())
    }
    if (p.ruleID) this.store.record('rule', chatID, this.now())
    this.store.scheduleSave()

    if (mode === 'auto') {
      const blocked = this.limiter.check(chatID, settings.rateLimits)
      if (blocked) {
        draft.reason = `held for approval: ${blocked}`
        this.store.log('warn', `Auto-send held: ${blocked}`, chatID)
        await this.notifyDraft(draft, p.vip)
        return draft
      }
      const delay = p.cannedText ? Math.min(humanDelayMs(settings, text), 30_000) : humanDelayMs(settings, text)
      this.store.log('info', `Auto-reply scheduled in ${Math.round(delay / 1000)}s`, chatID)
      if (settings.delay.typing) {
        this.setTimer(() => void this.beeper.typing(chatID, true), Math.max(0, delay - Math.min(8000, delay / 2)))
      }
      this.scheduled.set(draft.id, this.setTimer(() => {
        this.scheduled.delete(draft.id)
        void this.sendDraft(draft.id, undefined, { automatic: true }).catch(err => this.store.log('error', `Auto-send failed: ${errMsg(err)}`, chatID))
      }, delay))
      return draft
    }

    this.store.record('draft', chatID, this.now())
    this.store.log('info', 'Draft waiting for your approval', chatID)
    await this.notifyDraft(draft, p.vip)
    return draft
  }

  async sendDraft(id: string, editedText?: string, opts: { automatic?: boolean } = {}): Promise<Draft> {
    const draft = this.findDraft(id)
    if (!draft) throw new Error('Draft not found')
    if (draft.status !== 'pending') throw new Error(`Draft is already ${draft.status}`)
    const settings = this.store.state.settings
    if (opts.automatic) {
      if (!settings.enabled) {
        draft.reason = 'bot was turned off before sending'
        return draft
      }
      const blocked = this.limiter.check(draft.chatID, settings.rateLimits)
      if (blocked) {
        draft.reason = `held for approval: ${blocked}`
        await this.notifyDraft(draft)
        return draft
      }
    }
    const text = (editedText ?? draft.text).trim()
    if (!text) throw new Error('Message is empty')
    this.clearScheduled(id)
    this.rememberOwnSend(draft.chatID, text)
    try {
      await this.beeper.send(draft.chatID, text)
    } catch (err) {
      draft.status = 'failed'
      draft.error = errMsg(err)
      draft.updatedAt = this.now()
      this.store.log('error', `Send failed: ${draft.error}`, draft.chatID)
      this.store.scheduleSave()
      throw err
    }
    if (settings.delay.typing) void this.beeper.typing(draft.chatID, false)
    draft.text = text
    draft.status = 'sent'
    draft.updatedAt = this.now()
    this.limiter.record(draft.chatID)
    this.store.state.sends = this.limiter.snapshot()
    this.store.record(opts.automatic ? 'auto-sent' : 'sent', draft.chatID, this.now())
    const chat = this.store.state.chats[draft.chatID]
    if (chat && this.remembers(chat)) this.rememberTurn(chat, true, text, '')
    this.store.log('info', `${opts.automatic ? 'Auto-sent' : 'Sent approved'} reply`, draft.chatID)
    this.store.scheduleSave()
    return draft
  }

  rejectDraft(id: string): Draft {
    const draft = this.findDraft(id)
    if (!draft) throw new Error('Draft not found')
    if (draft.status !== 'pending') throw new Error(`Draft is already ${draft.status}`)
    this.clearScheduled(id)
    draft.status = 'rejected'
    draft.updatedAt = this.now()
    this.store.record('rejected', draft.chatID, this.now())
    this.store.log('info', 'Draft rejected', draft.chatID)
    this.store.scheduleSave()
    return draft
  }

  /** mode 'off' is a shortcut for "bot never replies here" (allowed = false). */
  updateChat(chatID: string, patch: Partial<Pick<ChatSettings, 'allowed' | 'instructions' | 'tag'>> & { mode?: string }): ChatSettings {
    const chat = this.store.state.chats[chatID]
    if (!chat) throw new Error('Unknown chat')
    if (typeof patch.allowed === 'boolean') chat.allowed = patch.allowed
    if (patch.mode === 'off') chat.allowed = false
    else if (patch.mode === 'default' || patch.mode === 'approve' || patch.mode === 'auto') {
      chat.mode = patch.mode
      if (typeof patch.allowed !== 'boolean') chat.allowed = true
    }
    if (typeof patch.instructions === 'string') chat.instructions = patch.instructions.slice(0, 1000)
    if (patch.tag === 'normal' || patch.tag === 'vip' || patch.tag === 'blocked') chat.tag = patch.tag
    if (!chat.allowed || chat.tag === 'blocked') this.cancelChat(chatID, chat.tag === 'blocked' ? 'chat blocked' : 'chat removed from allowlist')
    this.store.scheduleSave()
    return chat
  }

  resolveHandoff(id: string): Handoff {
    const h = this.store.state.handoffs.find(x => x.id === id)
    if (!h) throw new Error('Not found')
    h.resolved = true
    this.store.scheduleSave()
    return h
  }

  cancelAll(reason: string): void {
    for (const chatID of new Set([...this.debounce.keys(), ...this.store.state.drafts.filter(d => d.status === 'pending').map(d => d.chatID)])) {
      const entry = this.debounce.get(chatID)
      if (entry) clearTimeout(entry.timer)
      this.debounce.delete(chatID)
    }
    for (const [id, t] of this.scheduled) {
      clearTimeout(t)
      this.scheduled.delete(id)
      const d = this.findDraft(id)
      if (d) d.reason = `auto-send stopped: ${reason}`
    }
  }

  // ---------------------------------------------------------------- memory
  private remembers(chat: ChatSettings | undefined): boolean {
    const s = this.store.state.settings
    if (!this.memory || !s.memory.enabled || !chat || chat.tag === 'blocked') return false
    return chat.allowed || chat.tag === 'vip' || (chat.type === 'single' && s.allowAllDirectChats)
  }

  private rememberTurn(chat: ChatSettings, fromMe: boolean, text: string, sender: string): void {
    const mem = this.memory
    if (!mem) return
    try {
      mem.upsertContact(chat.chatID, { name: chat.title, network: chat.network })
      const count = mem.addTurn({ chatID: chat.chatID, ts: this.now(), fromMe, sender, text })
      const s = this.store.state.settings.memory
      if (s.autoLearn && count >= Math.max(4, s.summarizeEvery)) void this.learnNow(chat.chatID).catch(err => this.store.log('warn', `Memory update failed: ${errMsg(err)}`, chat.chatID))
    } catch (err) {
      this.store.log('warn', `Memory write failed: ${errMsg(err)}`, chat.chatID)
    }
  }

  /** Summarize recent messages and learn facts/promises for one chat. */
  async learnNow(chatID: string, force = false): Promise<boolean> {
    const mem = this.memory
    const settings = this.store.state.settings
    if (!mem || !settings.memory.enabled) return false
    if (!aiReady(settings.provider)) return false
    if (this.learning.has(chatID)) return false
    if (!force && this.now() - (this.lastLearn.get(chatID) ?? 0) < 5 * 60_000) return false
    this.learning.add(chatID)
    this.lastLearn.set(chatID, this.now())
    try {
      const res = await learnFromChat({ memory: mem, settings, chatID, complete: this.complete, now: this.now })
      if (res) this.store.log('info', `Memory updated (${res.contactFacts.length} facts, ${res.promises.length} promises)`, chatID)
      return !!res
    } finally {
      this.learning.delete(chatID)
    }
  }

  // ---------------------------------------------------------------- digest
  /** Make today's digest when it is due (or now when forced). */
  async runDigest(force = false): Promise<Digest | null> {
    const s = this.store.state.settings
    const last = this.store.state.digests.at(-1)?.createdAt
    if (!force && !digestDue(s.digest, this.now(), last)) return null
    const to = this.now()
    const from = Math.max(last ?? 0, to - 86400_000)
    const d = buildDigest({ activity: this.store.state.activity, drafts: this.store.state.drafts, handoffs: this.store.state.handoffs, chats: this.store.state.chats, from: force ? to - 86400_000 : from, to, timeZone: s.digest.timeZone })
    this.store.addDigest(d)
    if (s.digest.sendToNoteToSelf) await this.notify(d.text)
    if (s.digest.push) await this.safePush('SocialBot daily digest', d.text)
    return d
  }

  // ---------------------------------------------------------------- handoff & notifications
  private async flagHandoff(chat: ChatSettings | undefined, m: IncomingMessage, category: HandoffCategory, reason: string): Promise<void> {
    const h: Handoff = {
      id: randomBytes(4).toString('hex'),
      chatID: m.chatID,
      chatTitle: chat?.title ?? m.senderName ?? m.chatID,
      network: chat?.network ?? '',
      text: m.text,
      category,
      reason,
      createdAt: this.now(),
      resolved: false,
    }
    this.store.addHandoff(h)
    this.store.record('handoff', m.chatID, this.now())
    this.store.log('warn', `Needs you (${category}): ${reason}`, m.chatID)
    const textPart = this.store.state.settings.push.includeText ? `: “${truncate(m.text, 140)}”` : ''
    await this.notify(`⚠️ ${h.chatTitle} needs you (${category}, ${reason}): “${truncate(m.text, 140)}”`)
    await this.safePush(`${h.chatTitle} needs you`, `${category}: ${reason}${textPart}`, 'high')
  }

  private async handleNoteCommand(text: string): Promise<void> {
    const cmd = parseNoteCommand(text)
    if (!cmd) return
    try {
      if (cmd.kind === 'send') {
        const d = await this.sendDraft(cmd.id, cmd.text)
        await this.notify(`Sent to ${d.chatTitle} ✅`)
      } else if (cmd.kind === 'reject') {
        const d = this.rejectDraft(cmd.id)
        await this.notify(`Rejected draft for ${d.chatTitle}`)
      } else if (cmd.kind === 'mode') {
        this.store.state.settings.enabled = cmd.mode === 'on'
        if (cmd.mode === 'off') this.cancelAll('bot turned off')
        this.store.scheduleSave()
        await this.notify(`Auto-reply bot is now ${cmd.mode.toUpperCase()}`)
      } else {
        const pending = this.store.state.drafts.filter(d => d.status === 'pending')
        await this.notify(pending.length ? pending.map(d => `#${d.id} ${d.chatTitle}: ${truncate(d.text, 80)}`).join('\n') : 'No pending drafts')
      }
    } catch (err) {
      await this.notify(`Couldn't do that: ${errMsg(err)}`)
    }
  }

  private async notifyDraft(draft: Draft, vip = false): Promise<void> {
    await this.notify(
      `Draft #${draft.id} for ${draft.chatTitle}${draft.network ? ` (${draft.network})` : ''}\n` +
      `They said: “${truncate(draft.incomingText, 200)}”\n` +
      `Reply: “${draft.text}”\n` +
      `Type: ok ${draft.id} · no ${draft.id} · edit ${draft.id} your text`,
    )
    const withText = this.store.state.settings.push.includeText
    await this.safePush(
      `${vip ? '⭐ ' : ''}Reply ready for ${draft.chatTitle}`,
      withText ? `They said: ${truncate(draft.incomingText, 160)}\nDraft: ${truncate(draft.text, 200)}` : 'Open SocialBot to approve, edit or reject it.',
      vip || draft.handoff ? 'high' : 'default',
    )
  }

  private async safePush(title: string, body: string, priority: 'default' | 'high' = 'default'): Promise<void> {
    try {
      await this.pushFn(title, body, priority)
    } catch { /* push is best effort */ }
  }

  async notify(text: string): Promise<void> {
    const s = this.store.state.settings.noteToSelf
    const chatID = this.noteToSelfChatID
    if (!s.enabled || !chatID) return
    const msg = `${BOT_PREFIX} ${text}`
    this.rememberOwnSend(chatID, msg)
    try {
      await this.beeper.send(chatID, msg)
    } catch (err) {
      this.store.log('warn', `Note-to-self notify failed: ${errMsg(err)}`)
    }
  }

  private cancelChat(chatID: string, reason: string): void {
    const entry = this.debounce.get(chatID)
    if (entry) {
      clearTimeout(entry.timer)
      this.debounce.delete(chatID)
    }
    for (const d of this.store.state.drafts) {
      if (d.chatID === chatID && d.status === 'pending') {
        this.clearScheduled(d.id)
        d.status = 'superseded'
        d.reason = reason
        d.updatedAt = this.now()
      }
    }
    this.store.scheduleSave()
  }

  private rememberOwnSend(chatID: string, text: string): void {
    const list = (this.ownSends.get(chatID) ?? []).filter(e => this.now() - e.ts < 10 * 60_000)
    list.push({ text: text.trim(), ts: this.now() })
    this.ownSends.set(chatID, list)
  }

  private isOwnBotSend(chatID: string, text: string, keep = false): boolean {
    const list = this.ownSends.get(chatID) ?? []
    const idx = list.findIndex(e => e.text === text.trim() && this.now() - e.ts < 10 * 60_000)
    if (idx === -1) return false
    if (!keep) list.splice(idx, 1)
    return true
  }

  private clearScheduled(id: string): void {
    const t = this.scheduled.get(id)
    if (t) clearTimeout(t)
    this.scheduled.delete(id)
  }

  private findDraft(id: string): Draft | undefined {
    const want = id.toLowerCase().replace(/^#/, '')
    const matches = this.store.state.drafts.filter(d => d.id === want)
    return matches.find(d => d.status === 'pending') ?? matches.at(-1)
  }

  private newDraftID(): string {
    for (;;) {
      const id = randomBytes(3).readUIntBE(0, 3).toString(36).padStart(4, '0').slice(-4)
      if (!this.store.state.drafts.some(d => d.id === id && d.status === 'pending')) return id
    }
  }
}

/** A provider is usable when it has a key, or is a local server that needs none. */
export function aiReady(p: { baseURL: string; apiKey: string }): boolean {
  if (!p.baseURL) return false
  return !!p.apiKey || /^https?:\/\/(127\.0\.0\.1|localhost)(:|\/)/.test(p.baseURL)
}

function isFresh(m: IncomingMessage, now: number): boolean {
  const ts = Date.parse(m.timestamp)
  return !Number.isFinite(ts) || now - ts <= 10 * 60_000
}

function safe<T>(fn: () => T, fallback: T): T {
  try {
    return fn()
  } catch {
    return fallback
  }
}

function truncate(s: string, n: number): string {
  return s.length > n ? `${s.slice(0, n - 1)}…` : s
}

export function errMsg(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}

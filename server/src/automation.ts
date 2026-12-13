import { randomBytes } from 'node:crypto'
import { effectiveMode, isQuietTime, minutesInZone, parseHHMM, precheck } from './policy.js'
import type { AwaySettings, ChatSettings, HandoffCategory, HandoffSettings, IncomingMessage, KeywordRule, Mode, Settings } from './types.js'

// ---------------------------------------------------------------- sensitive / important messages

const SENSITIVE: Record<'money' | 'emergency' | 'security' | 'legal', string[]> = {
  money: [
    'send money', 'send me money', 'send me cash', 'transfer', 'account number', 'acct no', 'acc no', 'bank details', 'bank account',
    'borrow', 'loan', 'lend me', 'pay me', 'pay back', 'payment', 'invoice', 'cash app', 'cashapp', 'zelle', 'venmo', 'paypal',
    'western union', 'moneygram', 'wire me', 'bitcoin', 'crypto', 'usdt', 'gift card', 'abeg send', 'credit me', 'dash me',
    'i owe', 'you owe', 'refund', 'deposit', 'opay', 'palmpay', 'moniepoint',
  ],
  emergency: [
    'emergency', 'urgent', 'hospital', 'accident', 'ambulance', 'died', 'passed away', 'is dead', 'injured', 'bleeding', 'kidnap',
    'kidnapped', 'arrested', 'help me', '911', 'on fire', 'robbed', 'stabbed', 'shot', 'missing', 'call me now', 'call me asap',
    'e don happen', 'something happened',
  ],
  security: [
    'otp', 'verification code', 'password', 'passcode', 'pin', '2fa', 'login code', 'security code', 'send the code', 'send me the code',
    'the code wey', 'ssn', 'social security', 'bvn', 'nin', 'recovery code', 'seed phrase',
  ],
  legal: ['police', 'lawyer', 'court', 'lawsuit', 'sue you', 'legal action', 'subpoena', 'warrant', 'immigration', 'efcc'],
}

const MONEY_AMOUNT = /(?:[$₦£€]\s?\d)|(?:\b\d[\d,.]*\s?(?:k|naira|dollars?|usd|ngn|pounds?|bucks)\b)/i

export function normalizeText(text: string): string {
  return text.toLowerCase().replace(/[’']/g, "'").replace(/\s+/g, ' ').trim()
}

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/** True when phrase appears in text on word boundaries. */
export function hasPhrase(text: string, phrase: string): boolean {
  const p = normalizeText(phrase)
  if (!p) return false
  return new RegExp('(^|[^a-z0-9])' + escapeRe(p) + '($|[^a-z0-9])', 'i').test(normalizeText(text))
}

export function detectSensitive(text: string, cfg: HandoffSettings): { category: HandoffCategory; reason: string } | null {
  if (!cfg.enabled || !text) return null
  for (const kw of cfg.extraKeywords) if (hasPhrase(text, kw)) return { category: 'keyword', reason: 'mentions "' + kw + '"' }
  const order: Array<keyof typeof SENSITIVE> = ['emergency', 'security', 'money', 'legal']
  for (const cat of order) {
    if (!cfg.categories[cat]) continue
    for (const w of SENSITIVE[cat]) if (hasPhrase(text, w)) return { category: cat, reason: 'mentions "' + w + '"' }
    if (cat === 'money' && MONEY_AMOUNT.test(text)) return { category: 'money', reason: 'mentions an amount of money' }
  }
  return null
}

// ---------------------------------------------------------------- Nigerian Pidgin awareness

const PIDGIN = new Set([
  'abeg', 'wetin', 'una', 'dey', 'wahala', 'oya', 'sabi', 'abi', 'comot', 'oga', 'pikin', 'jare', 'chop', 'waka', 'wey', 'sef',
  'ehn', 'shey', 'sha', 'na', 'dem', 'oyinbo', 'ehen', 'kuku', 'gbam', 'shebi', 'wan', 'fit', 'don', 'go', 'make', 'no', 'be',
])
const STRONG_PIDGIN = new Set(['abeg', 'wetin', 'una', 'dey', 'wahala', 'oya', 'sabi', 'comot', 'pikin', 'jare', 'wey', 'sef', 'shey', 'shebi', 'ehen', 'kuku', 'gbam'])
const PIDGIN_PHRASES = ['how far', 'no be', 'na so', 'i dey', 'you dey', 'e don', 'make we', 'i wan', 'no wahala', 'wetin dey', 'how body', 'na wa', 'e be like']

/** Rough check: are these messages mainly Nigerian Pidgin? Needs 2+ strong markers. */
export function looksLikePidgin(texts: string[]): boolean {
  let strong = 0
  for (const t of texts) {
    const n = normalizeText(t)
    for (const p of PIDGIN_PHRASES) if (hasPhrase(n, p)) strong++
    for (const w of n.split(/[^a-z']+/)) if (STRONG_PIDGIN.has(w)) strong++
  }
  return strong >= 2
}
export const PIDGIN_WORDS = PIDGIN

// ---------------------------------------------------------------- away / busy

/** 'away' | 'busy' when away mode is on right now (manual or by schedule), else null. */
export function awayStatus(a: AwaySettings, now: Date): 'away' | 'busy' | null {
  if (a.status === 'away' || a.status === 'busy') return a.status
  if (!a.scheduleEnabled) return null
  const start = parseHHMM(a.start)
  const end = parseHHMM(a.end)
  if (Number.isNaN(start) || Number.isNaN(end) || start === end) return null
  const cur = minutesInZone(now, a.timeZone)
  const today = weekdayInZone(now, a.timeZone)
  if (start < end) return cur >= start && cur < end && a.days.includes(today) ? 'away' : null
  // overnight window, e.g. 22:00-07:00: the part after midnight belongs to the previous day
  if (cur >= start) return a.days.includes(today) ? 'away' : null
  if (cur < end) return a.days.includes((today + 6) % 7) ? 'away' : null
  return null
}

export function weekdayInZone(date: Date, timeZone: string): number {
  try {
    const wd = new Intl.DateTimeFormat('en-US', { timeZone, weekday: 'short' }).format(date)
    return ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(wd)
  } catch {
    return date.getUTCDay()
  }
}

export function firstName(name: string | undefined): string {
  const n = (name ?? '').trim().split(/\s+/)[0] ?? ''
  return n && !/^[+\d]/.test(n) ? n : 'there'
}

export function fillTemplate(text: string, name: string | undefined): string {
  return text.replace(/\{name\}/gi, firstName(name)).trim()
}

// ---------------------------------------------------------------- keyword rules

export function ruleMatches(rule: KeywordRule, text: string): boolean {
  if (!rule.enabled) return false
  const t = normalizeText(text).replace(/[.!?,]+$/g, '')
  return rule.keywords.some(k => {
    const kw = normalizeText(k)
    if (!kw) return false
    if (rule.match === 'exact') return t === kw
    if (rule.match === 'starts-with') return t.startsWith(kw)
    return hasPhrase(t, kw)
  })
}

export function sanitizeRules(input: unknown): KeywordRule[] {
  if (!Array.isArray(input)) throw new Error('rules must be a list')
  return input.slice(0, 100).map((raw, i) => {
    const r = (typeof raw === 'object' && raw ? raw : {}) as Record<string, unknown>
    const str = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '')
    const keywords = Array.isArray(r.keywords) ? r.keywords.filter((k): k is string => typeof k === 'string').map(k => k.trim()).filter(Boolean).slice(0, 50) : []
    const action = r.action === 'handoff' || r.action === 'ignore' ? r.action : 'reply'
    const match = r.match === 'exact' || r.match === 'starts-with' ? r.match : 'contains'
    const mode = r.mode === 'approve' || r.mode === 'auto' ? r.mode : 'chat'
    const rule: KeywordRule = {
      id: /^[a-z0-9]{4,16}$/.test(String(r.id ?? '')) ? String(r.id) : randomBytes(4).toString('hex'),
      name: str(r.name, 80) || 'Rule ' + (i + 1),
      enabled: r.enabled !== false,
      keywords,
      match,
      action,
      reply: str(r.reply, 1000),
      useAI: r.useAI === true,
      aiInstruction: str(r.aiInstruction, 500),
      mode,
      anyChat: r.anyChat === true,
    }
    if (!rule.keywords.length) throw new Error('"' + rule.name + '" needs at least one keyword')
    if (rule.action === 'reply' && !rule.reply && !rule.useAI) throw new Error('"' + rule.name + '" needs a reply text or "AI writes it"')
    return rule
  })
}

// ---------------------------------------------------------------- the planner

export interface Plan {
  action: 'ignore' | 'reply' | 'handoff'
  mode: Mode
  reason: string
  source: 'ai' | 'canned' | 'away'
  cannedText?: string
  instruction?: string
  handoff?: { category: HandoffCategory; reason: string }
  ruleID?: string
  vip?: boolean
}

const ignore = (reason: string): Plan => ({ action: 'ignore', mode: 'approve', reason, source: 'ai' })

/**
 * Decide what to do with one incoming message: ignore it, flag it for you, or reply
 * (fixed text or AI) in ask-first or automatic mode.
 */
export function plan(opts: {
  settings: Settings
  chat: ChatSettings | undefined
  message: IncomingMessage
  noteToSelfChatID: string
  now: Date
  rules: KeywordRule[]
  /** when the away message was last sent to this chat (ms) */
  lastAwayAt?: number
}): Plan {
  const { settings, chat, message, now } = opts
  const pre = precheck(opts)
  if (pre) return ignore(pre)
  if (chat?.tag === 'blocked') return ignore('chat is blocked')
  const isGroup = chat?.type === 'group'
  if (isGroup && !settings.allowGroups) return ignore('groups disabled')
  const allowed = !!chat?.allowed || (!isGroup && settings.allowAllDirectChats && chat !== undefined)
  const vip = chat?.tag === 'vip'
  const sensitive = detectSensitive(message.text, settings.handoff)
  const chatMode = effectiveMode(settings, chat)

  // 1. keyword rules
  const rule = opts.rules.find(r => (allowed || r.anyChat) && ruleMatches(r, message.text))
  if (rule) {
    if (rule.action === 'ignore') return ignore('rule "' + rule.name + '"')
    if (rule.action === 'handoff') return { action: 'handoff', mode: 'approve', reason: 'rule "' + rule.name + '"', source: 'ai', handoff: { category: 'keyword', reason: 'rule "' + rule.name + '"' }, ruleID: rule.id, vip }
    let mode: Mode = rule.mode === 'chat' ? chatMode : rule.mode
    let reason = 'rule "' + rule.name + '"'
    if (sensitive || vip) {
      mode = 'approve'
      reason += sensitive ? ': needs you (' + sensitive.reason + ')' : ': VIP, ask first'
    }
    const canned = rule.reply && !rule.useAI ? fillTemplate(rule.reply, message.senderName ?? chat?.title) : undefined
    return {
      action: 'reply', mode, reason, source: canned ? 'canned' : 'ai', cannedText: canned,
      instruction: canned ? undefined : rule.aiInstruction || (rule.reply ? 'Base your reply on this: ' + rule.reply : undefined),
      handoff: sensitive ?? undefined, ruleID: rule.id, vip,
    }
  }

  const away = awayStatus(settings.away, now)
  const awayCooling = opts.lastAwayAt !== undefined && now.getTime() - opts.lastAwayAt < settings.away.cooldownHours * 3600_000

  // 2. chats the bot is not switched on for
  if (!allowed) {
    if (away && !isGroup && settings.away.includeAllDirectChats && chat && !awayCooling && !sensitive) {
      return awayPlan(settings, away, chatMode, message, chat, false, vip)
    }
    if (sensitive) return { action: 'handoff', mode: 'approve', reason: 'needs you: ' + sensitive.reason, source: 'ai', handoff: sensitive, vip }
    return ignore('chat not on allowlist')
  }

  // 3. away / busy
  if (away) {
    if (awayCooling) {
      if (sensitive) return { action: 'handoff', mode: 'approve', reason: 'needs you: ' + sensitive.reason, source: 'ai', handoff: sensitive, vip }
      return ignore('away message already sent recently')
    }
    const p = awayPlan(settings, away, chatMode, message, chat, settings.away.useAI, vip)
    if (sensitive || vip) {
      p.mode = 'approve'
      if (sensitive) p.handoff = sensitive
    }
    return p
  }

  // 4. quiet hours (existing behavior)
  let mode = chatMode
  let reason = mode === 'auto' ? 'auto mode' : 'approval mode'
  if (mode === 'auto' && isQuietTime(settings, now)) {
    if (settings.quietHours.behavior === 'skip') return ignore('quiet hours')
    mode = 'approve'
    reason = 'quiet hours: held for approval'
  }

  // 5. important / sensitive and VIP chats always come to you
  if (sensitive) {
    if (!settings.handoff.draftAnyway) return { action: 'handoff', mode: 'approve', reason: 'needs you: ' + sensitive.reason, source: 'ai', handoff: sensitive, vip }
    return { action: 'reply', mode: 'approve', reason: 'needs you: ' + sensitive.reason, source: 'ai', handoff: sensitive, vip }
  }
  if (vip && mode === 'auto') {
    mode = 'approve'
    reason = 'VIP: ask first'
  }
  return { action: 'reply', mode, reason, source: 'ai', vip }
}

function awayPlan(settings: Settings, away: 'away' | 'busy', mode: Mode, message: IncomingMessage, chat: ChatSettings | undefined, useAI: boolean, vip: boolean): Plan {
  const template = away === 'busy' ? settings.away.busyMessage : settings.away.message
  if (useAI) {
    return {
      action: 'reply', mode, reason: away + ' mode (AI)', source: 'away', vip,
      instruction: 'The owner is ' + (away === 'busy' ? 'busy' : 'away') + ' right now. Say so naturally, answer only simple things, and say they will reply properly later. Do not make plans or promises. Based on: ' + template,
    }
  }
  return { action: 'reply', mode, reason: away + ' mode', source: 'away', cannedText: fillTemplate(template, message.senderName ?? chat?.title), vip }
}

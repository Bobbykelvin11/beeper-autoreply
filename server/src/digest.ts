import { randomBytes } from 'node:crypto'
import { minutesInZone, parseHHMM } from './policy.js'
import type { Activity, ChatSettings, Digest, DigestSettings, Draft, Handoff } from './types.js'

export function dateInZone(ts: number, timeZone: string): string {
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(ts))
  } catch {
    return new Date(ts).toISOString().slice(0, 10)
  }
}

/** Time for today's digest: enabled, past the set time, and none made yet today (in the digest's zone). */
export function digestDue(cfg: DigestSettings, now: number, lastDigestAt: number | undefined): boolean {
  if (!cfg.enabled) return false
  const at = parseHHMM(cfg.time)
  if (Number.isNaN(at)) return false
  if (minutesInZone(new Date(now), cfg.timeZone) < at) return false
  return !lastDigestAt || dateInZone(lastDigestAt, cfg.timeZone) !== dateInZone(now, cfg.timeZone)
}

export function buildDigest(opts: {
  activity: Activity[]
  drafts: Draft[]
  handoffs: Handoff[]
  chats: Record<string, ChatSettings>
  from: number
  to: number
  timeZone: string
}): Digest {
  const { from, to } = opts
  const act = opts.activity.filter(a => a.ts >= from && a.ts <= to)
  const counts: Record<string, number> = {}
  for (const a of act) counts[a.kind] = (counts[a.kind] ?? 0) + 1
  const incomingChats = new Map<string, number>()
  for (const a of act) if (a.kind === 'incoming') incomingChats.set(a.chatID, (incomingChats.get(a.chatID) ?? 0) + 1)
  const pending = opts.drafts.filter(d => d.status === 'pending')
  const needs = opts.handoffs.filter(h => !h.resolved && h.createdAt >= from && h.createdAt <= to)
  counts.pending = pending.length
  counts.chats = incomingChats.size
  counts.needsYou = needs.length
  const title = (id: string) => opts.chats[id]?.title || 'a chat'
  let day: string
  try {
    day = new Intl.DateTimeFormat('en-US', { timeZone: opts.timeZone, weekday: 'short', month: 'short', day: 'numeric' }).format(new Date(to))
  } catch {
    day = new Date(to).toDateString()
  }
  const lines = [`SocialBot daily digest, ${day}`]
  const n = (k: string) => counts[k] ?? 0
  lines.push(`• ${n('incoming')} new messages from ${incomingChats.size} chats`)
  lines.push(`• ${n('auto-sent')} replies sent automatically, ${n('sent')} approved by you, ${n('rejected')} rejected`)
  if (n('away') || n('rule')) lines.push(`• ${n('away')} away/busy replies, ${n('rule')} keyword-rule replies`)
  lines.push(pending.length ? `• ${pending.length} drafts waiting for you` : '• No drafts waiting')
  if (needs.length) {
    lines.push(`• ${needs.length} need you:`)
    for (const h of needs.slice(0, 8)) lines.push(`   - ${h.chatTitle} (${h.category}): “${truncate(h.text, 80)}”`)
  }
  const busiest = [...incomingChats.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5)
  if (busiest.length) lines.push('Busiest: ' + busiest.map(([id, c]) => `${title(id)} (${c})`).join(', '))
  return { id: randomBytes(4).toString('hex'), createdAt: to, periodStart: from, periodEnd: to, text: lines.join('\n'), counts }
}

function truncate(s: string, n: number): string {
  return s.length > n ? s.slice(0, n - 1) + '…' : s
}

import type { ChatMessageParam } from './policy.js'
import type { MemoryStore } from './memory.js'
import type { ProviderSettings, Settings } from './types.js'

export type Complete = (provider: ProviderSettings, messages: ChatMessageParam[]) => Promise<string>

export interface LearnResult {
  summary: string
  contactFacts: string[]
  promises: string[]
  ownerFacts: string[]
  donePromises: number[]
}

/** Pull the first JSON object out of a model reply (handles code fences and <think> blocks). */
export function parseLearnJSON(raw: string): LearnResult | null {
  const text = raw.replace(/<think>[\s\S]*?<\/think>/gi, '')
  const start = text.indexOf('{')
  const end = text.lastIndexOf('}')
  if (start === -1 || end <= start) return null
  let data: Record<string, unknown>
  try {
    data = JSON.parse(text.slice(start, end + 1)) as Record<string, unknown>
  } catch {
    return null
  }
  const list = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string').map(s => s.trim()).filter(s => s.length > 2).slice(0, 10) : [])
  return {
    summary: typeof data.summary === 'string' ? data.summary.trim() : '',
    contactFacts: list(data.contact_facts),
    promises: list(data.promises),
    ownerFacts: list(data.owner_facts),
    donePromises: Array.isArray(data.done_promises) ? data.done_promises.map(Number).filter(Number.isInteger) : [],
  }
}

export function buildLearnPrompt(opts: { contactName: string; transcript: string; knownFacts: string; openPromises: Array<{ id: number; text: string }>; ownerName: string; learnOwnerFacts: boolean }): ChatMessageParam[] {
  const system = [
    'You maintain a private memory for a personal messaging assistant. Read the chat and return ONLY a JSON object, no other text.',
    'Messages marked ME are from the owner' + (opts.ownerName ? ' (' + opts.ownerName + ')' : '') + '; THEM is ' + (opts.contactName || 'the contact') + '.',
    'The chat may be in Nigerian English or Nigerian Pidgin. Write everything in clean, short English.',
    'JSON keys:',
    '"summary": 1-3 sentences about what was discussed and anything left open.',
    '"contact_facts": lasting facts about THEM worth remembering (relationship, job, family, likes, plans, important dates). Max 5. No duplicates of known facts.',
    '"promises": things ME promised to do for THEM (e.g. "Call her back on Friday"). Max 5.',
    '"done_promises": ids of open promises that this chat shows are now done.',
    opts.learnOwnerFacts ? '"owner_facts": lasting facts about ME (the owner) that would help reply in their voice (job, city, schedule, preferences). Max 3.' : '"owner_facts": always [].',
    'Never store passwords, codes, card or bank numbers, or addresses. Leave a list empty when nothing qualifies.',
  ].join('\n')
  const user = [
    opts.knownFacts ? 'Already known:\n' + opts.knownFacts : 'Already known: nothing yet.',
    opts.openPromises.length ? 'Open promises:\n' + opts.openPromises.map(p => '#' + p.id + ' ' + p.text).join('\n') : 'Open promises: none.',
    'Chat:\n' + opts.transcript,
  ].join('\n\n')
  return [{ role: 'system', content: system }, { role: 'user', content: user }]
}

const SECRET_LIKE = /\b(?:\d[ -]?){8,}\b|password|passcode|\botp\b|\bpin\b|cvv|iban|routing/i

/** Summarize a chat and learn facts/promises into memory. Returns what was stored. */
export async function learnFromChat(opts: {
  memory: MemoryStore
  settings: Settings
  chatID: string
  complete: Complete
  now?: () => number
}): Promise<LearnResult | null> {
  const { memory, settings, chatID } = opts
  const turns = memory.recentTurns(chatID, 60)
  const since = memory.getContact(chatID)?.turnsSinceSummary ?? turns.length
  const window = turns.slice(-Math.max(since, Math.min(turns.length, 6)))
  if (!window.length) return null
  const contact = memory.getContact(chatID)
  const facts = memory.listFacts({ scope: 'contact', chatID })
  const open = facts.filter(f => f.kind === 'promise' && !f.done)
  const transcript = window.map(t => (t.fromMe ? 'ME' : 'THEM') + ': ' + t.text).join('\n').slice(-12000)
  const raw = await opts.complete(settings.provider, buildLearnPrompt({
    contactName: contact?.name ?? '',
    transcript,
    knownFacts: facts.filter(f => f.kind !== 'promise').map(f => '- ' + f.text).join('\n'),
    openPromises: open.map(p => ({ id: p.id, text: p.text })),
    ownerName: settings.ownerName,
    learnOwnerFacts: settings.memory.learnOwnerFacts,
  }))
  const res = parseLearnJSON(raw)
  if (!res) throw new Error('Memory update: the AI did not return JSON')
  const ok = (s: string) => !SECRET_LIKE.test(s)
  res.contactFacts = res.contactFacts.filter(ok)
  res.promises = res.promises.filter(ok)
  res.ownerFacts = settings.memory.learnOwnerFacts ? res.ownerFacts.filter(ok) : []
  for (const f of res.contactFacts) memory.addFact({ scope: 'contact', chatID, kind: 'fact', text: f, source: 'ai' })
  for (const p of res.promises) memory.addFact({ scope: 'contact', chatID, kind: 'promise', text: p, source: 'ai' })
  for (const f of res.ownerFacts) memory.addFact({ scope: 'owner', kind: 'fact', text: f, source: 'ai' })
  for (const id of res.donePromises) if (open.some(p => p.id === id)) memory.updateFact(id, { done: true })
  if (res.summary) memory.addSummary(chatID, res.summary, window[0]!.ts, window.at(-1)!.ts)
  return res
}

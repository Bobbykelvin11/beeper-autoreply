import { test } from 'node:test'
import assert from 'node:assert/strict'
import { awayStatus, detectSensitive, fillTemplate, looksLikePidgin, plan, ruleMatches, sanitizeRules } from '../src/automation.js'
import { defaultSettings, mergeSettings } from '../src/defaults.js'
import { buildPrompt, languageInstruction } from '../src/policy.js'
import type { ChatSettings, IncomingMessage, KeywordRule, Settings } from '../src/types.js'

const NOW = new Date('2026-12-14T15:00:00Z') // Monday 10:00 in New York
const base = (over: Record<string, unknown> = {}): Settings => mergeSettings(defaultSettings({}), { enabled: true, ...over })
const chat = (over: Partial<ChatSettings> = {}): ChatSettings => ({ chatID: 'c1', title: 'Tobi Ade', network: 'WhatsApp', type: 'single', allowed: true, mode: 'default', instructions: '', tag: 'normal', ...over })
const msg = (text: string, over: Partial<IncomingMessage> = {}): IncomingMessage => ({ id: 'm1', chatID: 'c1', isSender: false, text, type: 'TEXT', timestamp: NOW.toISOString(), senderName: 'Tobi Ade', ...over })
const run = (settings: Settings, c: ChatSettings | undefined, text: string, rules: KeywordRule[] = [], lastAwayAt?: number) =>
  plan({ settings, chat: c, message: msg(text), noteToSelfChatID: 'nts', now: NOW, rules, lastAwayAt })
const rule = (over: Partial<KeywordRule>): KeywordRule => sanitizeRules([{ name: 'r', keywords: ['price'], reply: 'It is $20 {name}', ...over }])[0]!

test('sensitive: money, emergency, codes and legal are caught; normal chat is not', () => {
  const h = base().handoff
  assert.equal(detectSensitive('abeg send me 5k for transport', h)?.category, 'money')
  assert.equal(detectSensitive('Can you lend me $50?', h)?.category, 'money')
  assert.equal(detectSensitive('Mum is in the hospital, call me now', h)?.category, 'emergency')
  assert.equal(detectSensitive('what is the OTP they sent you', h)?.category, 'security')
  assert.equal(detectSensitive('the police came to the house', h)?.category, 'legal')
  assert.equal(detectSensitive('how far, you dey come today?', h), null)
  assert.equal(detectSensitive('I will pin the post later', { ...h, categories: { ...h.categories, security: false } }), null)
  assert.equal(detectSensitive('send me money', { ...h, enabled: false }), null)
  assert.equal(detectSensitive('the wedding is on', { ...h, extraKeywords: ['wedding'] })?.category, 'keyword')
})

test('pidgin detection needs real markers', () => {
  assert.equal(looksLikePidgin(['how far, wetin dey happen?']), true)
  assert.equal(looksLikePidgin(['abeg no vex', 'I dey come']), true)
  assert.equal(looksLikePidgin(['Are we still meeting at 7?', 'Great, see you then']), false)
  assert.match(languageInstruction(true), /Pidgin/)
  assert.match(languageInstruction(false), /clean, natural, correct English/)
})

test('prompt carries memory, instruction and language guidance', () => {
  const s = base({ ownerName: 'Bobby' })
  const msgs = buildPrompt({ settings: s, chat: chat(), history: [{ id: '1', isSender: false, text: 'how far', timestamp: '', sortKey: '1' }], memory: 'About Tobi:\n- Works at GTBank', instruction: 'Say the price is $20', pidgin: true })
  const sys = msgs[0]!.content
  assert.match(sys, /Works at GTBank/)
  assert.match(sys, /Say the price is \$20/)
  assert.match(sys, /Nigerian Pidgin/)
  assert.match(sys, /\(Bobby\)/)
})

test('away schedule handles overnight windows and weekdays', () => {
  const a = { ...base().away, scheduleEnabled: true, days: [1], start: '22:00', end: '07:00', timeZone: 'America/New_York' }
  assert.equal(awayStatus(a, new Date('2026-12-15T04:00:00Z')), 'away') // Mon 23:00 NY
  assert.equal(awayStatus(a, new Date('2026-12-15T10:00:00Z')), 'away') // Tue 05:00 NY, window started Monday
  assert.equal(awayStatus(a, new Date('2026-12-16T10:00:00Z')), null) // Wed 05:00 NY, Tuesday not in days
  assert.equal(awayStatus(a, NOW), null)
  assert.equal(awayStatus({ ...a, scheduleEnabled: false, status: 'busy' }, NOW), 'busy')
})

test('templates and rule matching', () => {
  assert.equal(fillTemplate('Hi {name}!', 'Tobi Ade'), 'Hi Tobi!')
  assert.equal(fillTemplate('Hi {name}!', '+2348012345678'), 'Hi there!')
  const r = rule({ keywords: ['price', 'how much'] })
  assert.equal(ruleMatches(r, 'How much is it?'), true)
  assert.equal(ruleMatches(r, 'priceless'), false)
  assert.equal(ruleMatches({ ...r, match: 'exact', keywords: ['hi'] }, 'Hi!'), true)
  assert.equal(ruleMatches({ ...r, match: 'starts-with', keywords: ['order'] }, 'order 2 please'), true)
  assert.equal(ruleMatches({ ...r, enabled: false }, 'price?'), false)
  assert.throws(() => sanitizeRules([{ name: 'x', keywords: [] }]), /keyword/)
  assert.throws(() => sanitizeRules([{ name: 'x', keywords: ['a'], action: 'reply' }]), /reply text/)
})

test('plan: per-chat mode switch (auto / ask first / off) and blocklist', () => {
  assert.equal(run(base({ defaultMode: 'approve' }), chat({ mode: 'auto' }), 'hello').mode, 'auto')
  assert.equal(run(base({ defaultMode: 'auto' }), chat({ mode: 'approve' }), 'hello').mode, 'approve')
  assert.equal(run(base({ defaultMode: 'auto' }), chat(), 'hello').mode, 'auto')
  assert.equal(run(base(), chat({ allowed: false }), 'hello').action, 'ignore')
  assert.equal(run(base(), chat({ tag: 'blocked' }), 'hello').reason, 'chat is blocked')
  assert.equal(run(base({ enabled: false }), chat(), 'hello').reason, 'bot is off')
})

test('plan: VIP is never auto-sent; sensitive messages always come to you', () => {
  const vip = run(base({ defaultMode: 'auto' }), chat({ tag: 'vip' }), 'hello')
  assert.equal(vip.mode, 'approve')
  assert.equal(vip.vip, true)
  const money = run(base({ defaultMode: 'auto' }), chat(), 'please send me money')
  assert.equal(money.action, 'reply')
  assert.equal(money.mode, 'approve')
  assert.equal(money.handoff?.category, 'money')
  const noDraft = run(base({ defaultMode: 'auto', handoff: { draftAnyway: false } }), chat(), 'there was an accident')
  assert.equal(noDraft.action, 'handoff')
  // chats that are off still get flagged when it is an emergency
  assert.equal(run(base(), chat({ allowed: false }), 'emergency!! call me').action, 'handoff')
})

test('plan: keyword rules (canned, AI, handoff, ignore, any chat)', () => {
  const canned = run(base({ defaultMode: 'auto' }), chat(), 'what is the price?', [rule({})])
  assert.equal(canned.source, 'canned')
  assert.equal(canned.cannedText, 'It is $20 Tobi')
  assert.equal(canned.mode, 'auto')
  const ai = run(base(), chat(), 'price', [rule({ useAI: true, aiInstruction: 'mention the promo' })])
  assert.equal(ai.source, 'ai')
  assert.equal(ai.instruction, 'mention the promo')
  assert.equal(run(base(), chat(), 'price', [rule({ action: 'ignore' })]).action, 'ignore')
  assert.equal(run(base(), chat(), 'price', [rule({ action: 'handoff' })]).action, 'handoff')
  assert.equal(run(base(), chat({ allowed: false }), 'price', [rule({})]).action, 'ignore')
  assert.equal(run(base(), chat({ allowed: false }), 'price', [rule({ anyChat: true })]).action, 'reply')
  assert.equal(run(base({ defaultMode: 'auto' }), chat(), 'price', [rule({ mode: 'approve' })]).mode, 'approve')
})

test('plan: away mode sends the away text once per cooldown', () => {
  const s = base({ defaultMode: 'auto', away: { status: 'away' } })
  const p = run(s, chat(), 'you there?')
  assert.equal(p.source, 'away')
  assert.equal(p.cannedText, 'Hey Tobi, I am away right now. I will get back to you as soon as I can.')
  assert.equal(run(s, chat(), 'hello?', [], NOW.getTime() - 3600_000).action, 'ignore')
  assert.equal(run(s, chat(), 'hello?', [], NOW.getTime() - 7 * 3600_000).source, 'away')
  const busyAI = run(base({ away: { status: 'busy', useAI: true } }), chat(), 'hey')
  assert.equal(busyAI.cannedText, undefined)
  assert.match(busyAI.instruction ?? '', /busy/)
  // direct chats that are off only get the away text when that option is on
  assert.equal(run(s, chat({ allowed: false }), 'hey').action, 'ignore')
  assert.equal(run(base({ away: { status: 'away', includeAllDirectChats: true } }), chat({ allowed: false }), 'hey').source, 'away')
})

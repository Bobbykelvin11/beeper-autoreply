import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Engine } from '../src/engine.js'
import { Store } from '../src/store.js'
import { MemoryStore } from '../src/memory.js'
import { mergeSettings } from '../src/defaults.js'
import { createApi } from '../src/api.js'
import { buildDigest, digestDue } from '../src/digest.js'
import { pushNotify } from '../src/push.js'
import type { Beeper } from '../src/beeper.js'
import type { ChatMessageParam } from '../src/policy.js'
import type { IncomingMessage } from '../src/types.js'

/** Engine wired to fakes only: a fake Beeper (records sends, never reaches a real chat), fake AI, fake push. */
function setup(opts: { mode?: 'approve' | 'auto'; ai?: string } = {}) {
  const store = new Store(mkdtempSync(join(tmpdir(), 'sb-')))
  store.state.settings = mergeSettings(store.state.settings, {
    enabled: true, defaultMode: opts.mode ?? 'approve', noteToSelf: { enabled: true, chatID: 'nts' },
    delay: { debounceSeconds: 0, minSeconds: 0, maxSeconds: 0, typing: false }, provider: { apiKey: 'fake-key' },
  })
  store.state.chats.c1 = { chatID: 'c1', title: 'Tobi Ade', network: 'WhatsApp', type: 'single', allowed: true, mode: 'default', instructions: '', tag: 'normal' }
  store.state.chats.c2 = { chatID: 'c2', title: 'Mum', network: 'Messenger', type: 'single', allowed: false, mode: 'default', instructions: '', tag: 'normal' }
  const sent: Array<{ chatID: string; text: string }> = []
  const pushes: Array<{ title: string; body: string; priority?: string }> = []
  const prompts: ChatMessageParam[][] = []
  const beeper = {
    hasToken: true,
    history: async () => [],
    send: async (chatID: string, text: string) => { sent.push({ chatID, text }); return { pendingMessageID: 'p' } },
    typing: async () => undefined,
    getChat: async () => null,
    listChats: async () => [],
  } as unknown as Beeper
  const memory = new MemoryStore(':memory:')
  const timers: Array<() => void> = []
  let t = Date.parse('2026-12-14T15:00:10Z')
  const engine = new Engine({
    store, beeper, memory,
    complete: async (_p, messages) => { prompts.push(messages); return opts.ai ?? 'Sure, see you at 7!' },
    now: () => t,
    setTimer: fn => { timers.push(fn); return setTimeout(() => undefined, 0) },
    push: async (title, body, priority) => { pushes.push({ title, body, priority }) },
  })
  const flush = async () => { while (timers.length) { timers.shift()!(); await new Promise(r => setImmediate(r)) } }
  let n = 0
  const msg = (text: string, over: Partial<IncomingMessage> = {}): IncomingMessage => ({ id: 'm' + ++n, chatID: 'c1', isSender: false, text, type: 'TEXT', timestamp: new Date(t - 5000).toISOString(), senderName: 'Tobi Ade', ...over })
  const toContacts = () => sent.filter(x => x.chatID !== 'nts')
  return { store, engine, memory, sent, toContacts, pushes, prompts, flush, msg, advance: (ms: number) => { t += ms } }
}

test('keyword rule sends a fixed reply automatically without calling the AI', async () => {
  const s = setup({ mode: 'auto' })
  s.store.state.rules = [{ id: 'r1r1r1r1', name: 'Price', enabled: true, keywords: ['price'], match: 'contains', action: 'reply', reply: 'Hi {name}, it is $20.', useAI: false, aiInstruction: '', mode: 'chat', anyChat: false }]
  await s.engine.onMessage(s.msg('what is the price?'))
  await s.flush()
  assert.deepEqual(s.toContacts(), [{ chatID: 'c1', text: 'Hi Tobi, it is $20.' }])
  assert.equal(s.prompts.length, 0)
  assert.equal(s.store.state.drafts[0]!.source, 'canned')
})

test('money message in an auto chat becomes a flagged draft, not a send', async () => {
  const s = setup({ mode: 'auto' })
  await s.engine.onMessage(s.msg('abeg send me 20k, e urgent'))
  await s.flush()
  assert.equal(s.toContacts().length, 0)
  const d = s.store.state.drafts[0]!
  assert.equal(d.status, 'pending')
  assert.match(d.handoff ?? '', /^(money|emergency)/)
  assert.equal(s.store.state.handoffs.length, 1)
  assert.ok(s.pushes.some(p => p.priority === 'high' && /needs you/.test(p.title)))
})

test('emergency in a chat that is OFF is flagged but never answered', async () => {
  const s = setup({ mode: 'auto' })
  await s.engine.onMessage(s.msg('there was an accident, call me now', { chatID: 'c2', senderName: 'Mum' }))
  await s.flush()
  assert.equal(s.toContacts().length, 0)
  assert.equal(s.store.state.drafts.length, 0)
  assert.equal(s.store.state.handoffs[0]!.chatTitle, 'Mum')
  assert.equal(s.store.state.handoffs[0]!.category, 'emergency')
})

test('away mode replies once, then stays quiet during the cooldown', async () => {
  const s = setup({ mode: 'auto' })
  s.store.state.settings.away.status = 'away'
  await s.engine.onMessage(s.msg('you there?'))
  await s.flush()
  s.advance(60_000)
  await s.engine.onMessage(s.msg('hello??'))
  await s.flush()
  assert.equal(s.toContacts().length, 1)
  assert.match(s.toContacts()[0]!.text, /^Hey Tobi, I am away/)
})

test('VIP chat in auto mode waits for approval; approve sends it', async () => {
  const s = setup({ mode: 'auto' })
  s.engine.updateChat('c1', { tag: 'vip' })
  await s.engine.onMessage(s.msg('dinner tonight?'))
  await s.flush()
  assert.equal(s.toContacts().length, 0)
  const d = s.store.state.drafts[0]!
  assert.ok(s.pushes.some(p => p.title.startsWith('⭐')))
  await s.engine.sendDraft(d.id, 'Yes! 8pm?')
  assert.deepEqual(s.toContacts(), [{ chatID: 'c1', text: 'Yes! 8pm?' }])
})

test('mode switch: off / ask first / auto per chat, and blocked chats are ignored', async () => {
  const s = setup({ mode: 'approve' })
  assert.equal(s.engine.updateChat('c2', { mode: 'auto' }).allowed, true)
  await s.engine.onMessage(s.msg('hi', { chatID: 'c2' }))
  await s.flush()
  assert.equal(s.toContacts().filter(x => x.chatID === 'c2').length, 1)
  assert.equal(s.engine.updateChat('c2', { mode: 'off' }).allowed, false)
  await s.engine.onMessage(s.msg('hi again', { chatID: 'c2' }))
  await s.flush()
  assert.equal(s.toContacts().filter(x => x.chatID === 'c2').length, 1)
  s.engine.updateChat('c1', { tag: 'blocked' })
  await s.engine.onMessage(s.msg('hello'))
  await s.flush()
  assert.equal(s.store.state.drafts.filter(d => d.chatID === 'c1').length, 0)
})

test('memory is recalled into the reply prompt; messages are logged for summaries', async () => {
  const s = setup({ mode: 'approve' })
  s.memory.addFact({ scope: 'owner', text: 'I am travelling to Lagos next week' })
  s.memory.addFact({ scope: 'contact', chatID: 'c1', kind: 'promise', text: 'Send Tobi the TikTok edit' })
  await s.engine.onMessage(s.msg('how far, wetin dey happen? the edit ready?'))
  await s.flush()
  const sys = s.prompts[0]![0]!.content
  assert.match(sys, /Send Tobi the TikTok edit/)
  assert.match(sys, /travelling to Lagos/)
  assert.match(sys, /Nigerian Pidgin/)
  const d = s.store.state.drafts[0]!
  await s.engine.sendDraft(d.id)
  const turns = s.memory.recentTurns('c1')
  assert.deepEqual(turns.map(x => x.fromMe), [false, true])
})

test('auto-learn runs after enough messages and stores the AI summary', async () => {
  const s = setup({ mode: 'approve', ai: '{"summary":"Planning a shoot on Friday.","contact_facts":["Is a photographer"],"promises":[],"owner_facts":[]}' })
  s.store.state.settings.memory.summarizeEvery = 4
  s.store.state.settings.enabled = false // just listening, no replies
  for (let i = 0; i < 4; i++) await s.engine.onMessage(s.msg('message ' + i))
  await new Promise(r => setTimeout(r, 20))
  assert.equal(s.memory.listSummaries('c1')[0]?.text, 'Planning a shoot on Friday.')
  assert.equal(s.memory.listFacts({ scope: 'contact', chatID: 'c1' })[0]?.text, 'Is a photographer')
})

test('AI skip token creates a handoff instead of a reply', async () => {
  const s = setup({ mode: 'auto', ai: '[[SKIP]]' })
  await s.engine.onMessage(s.msg('can we talk about the thing?'))
  await s.flush()
  assert.equal(s.store.state.drafts.length, 0)
  assert.equal(s.store.state.handoffs[0]!.category, 'ai')
})

test('daily digest: due once per local day; counts what the bot handled', async () => {
  const cfg = { enabled: true, time: '21:00', timeZone: 'America/New_York', sendToNoteToSelf: false, push: true }
  const nine = Date.parse('2026-12-15T02:30:00Z') // 21:30 NY
  assert.equal(digestDue(cfg, nine, undefined), true)
  assert.equal(digestDue(cfg, nine, nine - 10 * 60_000), false)
  assert.equal(digestDue(cfg, Date.parse('2026-12-14T20:00:00Z'), undefined), false)
  assert.equal(digestDue({ ...cfg, enabled: false }, nine, undefined), false)
  const s = setup({ mode: 'auto' })
  await s.engine.onMessage(s.msg('hi'))
  await s.flush()
  await s.engine.onMessage(s.msg('send me money', { chatID: 'c2', senderName: 'Mum' }))
  const d = await s.engine.runDigest(true)
  assert.ok(d)
  assert.equal(d.counts['auto-sent'], 1)
  assert.equal(d.counts.incoming, 2)
  assert.match(d.text, /1 need you/)
  assert.ok(s.pushes.some(p => p.title === 'SocialBot daily digest'))
  assert.match(buildDigest({ activity: [], drafts: [], handoffs: [], chats: {}, from: 0, to: 1, timeZone: 'UTC' }).text, /0 new messages/)
})

test('push via ntfy is off by default and never throws', async () => {
  let called = 0
  const f = (async () => { called++; return new Response('ok') }) as unknown as typeof fetch
  assert.equal(await pushNotify({ ntfyEnabled: false, ntfyServer: 'https://ntfy.sh', ntfyTopic: 'abcdefgh123', includeText: false }, 't', 'b', { fetchImpl: f }), false)
  assert.equal(await pushNotify({ ntfyEnabled: true, ntfyServer: 'https://ntfy.sh', ntfyTopic: 'bad topic!', includeText: false }, 't', 'b', { fetchImpl: f }), false)
  assert.equal(await pushNotify({ ntfyEnabled: true, ntfyServer: 'https://ntfy.sh', ntfyTopic: 'socialbot_x7Kq2vX9', includeText: false }, 'Draft ✅', 'b', { fetchImpl: f }), true)
  const boom = (async () => { throw new Error('offline') }) as unknown as typeof fetch
  assert.equal(await pushNotify({ ntfyEnabled: true, ntfyServer: 'https://ntfy.sh', ntfyTopic: 'socialbot_x7Kq2vX9', includeText: false }, 't', 'b', { fetchImpl: boom }), false)
  assert.equal(called, 1)
})

test('API: rules, memory, handoffs, away, chats and overview with the access key', async () => {
  const s = setup({ mode: 'approve' })
  const server = createApi({ store: s.store, beeper: { hasToken: true } as unknown as Beeper, engine: s.engine, memory: s.memory, secret: 'super-secret-key', status: () => ({ ok: 1 }), onSignedIn: () => undefined })
  await new Promise<void>(r => server.listen(0, '127.0.0.1', () => r()))
  const base = 'http://127.0.0.1:' + (server.address() as { port: number }).port
  const call = async (method: string, path: string, body?: unknown) => {
    const res = await fetch(base + path, { method, headers: { Authorization: 'Bearer super-secret-key' }, body: body ? JSON.stringify(body) : undefined })
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return { status: res.status, json: (await res.json()) as Record<string, any> }
  }
  try {
    assert.equal((await fetch(base + '/api/memory')).status, 401)
    const bad = await call('PUT', '/api/rules', { rules: [{ name: 'x', keywords: [] }] })
    assert.equal(bad.status, 400)
    const ok = await call('PUT', '/api/rules', { rules: [{ name: 'Hours', keywords: ['open'], reply: 'We open at 9' }] })
    assert.equal(ok.json.rules[0].mode, 'chat')
    const f = await call('POST', '/api/memory/facts', { scope: 'owner', text: 'Born on 4 July' })
    assert.equal(f.json.fact.text, 'Born on 4 July')
    const e = await call('PUT', '/api/memory/facts/' + f.json.fact.id, { pinned: true })
    assert.equal(e.json.fact.pinned, true)
    assert.equal((await call('POST', '/api/memory/facts', { scope: 'contact', chatID: '!abc:beeper.local', text: 'Likes jollof' })).status, 200)
    const c = await call('GET', '/api/memory/contacts/' + encodeURIComponent('!abc:beeper.local'))
    assert.equal(c.json.facts[0].text, 'Likes jollof')
    assert.equal((await call('DELETE', '/api/memory/facts/' + f.json.fact.id)).json.deleted, true)
    const mem = await call('GET', '/api/memory')
    assert.equal(mem.json.stats.facts, 1)
    const away = await call('POST', '/api/away', { status: 'busy' })
    assert.equal(away.json.away, 'busy')
    assert.equal((await call('POST', '/api/away', { status: 'nap' })).status, 400)
    const chat = await call('PUT', '/api/chats/c2', { mode: 'auto', tag: 'vip' })
    assert.equal(chat.json.chat.allowed, true)
    assert.equal(chat.json.chat.tag, 'vip')
    await s.engine.onMessage(s.msg('hospital now', { chatID: 'c1' }))
    const h = await call('GET', '/api/handoffs')
    assert.equal(h.json.handoffs.length, 1)
    await call('POST', '/api/handoffs/' + h.json.handoffs[0].id + '/resolve')
    assert.equal((await call('GET', '/api/handoffs')).json.handoffs.length, 0)
    const ov = await call('GET', '/api/overview')
    assert.equal(ov.json.rules, 1)
    assert.equal(ov.json.away, 'busy')
    assert.equal((await call('GET', '/api/backup')).status, 503)
    const dg = await call('POST', '/api/digests/run')
    assert.ok(dg.json.digest.text.includes('SocialBot daily digest'))
  } finally {
    server.close()
  }
})

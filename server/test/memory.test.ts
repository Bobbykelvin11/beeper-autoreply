import { test } from 'node:test'
import assert from 'node:assert/strict'
import { MemoryStore, rankFacts, tokenize } from '../src/memory.js'
import { buildLearnPrompt, learnFromChat, parseLearnJSON } from '../src/learn.js'
import { defaultSettings, mergeSettings } from '../src/defaults.js'

const mk = () => {
  let t = 1_000_000
  const m = new MemoryStore(':memory:', () => (t += 1000))
  return m
}

test('owner facts: add, dedupe, edit, pin, delete', () => {
  const m = mk()
  const a = m.addFact({ scope: 'owner', text: 'I live in West Warwick, Rhode Island' })
  const dup = m.addFact({ scope: 'owner', text: 'i live in west warwick rhode island!' })
  assert.equal(dup.id, a.id)
  assert.equal(m.listFacts({ scope: 'owner' }).length, 1)
  const e = m.updateFact(a.id, { text: 'I live in Rhode Island', pinned: true })
  assert.equal(e.text, 'I live in Rhode Island')
  assert.equal(e.pinned, true)
  assert.equal(m.deleteFact(a.id), true)
  assert.equal(m.listFacts().length, 0)
  assert.throws(() => m.addFact({ scope: 'owner', text: '   ' }), /empty/)
  assert.throws(() => m.addFact({ scope: 'contact', text: 'x' }), /chatID/)
})

test('contact memory: facts, promises, summaries, recall context, forget', () => {
  const m = mk()
  m.upsertContact('c1', { name: 'Tobi', network: 'WhatsApp' })
  m.setAbout('c1', 'My cousin in Lagos')
  m.addFact({ scope: 'contact', chatID: 'c1', text: 'Works at GTBank as an analyst' })
  m.addFact({ scope: 'contact', chatID: 'c1', text: 'Birthday is March 3' })
  const p = m.addFact({ scope: 'contact', chatID: 'c1', kind: 'promise', text: 'Send her the video edit on Friday' })
  m.addFact({ scope: 'owner', text: 'I edit short videos for TikTok' })
  m.addSummary('c1', 'Talked about the TikTok edit and her new job.', 1, 2)
  const ctx = m.recallContext('c1', 'when is the video edit coming?', 5)
  assert.match(ctx, /My cousin in Lagos/)
  assert.match(ctx, /Send her the video edit on Friday/)
  assert.match(ctx, /I edit short videos/)
  assert.match(ctx, /Earlier conversation summary/)
  m.updateFact(p.id, { done: true })
  assert.doesNotMatch(m.recallContext('c1', 'video', 5), /Promises/)
  const list = m.listContacts()
  assert.equal(list[0]!.factCount, 2)
  m.deleteContact('c1')
  assert.equal(m.getContact('c1'), undefined)
  assert.equal(m.listFacts({ scope: 'contact' }).length, 0)
  assert.equal(m.listFacts({ scope: 'owner' }).length, 1)
})

test('keyword search ranks relevant facts first', () => {
  const m = mk()
  m.addFact({ scope: 'owner', text: 'Favourite food is jollof rice' })
  m.addFact({ scope: 'owner', text: 'Works night shifts on weekends' })
  m.addFact({ scope: 'owner', text: 'Drives a Toyota Camry' })
  const hits = m.listFacts({ scope: 'owner', q: 'what food do you like, jollof?' })
  assert.equal(hits[0]!.text, 'Favourite food is jollof rice')
  assert.deepEqual(tokenize('The JOLLOF, rice!'), ['jollof', 'rice'])
  assert.equal(rankFacts(m.listFacts(), 'weekend shift')[0]!.fact.text, 'Works night shifts on weekends')
})

test('turn log counts toward the next summary and is capped', () => {
  const m = mk()
  for (let i = 0; i < 310; i++) m.addTurn({ chatID: 'c1', ts: i, fromMe: i % 2 === 0, sender: '', text: 'msg ' + i })
  assert.equal(m.stats().turns, 300)
  assert.equal(m.getContact('c1')!.turnsSinceSummary, 310)
  m.addSummary('c1', 'sum', 0, 1)
  assert.equal(m.getContact('c1')!.turnsSinceSummary, 0)
})

test('export / import round trip', () => {
  const a = mk()
  a.addFact({ scope: 'owner', text: 'Speaks Pidgin' })
  a.addFact({ scope: 'contact', chatID: 'c9', kind: 'promise', text: 'Call back' })
  a.addSummary('c9', 'hello', 1, 2)
  const b = mk()
  b.addFact({ scope: 'owner', text: 'old fact' })
  b.importAll(a.exportAll())
  assert.deepEqual(b.listFacts().map(f => f.text).sort(), ['Call back', 'Speaks Pidgin'])
  assert.equal(b.listSummaries('c9').length, 1)
  assert.throws(() => b.importAll({ version: 2 } as never), /backup/)
})

test('learning: parses AI JSON, stores facts/promises/summary, drops secrets, closes promises', async () => {
  const m = mk()
  const settings = mergeSettings(defaultSettings({}), { provider: { apiKey: 'test' } })
  m.upsertContact('c1', { name: 'Tobi' })
  const open = m.addFact({ scope: 'contact', chatID: 'c1', kind: 'promise', text: 'Call Tobi back' })
  m.addTurn({ chatID: 'c1', ts: 1, fromMe: false, text: 'how far, I start new work for GTBank', sender: 'Tobi' })
  m.addTurn({ chatID: 'c1', ts: 2, fromMe: true, text: 'Congrats! I will send you the edit tomorrow', sender: '' })
  let prompt = ''
  const res = await learnFromChat({
    memory: m, settings, chatID: 'c1',
    complete: async (_p, msgs) => {
      prompt = msgs.map(x => x.content).join('\n')
      return '\u0060\u0060\u0060json\n' + JSON.stringify({ summary: 'Tobi started at GTBank.', contact_facts: ['Works at GTBank', 'Her PIN is 1234'], promises: ['Send Tobi the edit tomorrow'], owner_facts: ['Edits videos'], done_promises: [open.id] }) + '\n\u0060\u0060\u0060'
    },
  })
  assert.ok(res)
  assert.match(prompt, /THEM: how far/)
  assert.match(prompt, /Nigerian Pidgin/)
  const facts = m.listFacts({ scope: 'contact', chatID: 'c1' }).map(f => f.text)
  assert.ok(facts.includes('Works at GTBank'))
  assert.ok(!facts.some(f => f.includes('PIN')))
  assert.ok(facts.includes('Send Tobi the edit tomorrow'))
  assert.equal(m.getFact(open.id)!.done, true)
  assert.equal(m.listFacts({ scope: 'owner' })[0]!.text, 'Edits videos')
  assert.equal(m.listSummaries('c1')[0]!.text, 'Tobi started at GTBank.')
  assert.equal(m.listFacts({ scope: 'contact', chatID: 'c1' }).filter(f => f.id !== open.id).every(f => f.source === 'ai'), true)
  assert.equal(parseLearnJSON('no json here'), null)
  assert.match(buildLearnPrompt({ contactName: 'A', transcript: 'x', knownFacts: '', openPromises: [], ownerName: '', learnOwnerFacts: false })[0]!.content, /"owner_facts": always \[\]/)
})

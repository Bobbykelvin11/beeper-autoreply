import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { decryptBackup, encryptBackup, GitHubBackup } from '../src/backup.js'
import { BackupManager } from '../src/backupjob.js'
import { MemoryStore } from '../src/memory.js'
import { Store } from '../src/store.js'

const PASS = 'correct-horse-battery'

/** In-memory fake of the few GitHub REST endpoints the backup uses. No network. */
function fakeGitHub(opts: { private?: boolean } = {}) {
  const files = new Map<string, { sha: string; text: string }>()
  const calls: string[] = []
  let n = 0
  const fetchImpl = (async (url: string, init: RequestInit = {}) => {
    const u = new URL(url)
    const method = init.method ?? 'GET'
    calls.push(method + ' ' + u.pathname)
    const auth = (init.headers as Record<string, string>).Authorization
    if (auth !== 'Bearer ghp_test') return new Response('{"message":"Bad credentials"}', { status: 401 })
    const m = /^\/repos\/me\/mem(?:\/contents\/?(.*))?$/.exec(u.pathname)
    if (!m) return new Response('{}', { status: 404 })
    const path = m[1]
    if (path === undefined) return Response.json({ private: opts.private !== false, full_name: 'me/mem' })
    if (method === 'PUT') {
      const body = JSON.parse(String(init.body)) as { content: string; sha?: string }
      const cur = files.get(path)
      if (cur && body.sha !== cur.sha) return new Response('{"message":"sha mismatch"}', { status: 409 })
      files.set(path, { sha: 'sha' + ++n, text: Buffer.from(body.content, 'base64').toString('utf8') })
      return Response.json({ content: { sha: 'sha' + n } }, { status: cur ? 200 : 201 })
    }
    if (path === '') return Response.json([...files.entries()].map(([name, f]) => ({ name, sha: f.sha, type: 'file' })))
    const f = files.get(path)
    if (!f) return new Response('{}', { status: 404 })
    return new Response(f.text, { status: 200 })
  }) as typeof fetch
  return { files, calls, fetchImpl }
}

test('encrypt / decrypt round trip; wrong passphrase fails; file hides the content', () => {
  const file = encryptBackup({ hello: 'secret memory about Tobi' }, PASS)
  assert.doesNotMatch(file, /Tobi/)
  assert.deepEqual(decryptBackup(file, PASS), { hello: 'secret memory about Tobi' })
  assert.throws(() => decryptBackup(file, 'wrong-passphrase-xx'), /Wrong passphrase/)
  assert.throws(() => encryptBackup({}, 'short'), /12 characters/)
  assert.throws(() => decryptBackup('{"format":"nope"}', PASS), /Not a SocialBot/)
})

test('GitHub client refuses public repos and bad repo names', async () => {
  const gh = fakeGitHub({ private: false })
  await assert.rejects(new GitHubBackup({ repo: 'me/mem', branch: 'main', path: 'b.json', token: 'ghp_test', fetchImpl: gh.fetchImpl }).check(), /public/)
  assert.throws(() => new GitHubBackup({ repo: 'not a repo', branch: 'main', path: 'b.json', token: 'x' }), /yourname/)
})

test('backup manager: backs up, updates in place, and restores onto a fresh server', async () => {
  const gh = fakeGitHub()
  let now = Date.parse('2026-12-13T12:00:00Z')
  const storeA = new Store(mkdtempSync(join(tmpdir(), 'bk-a-')))
  const memA = new MemoryStore(':memory:')
  memA.addFact({ scope: 'owner', text: 'Prefers clean English replies' })
  memA.addFact({ scope: 'contact', chatID: 'c1', kind: 'promise', text: 'Send Tobi the edit' })
  storeA.state.rules = [{ id: 'abcd1234', name: 'Price', enabled: true, keywords: ['price'], match: 'contains', action: 'reply', reply: '$20', useAI: false, aiInstruction: '', mode: 'chat', anyChat: false }]
  storeA.state.chats.c1 = { chatID: 'c1', title: 'Tobi', network: 'WhatsApp', type: 'single', allowed: true, mode: 'auto', instructions: '', tag: 'vip' }
  const a = new BackupManager(storeA, memA, PASS, { fetchImpl: gh.fetchImpl, now: () => now })
  assert.throws(() => a.configure({ enabled: true }), /repo name/)
  a.configure({ repo: 'https://github.com/me/mem.git', token: 'ghp_test', enabled: true, intervalHours: 6 })
  assert.equal(storeA.state.backup.repo, 'me/mem')
  assert.equal(a.status().hasToken, true)
  await a.tick()
  assert.equal(gh.files.size, 1)
  assert.ok(storeA.state.backup.lastBackupBytes > 100)
  const firstSha = [...gh.files.values()][0]!.sha
  now += 7 * 3600_000
  await a.tick()
  assert.notEqual([...gh.files.values()][0]!.sha, firstSha)
  assert.doesNotMatch([...gh.files.values()][0]!.text, /Tobi/)

  // fresh VM with the same access key
  const storeB = new Store(mkdtempSync(join(tmpdir(), 'bk-b-')))
  storeB.setSecrets({ githubBackupToken: 'ghp_test' })
  storeB.state.backup.repo = 'me/mem'
  const memB = new MemoryStore(':memory:')
  const b = new BackupManager(storeB, memB, PASS, { fetchImpl: gh.fetchImpl, now: () => now })
  assert.equal(await b.autoRestoreIfEmpty(), true)
  assert.deepEqual(memB.listFacts().map(f => f.text).sort(), ['Prefers clean English replies', 'Send Tobi the edit'])
  assert.equal(storeB.state.rules[0]!.name, 'Price')
  assert.equal(storeB.state.chats.c1!.tag, 'vip')
  assert.equal(storeB.state.chats.c1!.mode, 'auto')
  assert.equal(await b.autoRestoreIfEmpty(), false) // only once
  // wrong passphrase cannot read it
  const c = new BackupManager(new Store(mkdtempSync(join(tmpdir(), 'bk-c-'))), new MemoryStore(':memory:'), 'another-passphrase', { fetchImpl: gh.fetchImpl })
  c.configure({ repo: 'me/mem', token: 'ghp_test' })
  await assert.rejects(c.restore(), /Wrong passphrase/)
  assert.ok(gh.calls.every(x => !x.includes('api.github.com')))
})

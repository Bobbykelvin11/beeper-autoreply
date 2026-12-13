import { decryptBackup, encryptBackup, GitHubBackup, validRepo, type BackupStatus } from './backup.js'
import { mergeSettings } from './defaults.js'
import type { MemoryExport, MemoryStore } from './memory.js'
import type { Store } from './store.js'
import type { ChatSettings, Digest, Handoff, KeywordRule, Settings } from './types.js'

interface Snapshot {
  app: 'socialbot'
  createdAt: number
  memory: MemoryExport
  settings: Settings
  chats: Record<string, ChatSettings>
  rules: KeywordRule[]
  digests: Digest[]
  handoffs: Handoff[]
}

/** Schedules encrypted backups of the bot's memory and settings, and restores them. */
export class BackupManager {
  private lastAttempt = 0

  constructor(
    private readonly store: Store,
    private readonly memory: MemoryStore,
    private readonly passphrase: string,
    private readonly opts: { fetchImpl?: typeof fetch; now?: () => number; apiBase?: string } = {},
  ) {}

  private now(): number {
    return (this.opts.now ?? Date.now)()
  }

  status(): BackupStatus & { hasToken: boolean } {
    return { ...this.store.state.backup, hasToken: !!this.store.secrets.githubBackupToken }
  }

  configure(patch: { enabled?: unknown; repo?: unknown; branch?: unknown; path?: unknown; intervalHours?: unknown; token?: unknown }): BackupStatus & { hasToken: boolean } {
    const b = this.store.state.backup
    if (typeof patch.repo === 'string') {
      const repo = patch.repo.trim().replace(/^https:\/\/github\.com\//, '').replace(/\.git$/, '').replace(/\/+$/, '')
      if (repo && !validRepo(repo)) throw new Error('Repo must look like yourname/socialbot-memory')
      b.repo = repo
    }
    if (typeof patch.branch === 'string' && /^[A-Za-z0-9._/-]{1,100}$/.test(patch.branch.trim())) b.branch = patch.branch.trim()
    if (typeof patch.path === 'string' && /^[A-Za-z0-9_./-]{1,200}$/.test(patch.path.trim()) && !patch.path.includes('..')) b.path = patch.path.trim()
    if (typeof patch.intervalHours === 'number' && Number.isFinite(patch.intervalHours)) b.intervalHours = Math.min(168, Math.max(1, Math.round(patch.intervalHours)))
    if (typeof patch.token === 'string' && patch.token.trim() && !patch.token.startsWith('••••')) this.store.setSecrets({ githubBackupToken: patch.token.trim() })
    if (typeof patch.enabled === 'boolean') b.enabled = patch.enabled
    if (b.enabled && (!b.repo || !this.store.secrets.githubBackupToken)) throw new Error('Add the private repo name and a GitHub token first')
    this.store.scheduleSave()
    return this.status()
  }

  private client(): GitHubBackup {
    const b = this.store.state.backup
    return new GitHubBackup({ repo: b.repo, branch: b.branch, path: b.path, token: this.store.secrets.githubBackupToken ?? '', fetchImpl: this.opts.fetchImpl, apiBase: this.opts.apiBase })
  }

  snapshot(): Snapshot {
    const s = this.store.state
    return {
      app: 'socialbot',
      createdAt: this.now(),
      memory: this.memory.exportAll(),
      settings: s.settings,
      chats: s.chats,
      rules: s.rules,
      digests: s.digests.slice(-10),
      handoffs: s.handoffs.filter(h => !h.resolved).slice(-50),
    }
  }

  async check(): Promise<{ private: boolean; fullName: string }> {
    return this.client().check()
  }

  async runBackup(): Promise<BackupStatus & { hasToken: boolean }> {
    const b = this.store.state.backup
    try {
      const client = this.client()
      await client.check()
      const file = encryptBackup(this.snapshot(), this.passphrase)
      b.lastBackupBytes = await client.upload(file, 'SocialBot memory backup ' + new Date(this.now()).toISOString())
      b.lastBackupAt = this.now()
      b.lastError = ''
      this.store.log('info', 'Memory backed up to GitHub (' + Math.round(b.lastBackupBytes / 1024) + ' KB, encrypted)')
    } catch (err) {
      b.lastError = err instanceof Error ? err.message : String(err)
      this.store.log('warn', 'Backup failed: ' + b.lastError)
      throw err
    } finally {
      this.store.scheduleSave()
    }
    return this.status()
  }

  /** Restore memory, settings, chats and rules from the backup. */
  async restore(): Promise<{ restored: boolean; facts: number; contacts: number }> {
    const file = await this.client().download()
    if (!file) return { restored: false, facts: 0, contacts: 0 }
    const snap = decryptBackup<Snapshot>(file, this.passphrase)
    if (snap.app !== 'socialbot' || !snap.memory) throw new Error('Not a SocialBot backup')
    this.memory.importAll(snap.memory)
    const s = this.store.state
    const backupCfg = { ...s.backup }
    s.settings = mergeSettings(s.settings, snap.settings ?? {})
    for (const [id, c] of Object.entries(snap.chats ?? {})) s.chats[id] = { ...(s.chats[id] ?? c), allowed: c.allowed, mode: c.mode, instructions: c.instructions, tag: c.tag ?? 'normal' }
    if (Array.isArray(snap.rules)) s.rules = snap.rules
    if (Array.isArray(snap.digests) && !s.digests.length) s.digests = snap.digests
    if (Array.isArray(snap.handoffs) && !s.handoffs.length) s.handoffs = snap.handoffs
    s.backup = { ...backupCfg, lastRestoreAt: this.now(), lastError: '' }
    this.store.log('info', 'Restored memory from backup (' + snap.memory.facts.length + ' facts)')
    this.store.scheduleSave()
    return { restored: true, facts: snap.memory.facts.length, contacts: (snap.memory.contacts ?? []).length }
  }

  /** Called every few minutes: back up when the interval has passed. */
  async tick(): Promise<void> {
    const b = this.store.state.backup
    if (!b.enabled || !b.repo || !this.store.secrets.githubBackupToken) return
    if (this.now() - b.lastBackupAt < b.intervalHours * 3600_000) return
    if (this.now() - this.lastAttempt < 30 * 60_000) return
    this.lastAttempt = this.now()
    await this.runBackup().catch(() => undefined)
  }

  /** On a fresh VM with an empty memory, pull the last backup back in. */
  async autoRestoreIfEmpty(): Promise<boolean> {
    const b = this.store.state.backup
    if (!b.repo || !this.store.secrets.githubBackupToken || b.lastRestoreAt || !this.memory.isEmpty()) return false
    try {
      const r = await this.restore()
      if (!r.restored) {
        b.lastRestoreAt = this.now()
        this.store.scheduleSave()
      }
      return r.restored
    } catch (err) {
      b.lastError = 'Auto-restore failed: ' + (err instanceof Error ? err.message : String(err))
      this.store.log('warn', b.lastError)
      return false
    }
  }
}

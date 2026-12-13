import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from 'node:crypto'
import { gunzipSync, gzipSync } from 'node:zlib'

/**
 * Free off-server backup: the memory + settings snapshot is gzipped, encrypted with AES-256-GCM
 * (key from your passphrase via scrypt) and saved as one file in a PRIVATE GitHub repo you own.
 * GitHub only ever sees encrypted bytes. Restores automatically on a fresh VM.
 */

export interface BackupStatus {
  enabled: boolean
  repo: string
  branch: string
  path: string
  intervalHours: number
  lastBackupAt: number
  lastBackupBytes: number
  lastError: string
  lastRestoreAt: number
}

export function defaultBackupStatus(): BackupStatus {
  return { enabled: false, repo: '', branch: 'main', path: 'socialbot-memory.enc.json', intervalHours: 12, lastBackupAt: 0, lastBackupBytes: 0, lastError: '', lastRestoreAt: 0 }
}

const MAGIC = 'socialbot-backup'
const SCRYPT = { N: 1 << 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 }
export const MAX_BACKUP_BYTES = 40 * 1024 * 1024

export function encryptBackup(data: unknown, passphrase: string): string {
  if (!passphrase || passphrase.length < 12) throw new Error('Backup passphrase must be at least 12 characters')
  const salt = randomBytes(16)
  const iv = randomBytes(12)
  const key = scryptSync(passphrase, salt, 32, SCRYPT)
  const cipher = createCipheriv('aes-256-gcm', key, iv)
  const body = Buffer.concat([cipher.update(gzipSync(Buffer.from(JSON.stringify(data), 'utf8'))), cipher.final()])
  return JSON.stringify({ format: MAGIC, v: 1, kdf: 'scrypt', salt: salt.toString('base64'), iv: iv.toString('base64'), tag: cipher.getAuthTag().toString('base64'), data: body.toString('base64') })
}

export function decryptBackup<T = unknown>(file: string, passphrase: string): T {
  let env: { format?: string; v?: number; salt?: string; iv?: string; tag?: string; data?: string }
  try {
    env = JSON.parse(file)
  } catch {
    throw new Error('Backup file is not valid')
  }
  if (env.format !== MAGIC || env.v !== 1 || !env.salt || !env.iv || !env.tag || !env.data) throw new Error('Not a SocialBot backup file')
  const key = scryptSync(passphrase, Buffer.from(env.salt, 'base64'), 32, SCRYPT)
  const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(env.iv, 'base64'))
  decipher.setAuthTag(Buffer.from(env.tag, 'base64'))
  let plain: Buffer
  try {
    plain = Buffer.concat([decipher.update(Buffer.from(env.data, 'base64')), decipher.final()])
  } catch {
    throw new Error('Wrong passphrase (or the backup was changed)')
  }
  return JSON.parse(gunzipSync(plain).toString('utf8')) as T
}

export function validRepo(repo: string): boolean {
  return /^[A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100}$/.test(repo)
}

export class GitHubBackup {
  constructor(private readonly opts: { repo: string; branch: string; path: string; token: string; fetchImpl?: typeof fetch; apiBase?: string }) {
    if (!validRepo(opts.repo)) throw new Error('Repo must look like yourname/socialbot-memory')
    if (!opts.token) throw new Error('A GitHub token is needed for backups')
    if (!/^[A-Za-z0-9_./-]{1,200}$/.test(opts.path) || opts.path.includes('..')) throw new Error('Bad backup file path')
  }

  private get api(): string {
    return (this.opts.apiBase ?? 'https://api.github.com').replace(/\/+$/, '')
  }

  private async call(method: string, url: string, body?: unknown, accept = 'application/vnd.github+json'): Promise<Response> {
    return (this.opts.fetchImpl ?? fetch)(url, {
      method,
      headers: {
        Accept: accept,
        Authorization: 'Bearer ' + this.opts.token,
        'X-GitHub-Api-Version': '2022-11-28',
        'User-Agent': 'socialbot-backup',
        ...(body ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(60_000),
    })
  }

  /** Checks the token can see the repo and that the repo is private. */
  async check(): Promise<{ private: boolean; fullName: string }> {
    const res = await this.call('GET', this.api + '/repos/' + this.opts.repo)
    if (res.status === 404) throw new Error('Repo not found (or the token cannot see it): ' + this.opts.repo)
    if (!res.ok) throw new Error('GitHub HTTP ' + res.status)
    const data = (await res.json()) as { private?: boolean; full_name?: string }
    if (!data.private) throw new Error('That repo is public. Make it private first (backups only go to private repos).')
    return { private: true, fullName: String(data.full_name ?? this.opts.repo) }
  }

  /** sha of the existing backup file, from its folder listing (works for files over 1 MB). */
  async existingSha(): Promise<string | undefined> {
    const slash = this.opts.path.lastIndexOf('/')
    const dir = slash === -1 ? '' : this.opts.path.slice(0, slash)
    const name = this.opts.path.slice(slash + 1)
    const res = await this.call('GET', this.api + '/repos/' + this.opts.repo + '/contents/' + dir + '?ref=' + encodeURIComponent(this.opts.branch))
    if (res.status === 404) return undefined
    if (!res.ok) throw new Error('GitHub HTTP ' + res.status + ' listing the repo')
    const list = (await res.json()) as Array<{ name?: string; sha?: string; type?: string }> | Record<string, unknown>
    if (!Array.isArray(list)) return undefined
    return list.find(e => e.name === name && e.type === 'file')?.sha
  }

  async upload(fileText: string, message: string): Promise<number> {
    const bytes = Buffer.byteLength(fileText)
    if (bytes > MAX_BACKUP_BYTES) throw new Error('Backup is too big for one GitHub file (' + Math.round(bytes / 1e6) + ' MB)')
    const sha = await this.existingSha()
    const body: Record<string, unknown> = { message, content: Buffer.from(fileText, 'utf8').toString('base64'), branch: this.opts.branch }
    if (sha) body.sha = sha
    let res = await this.call('PUT', this.api + '/repos/' + this.opts.repo + '/contents/' + this.opts.path, body)
    if ((res.status === 404 || res.status === 422) && !sha) {
      // brand-new empty repo: let GitHub create the default branch
      delete body.branch
      res = await this.call('PUT', this.api + '/repos/' + this.opts.repo + '/contents/' + this.opts.path, body)
    }
    if (!res.ok) throw new Error('GitHub HTTP ' + res.status + ' saving the backup: ' + (await res.text()).slice(0, 200))
    return bytes
  }

  /** The backup file text, or undefined when there is no backup yet. */
  async download(): Promise<string | undefined> {
    const res = await this.call('GET', this.api + '/repos/' + this.opts.repo + '/contents/' + this.opts.path + '?ref=' + encodeURIComponent(this.opts.branch), undefined, 'application/vnd.github.raw+json')
    if (res.status === 404) return undefined
    if (!res.ok) throw new Error('GitHub HTTP ' + res.status + ' reading the backup')
    return res.text()
  }
}

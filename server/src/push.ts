import type { PushSettings } from './types.js'

/** Free push notification through ntfy (no account). Best effort: never throws. */
export async function pushNotify(cfg: PushSettings, title: string, body: string, opts: { priority?: 'default' | 'high'; fetchImpl?: typeof fetch } = {}): Promise<boolean> {
  if (!cfg.ntfyEnabled || !cfg.ntfyTopic || !/^[A-Za-z0-9_-]{8,64}$/.test(cfg.ntfyTopic)) return false
  const base = (cfg.ntfyServer || 'https://ntfy.sh').replace(/\/+$/, '')
  if (!/^https:\/\//.test(base)) return false
  try {
    const res = await (opts.fetchImpl ?? fetch)(base + '/' + cfg.ntfyTopic, {
      method: 'POST',
      headers: { Title: asciiHeader(title), Priority: opts.priority === 'high' ? 'high' : 'default', Tags: 'robot' },
      body: body.slice(0, 3000),
      signal: AbortSignal.timeout(15_000),
    })
    return res.ok
  } catch {
    return false
  }
}

function asciiHeader(s: string): string {
  return s.replace(/[^\x20-\x7e]/g, '').slice(0, 120) || 'SocialBot'
}

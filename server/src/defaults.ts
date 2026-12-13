import type { Settings } from './types.js'

export const DEFAULT_PERSONA =
  'You are replying on behalf of the account owner, in their own voice, to people they chat with. ' +
  'Keep the conversation going naturally. Be friendly, short and casual like a real text message.'

export const DEFAULT_STYLE = 'Short (1-2 sentences), casual, match the tone of the other person, no hashtags, emojis only if they use them.'

export const DEFAULT_AWAY = 'Hey {name}, I am away right now. I will get back to you as soon as I can.'
export const DEFAULT_BUSY = 'Hey {name}, I am a bit busy at the moment. I will reply properly soon.'

export function defaultSettings(env: NodeJS.ProcessEnv = process.env): Settings {
  return {
    enabled: false,
    defaultMode: 'approve',
    allowAllDirectChats: false,
    allowGroups: false,
    ownerName: '',
    persona: DEFAULT_PERSONA,
    style: DEFAULT_STYLE,
    languageAware: true,
    addAutoTag: false,
    autoTag: ' (auto-reply)',
    historyCount: 20,
    maxReplyChars: 600,
    quietHours: { enabled: false, start: '23:00', end: '07:00', timeZone: 'America/New_York', behavior: 'hold-for-approval' },
    away: {
      status: 'off',
      scheduleEnabled: false,
      days: [1, 2, 3, 4, 5],
      start: '22:00',
      end: '07:00',
      timeZone: 'America/New_York',
      message: DEFAULT_AWAY,
      busyMessage: DEFAULT_BUSY,
      useAI: false,
      cooldownHours: 6,
      includeAllDirectChats: false,
    },
    handoff: {
      enabled: true,
      categories: { money: true, emergency: true, security: true, legal: true },
      extraKeywords: [],
      draftAnyway: true,
    },
    digest: { enabled: true, time: '21:00', timeZone: 'America/New_York', sendToNoteToSelf: false, push: true },
    memory: { enabled: true, autoLearn: true, learnOwnerFacts: true, summarizeEvery: 12, recallLimit: 8 },
    push: { ntfyEnabled: false, ntfyServer: 'https://ntfy.sh', ntfyTopic: '', includeText: false },
    delay: { minSeconds: 20, maxSeconds: 90, debounceSeconds: 15, typing: true },
    rateLimits: { perChatPerHour: 6, globalPerHour: 30, minGapSecondsPerChat: 45 },
    provider: {
      baseURL: env.AI_BASE_URL || 'https://api.groq.com/openai/v1',
      apiKey: env.AI_API_KEY || '',
      model: env.AI_MODEL || 'openai/gpt-oss-120b',
      temperature: 0.7,
    },
    noteToSelf: { enabled: true, chatID: '' },
    draftTTLHours: 24,
  }
}

/** Deep-merge a partial settings patch onto settings, keeping only known keys and types. */
export function mergeSettings(base: Settings, patch: unknown): Settings {
  return deepMerge(base, patch) as Settings
}

function deepMerge(base: unknown, patch: unknown): unknown {
  if (patch === undefined) return base
  if (Array.isArray(base)) return mergeArray(base, patch)
  if (isPlainObject(base)) {
    if (!isPlainObject(patch)) return base
    const out: Record<string, unknown> = { ...base }
    for (const key of Object.keys(base)) {
      if (key in patch) out[key] = deepMerge(base[key], patch[key])
    }
    return out
  }
  if (typeof base === 'number') {
    const n = typeof patch === 'string' ? Number(patch) : patch
    return typeof n === 'number' && Number.isFinite(n) ? n : base
  }
  if (typeof base === 'boolean') return typeof patch === 'boolean' ? patch : base
  if (typeof base === 'string') return typeof patch === 'string' ? patch : base
  return base
}

/** Arrays of numbers or strings only (e.g. away days, extra keywords). Max 200 items. */
function mergeArray(base: unknown[], patch: unknown): unknown {
  if (!Array.isArray(patch)) return base
  const kind = base.length ? typeof base[0] : typeof patch[0]
  if (kind !== 'number' && kind !== 'string') return base
  const items = patch.filter(v => typeof v === kind && (kind !== 'number' || Number.isFinite(v as number)))
  return kind === 'string' ? (items as string[]).map(s => s.trim()).filter(Boolean).slice(0, 200).map(s => s.slice(0, 200)) : items.slice(0, 200)
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

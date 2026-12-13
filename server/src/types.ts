export type Mode = 'approve' | 'auto'
export type ChatMode = Mode | 'default'
/** normal = follows the rules; vip = never auto-sent, always flagged to you; blocked = the bot never touches it */
export type ChatTag = 'normal' | 'vip' | 'blocked'

export interface QuietHours {
  enabled: boolean
  /** "HH:MM" 24h */
  start: string
  end: string
  /** IANA zone, e.g. America/New_York */
  timeZone: string
  /** what happens to auto-mode replies during quiet hours */
  behavior: 'hold-for-approval' | 'skip'
}

export interface ProviderSettings {
  /** OpenAI-compatible base URL, e.g. https://api.groq.com/openai/v1 or http://127.0.0.1:11434/v1 */
  baseURL: string
  apiKey: string
  model: string
  temperature: number
}

/** Away / busy mode: a manual switch plus an optional weekly schedule. */
export interface AwaySettings {
  /** off = only the schedule can turn it on; away / busy = on right now */
  status: 'off' | 'away' | 'busy'
  scheduleEnabled: boolean
  /** 0 = Sunday ... 6 = Saturday */
  days: number[]
  start: string
  end: string
  timeZone: string
  /** fixed message; {name} is replaced by the contact's first name */
  message: string
  busyMessage: string
  /** true = let the AI write the away reply (still says you are away), false = send the fixed text */
  useAI: boolean
  /** do not repeat the away message to the same chat within this many hours */
  cooldownHours: number
  /** also answer direct chats that are not switched on (away text only, never AI chat) */
  includeAllDirectChats: boolean
}

export interface HandoffSettings {
  enabled: boolean
  /** money, emergencies, codes/passwords, legal/police... */
  categories: { money: boolean; emergency: boolean; security: boolean; legal: boolean }
  /** extra words that always need you */
  extraKeywords: string[]
  /** still prepare a draft for you to approve (never auto-sent) */
  draftAnyway: boolean
}

export interface DigestSettings {
  enabled: boolean
  /** local "HH:MM" */
  time: string
  timeZone: string
  sendToNoteToSelf: boolean
  push: boolean
}

export interface MemorySettings {
  enabled: boolean
  /** learn contact facts / promises / summaries from chats with the AI */
  autoLearn: boolean
  /** let the AI add facts about you (shown in the app so you can delete them) */
  learnOwnerFacts: boolean
  /** summarize a chat after this many new messages */
  summarizeEvery: number
  /** how many facts to put in each reply prompt */
  recallLimit: number
}

export interface PushSettings {
  /** free push through ntfy (ntfy.sh app on iPhone/Android, no account) */
  ntfyEnabled: boolean
  ntfyServer: string
  ntfyTopic: string
  /** include message text in the push (off = only "new draft from X") */
  includeText: boolean
}

export interface Settings {
  enabled: boolean
  defaultMode: Mode
  allowAllDirectChats: boolean
  allowGroups: boolean
  ownerName: string
  persona: string
  style: string
  /** read Nigerian English / Pidgin, write clean English unless the chat is in Pidgin */
  languageAware: boolean
  addAutoTag: boolean
  autoTag: string
  historyCount: number
  maxReplyChars: number
  quietHours: QuietHours
  away: AwaySettings
  handoff: HandoffSettings
  digest: DigestSettings
  memory: MemorySettings
  push: PushSettings
  delay: { minSeconds: number; maxSeconds: number; debounceSeconds: number; typing: boolean }
  rateLimits: { perChatPerHour: number; globalPerHour: number; minGapSecondsPerChat: number }
  provider: ProviderSettings
  noteToSelf: { enabled: boolean; chatID: string }
  draftTTLHours: number
}

export interface ChatSettings {
  chatID: string
  title: string
  network: string
  type: 'single' | 'group'
  allowed: boolean
  mode: ChatMode
  instructions: string
  tag?: ChatTag
}

/** A keyword trigger. Checked before the normal AI reply. */
export interface KeywordRule {
  id: string
  name: string
  enabled: boolean
  keywords: string[]
  match: 'contains' | 'exact' | 'starts-with'
  /** reply = send text / AI reply; handoff = flag for you; ignore = never answer these */
  action: 'reply' | 'handoff' | 'ignore'
  /** fixed reply text ({name} = contact first name). Empty + useAI = AI writes it. */
  reply: string
  useAI: boolean
  /** extra instruction for the AI when this rule fires */
  aiInstruction: string
  /** chat = follow the chat's mode; approve = always ask first; auto = send without asking */
  mode: 'chat' | 'approve' | 'auto'
  /** also fire in chats that are not switched on */
  anyChat: boolean
}

export type DraftStatus = 'pending' | 'sent' | 'rejected' | 'expired' | 'superseded' | 'failed'

export interface Draft {
  id: string
  chatID: string
  chatTitle: string
  network: string
  incomingText: string
  incomingMessageID: string
  text: string
  createdAt: number
  updatedAt: number
  status: DraftStatus
  reason: string
  error?: string
  /** ai | canned (keyword rule) | away */
  source?: 'ai' | 'canned' | 'away'
  /** set when the message looked important/sensitive */
  handoff?: string
  ruleID?: string
}

export type HandoffCategory = 'money' | 'emergency' | 'security' | 'legal' | 'keyword' | 'vip' | 'ai'

export interface Handoff {
  id: string
  chatID: string
  chatTitle: string
  network: string
  text: string
  category: HandoffCategory
  reason: string
  createdAt: number
  resolved: boolean
}

export type ActivityKind = 'incoming' | 'draft' | 'auto-sent' | 'sent' | 'rejected' | 'handoff' | 'away' | 'rule' | 'skipped'

export interface Activity {
  ts: number
  kind: ActivityKind
  chatID: string
}

export interface Digest {
  id: string
  createdAt: number
  periodStart: number
  periodEnd: number
  text: string
  counts: Record<string, number>
}

export interface LogEntry {
  ts: number
  level: 'info' | 'warn' | 'error'
  msg: string
  chatID?: string
}

export interface HistoryMessage {
  id: string
  isSender: boolean
  senderName?: string
  text: string
  timestamp: string
  sortKey: string
}

export interface IncomingMessage {
  id: string
  chatID: string
  isSender: boolean
  text: string
  type?: string
  timestamp: string
  senderName?: string
  isDeleted?: boolean
  isHidden?: boolean
}

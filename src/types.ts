export type Stage = 1 | 2 | 3 | 4

export type ChapterStatus =
  | 'empty'
  | 'drafting'
  | 'drafted'
  | 'checked'
  | 'polished'
  | 'done'

export interface StyleSample {
  id: string
  source: string
  text: string
  note: string
}

export interface CharacterCard {
  id: string
  name: string
  role: string
  motivation: string
  fear: string
  speech: string
  never: string
  notes?: string
}

export interface TimelineEvent {
  id: string
  time: string
  event: string
  note?: string
}

export interface WorldEntry {
  id: string
  title: string
  category: string
  content: string
  pending?: boolean
}

export interface ChapterSummary {
  chapter: number
  summary: string
}

export interface Foreshadow {
  id: string
  content: string
  plantedCh: number
  plannedCh: number
  status: 'open' | 'done'
}

export interface Direction {
  ending: string
  core: string
  avoid: string
  tone: string
  openQuestions?: string
}

export interface CanonEntry {
  id: string
  title: string
  category: string
  content: string
  source?: string
}

export interface CanonSource {
  id: string
  title: string
  url?: string
  /** 单页资料的完整正文；整本小说留空，正文在 originChapters。 */
  text: string
  kind: 'page' | 'book'
  chapterCount?: number
  words?: number
  createdAt: number
  /** AI 整理过的时间；没有值表示还是原始资料。 */
  organizedAt?: number
}

export interface Canon {
  sourceTitle: string
  sourceAuthor: string
  media?: string
  /** 原作资料的来源网址（网页 / 公开资料库），方便回头核对。 */
  sourceUrl?: string
  entries: CanonEntry[]
  /** 用户从网页/资料收集的原始文本；AI 再整理到 entries 的各个分类。 */
  sources?: CanonSource[]
}

export interface Bible {
  locks?: Record<string, boolean>
  styleTraits?: string
  timeline?: TimelineEvent[]
  styleSamples: StyleSample[]
  characters: CharacterCard[]
  worldEntries: WorldEntry[]
  chapterSummaries: ChapterSummary[]
  foreshadows: Foreshadow[]
  direction: Direction
}

export interface Decision {
  id: string
  question: string
  answer: string
  options: string[]
  note?: string
}

export interface ActChange {
  character: string
  from: string
  to: string
}

export interface Act {
  id: string
  status?: 'draft' | 'approved'
  name: string
  theme: string
  startCh: number
  endCh: number
  conflict: string
  climaxCh: number
  closeCh: number
  changes: ActChange[]
}

export interface Outline {
  chapter: number
  event: string
  characters: string[]
  emotionFrom: string
  emotionTo: string
  payoffs: string[]
  setups: string[]
  hook: string
  status: 'draft' | 'approved'
}

export interface Consistency {
  voice: string
  facts: string
  pacing: string
}

export interface Version {
  id: string
  ts: number
  label: string
  words: number
  text: string
}

export interface Chapter {
  locked?: boolean
  /** 确认发布：定稿锁文，收藏页只读已发布章节 */
  published?: boolean
  publishedAt?: number
  chapter: number
  title: string
  status: ChapterStatus
  draft: string
  final: string
  words: number
  consistency: Consistency
  updatedAt: number
  versions?: Version[]
  incomplete?: boolean
}

export interface CharacterState {
  name: string
  knows: string
  unknown: string
  mood: string
}

export interface Tracking {
  characterStates: CharacterState[]
}

export interface UpdatePlan {
  startDate: string
  weekdays: number[]
  perSession: number
  note: string
}

export interface SourceChapter {
  chapter: number
  title: string
  text: string
}

export interface Project {
  id: string
  userId: string
  title: string
  author: string
  genre: string
  sourceType: 'continue' | 'original'
  premise: string
  existingCount: number
  targetChapters: number
  wordsPerChapter: number
  stage: Stage
  bible: Bible
  canon?: Canon
  decisions?: Decision[]
  decisionsLocked?: boolean
  /** 创作模式：原创 / 粉丝续写（原作即起点）/ 同人（已有同人正文为主） */
  workMode?: 'original' | 'fan' | 'fanfic'
  creatorRole?: 'author' | 'fan'
  originWork?: {
    title: string
    author: string
    mode: 'ai' | 'name' | 'url' | 'file' | 'none'
    url?: string
    chapterCount?: number
    note?: string
  }
  acts: Act[]
  outlines: Outline[]
  chapters: Chapter[]
  tracking: Tracking
  plan: UpdatePlan
  sourceChapters: SourceChapter[]
  /** 是否收录到「我的收藏」 */
  favorite?: boolean
  /** 网址/文件收集到的原作全文；粉丝模式直接用 sourceChapters，同人模式存这里 */
  originChapters?: SourceChapter[]
  sourceTail: string
  createdAt: number
  updatedAt: number
  demo?: boolean
  preset?: 'demo' | 'real'
}

export interface UserSettings {
  provider: 'demo' | 'openai'
  baseUrl: string
  apiKey: string
  apiKeySet?: boolean
  model: string
  temperature: number
}

export interface User {
  id: string
  email: string
  name: string
  settings: UserSettings
  createdAt: number
}

/** 我的收藏里的电子书 / 平台收录作品（与写作项目分开存）。 */
export interface LibraryChapter {
  chapter: number
  title: string
  text: string
  published?: boolean
}

export interface LibraryBook {
  id: string
  title: string
  author: string
  genre?: string
  intro?: string
  sourceLabel?: string
  sourceUrl?: string
  chapters: LibraryChapter[]
  createdAt: number
  updatedAt: number
}

export interface AppState {
  users: User[]
  projects: Project[]
  currentUserId: string | null
  seeded: boolean
}

export interface ScanIssue {
  id: string
  type: '句式' | '比喻' | '对话' | '角色' | '事实' | '节奏'
  severity: 'high' | 'mid' | 'low'
  title: string
  detail: string
  excerpt: string
}

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant'
  content: string
}

export interface ScanReport {
  words: number
  paragraphs: number
  dialogueRatio: number
  metaphorPer1000: number
  avgSentence: number
  issues: ScanIssue[]
  score: number
}

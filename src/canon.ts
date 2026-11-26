import type { CanonEntry, Project, SourceChapter } from './types'

/** 原作资料分类：角色与时间线单独成组，避免只剩一条剧情简介。 */
export const CANON_CATEGORIES = [
  '角色',
  '时间线',
  '剧情',
  '音乐',
  '主题',
  '差异',
  '设定',
] as const

export type CanonGroupKey = 'chars' | 'timeline' | 'plot' | 'other'

export interface CanonGroup {
  key: CanonGroupKey
  label: string
  hint: string
  categories: string[]
}

export const CANON_GROUPS: CanonGroup[] = [
  {
    key: 'chars',
    label: '原作角色',
    hint: '角色名 + 人物介绍。不要只放演员 / 配音名单。',
    categories: ['角色'],
  },
  {
    key: 'timeline',
    label: '原作时间线',
    hint: '按故事发生顺序写事件，不是上映 / 连载信息。',
    categories: ['时间线'],
  },
  {
    key: 'plot',
    label: '剧情 · 主题 · 音乐 · 差异',
    hint: '关键剧情节点、主题、重要曲目，以及同人 AU 与原作的差异。',
    categories: ['剧情', '音乐', '主题', '差异'],
  },
  {
    key: 'other',
    label: '其他设定',
    hint: '世界观、组织、地点、能力边界等补充资料。',
    categories: ['设定'],
  },
]

export function canonGroupOf(category: string): CanonGroupKey {
  if (category === '角色') return 'chars'
  if (category === '时间线') return 'timeline'
  if (['剧情', '音乐', '主题', '差异'].includes(category)) return 'plot'
  return 'other'
}

export interface CanonGroupData {
  chars: CanonEntry[]
  timeline: CanonEntry[]
  plot: CanonEntry[]
  other: CanonEntry[]
}

export function groupCanonEntries(entries: CanonEntry[]): CanonGroupData {
  const groups: CanonGroupData = {
    chars: [],
    timeline: [],
    plot: [],
    other: [],
  }
  for (const e of entries) groups[canonGroupOf(e.category)].push(e)
  return groups
}

/* ------------------------------------------------------------------ */
/* 原作角色候选                                                        */
/* ------------------------------------------------------------------ */

const CAST_TITLE = /演员|配音|声优|主要角色表|角色与演员|cast/i
const GENERIC_TITLE =
  /^(主要)?(角色|人物|演员|配音|声优|角色表|人物表|主要角色与演员|主要角色|角色介绍)$/
const META_TIMELINE =
  /上映|播出|连载|字数|集数|片长|年份|更新时间|开播|出版|制作|发行|评分|导演|编剧|类型|别名/

function meaningfulLines(text: string): string[] {
  return String(text || '')
    .split(/\n+/)
    .map((x) => x.trim())
    .filter(Boolean)
}

/** 是不是「花江夏树 / 种田梨沙」这种演员、配音名单，而不是人物介绍。 */
export function looksLikeCastList(entry: CanonEntry): boolean {
  const lines = meaningfulLines(entry.content)
  if (!lines.length) return false
  const titleHit = CAST_TITLE.test(entry.title)
  const nameLike = lines.filter(
    (l) => l.length >= 1 && l.length <= 12 && !/[。！？；，、：:（）()]/.test(l),
  ).length
  if (lines.length >= 3 && nameLike >= lines.length * 0.75) return true
  if (titleHit && nameLike >= 1) return true
  // 一行里用顿号/斜杠排了 4 个以上短名字，也多半是名单
  const flat = lines.join('、')
  const pieces = flat.split(/[、/｜|]/).map((x) => x.trim()).filter(Boolean)
  return (
    titleHit &&
    pieces.length >= 4 &&
    pieces.every((p) => p.length <= 8 && !/[。！？]/.test(p))
  )
}

/** 上映、集数、连载字数这类元数据，不算故事时间线。 */
export function looksLikeMetaTimeline(entry: CanonEntry): boolean {
  const title = entry.title || ''
  const content = String(entry.content || '').trim()
  if (!content) return false
  const hasMeta = META_TIMELINE.test(title) || /^(年份|集数|片长|连载|字数|更新时间)/.test(content)
  const hasStory =
    /相遇|认识|去世|离开|重逢|告白|比赛|演奏|演出|住院|手术|毕业|吵架|和好|失去|决定|约定|真相|结局|开始|发生/.test(
      content,
    )
  return hasMeta && !hasStory
}

export interface CanonCharacterCandidate {
  key: string
  name: string
  role: string
  profile: string
  source: string
  entryId?: string
}

function stripRoleWords(content: string) {
  return content.replace(/^[^：:]{1,8}[：:]/, '').trim()
}

/**
 * 从原作资料里找出可加入角色卡的角色。
 * 只收「角色名 + 人物介绍」形态，跳过演员/配音名单。
 */
export function canonCharacterCandidates(
  project: Project,
): CanonCharacterCandidate[] {
  const entries = project.canon?.entries || []
  const out: CanonCharacterCandidate[] = []
  const seen = new Set<string>()
  const push = (c: CanonCharacterCandidate) => {
    const key = c.name.trim().toLowerCase()
    if (!key || seen.has(key)) return
    seen.add(key)
    out.push(c)
  }

  for (const entry of entries) {
    if (entry.category !== '角色' || looksLikeCastList(entry)) continue
    const title = entry.title.trim()
    const content = String(entry.content || '').trim()
    if (!title) continue

    if (title && !GENERIC_TITLE.test(title)) {
      push({
        key: entry.id,
        name: title.slice(0, 20),
        role: '原作角色',
        profile: content,
        source: entry.source || '原作资料库',
        entryId: entry.id,
      })
      continue
    }

    // 标题是「主要角色」时，尝试解析「角色名：介绍」的逐行格式。
    for (const line of meaningfulLines(content)) {
      const m = line.match(/^([^：:]{2,12})[：:](.+)$/)
      if (!m) continue
      const name = m[1].trim()
      if (/^(主角|配角|其它|其他|演员|配音)$/.test(name)) continue
      push({
        key: `${entry.id}:${name}`,
        name,
        role: '原作角色',
        profile: stripRoleWords(line),
        source: entry.source || '原作资料库',
        entryId: entry.id,
      })
    }
  }
  return out
}

export function canonHasStoryCharacters(project: Project): boolean {
  return canonCharacterCandidates(project).length > 0
}

export function canonHasStoryTimeline(project: Project): boolean {
  return (project.canon?.entries || []).some(
    (e) => e.category === '时间线' && !looksLikeMetaTimeline(e),
  )
}

export function canonCharacterNames(project: Project): string[] {
  return canonCharacterCandidates(project).map((c) => c.name)
}

/* ------------------------------------------------------------------ */
/* 原作资料 → 提示词                                                     */
/* ------------------------------------------------------------------ */

/**
 * 取原作全文样本：同人项目在 originChapters，粉丝续写在 sourceChapters。
 * 章数多时均匀抽样，保证开头、中段、结尾都有。
 */
export function canonCorpus(project: Project, maxChars = 20000): string {
  const sources = (project.canon?.sources || []).filter((s) =>
    String(s.text || '').trim(),
  )
  const sourceText = sources
    .map((s) => `【资料：${s.title}】\n${s.text}`)
    .join('\n\n')
  const chapters: SourceChapter[] = project.originChapters?.length
    ? project.originChapters
    : project.creatorRole === 'fan'
      ? project.sourceChapters
      : []
  let chapterText = ''
  if (chapters.length) {
    const cap = Math.max(1200, Math.floor(maxChars / Math.min(chapters.length, 8)))
    let picked: SourceChapter[]
    if (chapters.length <= 8) {
      picked = chapters
    } else {
      const indexes = new Set<number>([
        0,
        1,
        2,
        Math.floor(chapters.length * 0.3),
        Math.floor(chapters.length * 0.5),
        Math.floor(chapters.length * 0.7),
        chapters.length - 2,
        chapters.length - 1,
      ])
      picked = [...indexes]
        .filter((i) => i >= 0 && i < chapters.length)
        .sort((a, b) => a - b)
        .map((i) => chapters[i])
    }
    chapterText = picked
      .map(
        (c) =>
          `【第 ${c.chapter} 章 ${c.title || ''}】\n${String(c.text || '').slice(0, cap)}`,
      )
      .join('\n\n')
  }
  if (sourceText || chapterText) {
    const parts = [sourceText, chapterText].filter(Boolean)
    return parts.join('\n\n').slice(0, maxChars)
  }
  return (project.canon?.entries || [])
    .filter(
      (e) =>
        !(e.category === '角色' && looksLikeCastList(e)) &&
        !(e.category === '时间线' && looksLikeMetaTimeline(e)),
    )
    .map((e) => `【${e.category}】${e.title}：${e.content}`)
    .join('\n\n')
    .slice(0, maxChars)
}

/** 把原作条目整理成分组的提示词，角色和时间线优先。 */
export function canonPromptBlock(entries: CanonEntry[], maxChars = 4200): string {
  if (!entries.length) return ''
  // 演员表 / 上映信息对生成没有帮助，反而会把演员名当角色名；注入前先剔除。
  const usable = entries.filter(
    (e) =>
      !(e.category === '角色' && looksLikeCastList(e)) &&
      !(e.category === '时间线' && looksLikeMetaTimeline(e)),
  )
  if (!usable.length) return ''
  const groups = groupCanonEntries(usable)
  const order: { key: CanonGroupKey; label: string; list: CanonEntry[] }[] = [
    { key: 'chars', label: '原作角色', list: groups.chars },
    { key: 'timeline', label: '原作时间线', list: groups.timeline },
    { key: 'plot', label: '原作剧情、主题、音乐与差异', list: groups.plot },
    { key: 'other', label: '原作其他设定', list: groups.other },
  ]
  const parts: string[] = []
  for (const g of order) {
    if (!g.list.length) continue
    parts.push(
      `【${g.label}】\n` +
        g.list
          .map((e) => `- ${e.title}：${String(e.content || '').slice(0, 240)}`)
          .join('\n'),
    )
  }
  return parts.join('\n\n').slice(0, maxChars)
}

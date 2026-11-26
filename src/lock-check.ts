import type { Project } from './types'
import {
  canonCharacterNames,
  canonHasStoryCharacters,
  canonHasStoryTimeline,
  looksLikeCastList,
  looksLikeMetaTimeline,
} from './canon'

export type LockTab =
  | 'style'
  | 'chars'
  | 'world'
  | 'canon'
  | 'summary'
  | 'direction'

export const LOCK_LABELS: Record<LockTab, string> = {
  style: '文风与时间线',
  chars: '角色卡',
  world: '世界书',
  canon: '原作参照',
  summary: '章节摘要与伏笔',
  direction: '总体方向与创作决策',
}

export const LOCK_TABS: LockTab[] = [
  'style',
  'chars',
  'world',
  'canon',
  'summary',
  'direction',
]

export interface LockIssue {
  text: string
  /** 需要前往处理的档案页；用于「去处理」按钮。 */
  tab?: LockTab
  detail?: string
}

export interface LockCheck {
  blockers: LockIssue[]
  warnings: LockIssue[]
  ready: boolean
}

export interface LockImpact {
  tab: LockTab
  label: string
  /** 当前已锁定、会被本次修改影响的下游档案。 */
  lockedDownstream: LockTab[]
  /** 所有需要同步检查的下游档案（不论是否锁定）。 */
  related: LockTab[]
  writtenChapters: number
  approvedOutlines: number
  note: string
}

const isFanProject = (project: Project) =>
  Boolean(
    project.originWork ||
      project.canon ||
      project.creatorRole === 'fan' ||
      project.workMode === 'fan' ||
      project.workMode === 'fanfic',
  )

const hasCanonTab = (project: Project) => isFanProject(project)

const writtenChapters = (project: Project) =>
  project.chapters.filter((c) => (c.final || c.draft || '').trim().length > 0)

const labelList = (tabs: LockTab[]) => tabs.map((t) => LOCK_LABELS[t]).join('、')

function dedupeIssues(issues: LockIssue[]): LockIssue[] {
  const seen = new Set<string>()
  return issues.filter((i) => {
    const key = `${i.tab || ''}|${i.text}`
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

/**
 * 锁定前检查：先查当前档案是否完整，再查与其它档案的冲突 / 未确认项。
 * 返回 blockers 时禁止锁定；warnings 允许用户确认后继续。
 */
export function checkBibleLock(project: Project, tab: LockTab): LockCheck {
  const b = project.bible
  const blockers: LockIssue[] = []
  const warnings: LockIssue[] = []
  const blocked = (text: string, target?: LockTab, detail?: string) =>
    blockers.push({ text, tab: target, detail })
  const warn = (text: string, target?: LockTab, detail?: string) =>
    warnings.push({ text, tab: target, detail })

  if (tab === 'canon') {
    const entries = project.canon?.entries || []
    if (!entries.length) {
      blocked('原作资料库还是空的：先通过网址、资料或公开资料库补充原作内容。')
    }
    if (!project.canon?.sourceTitle?.trim()) {
      blocked('原作名还没填：请先写清这是哪部作品。')
    }
    if (!canonHasStoryCharacters(project)) {
      blocked(
        '还缺少原作角色：需要角色名＋人物介绍，演员 / 配音名单不算。',
        'canon',
        '点「AI 提取原作角色」或手动添加角色条目。',
      )
    }
    if (!canonHasStoryTimeline(project)) {
      blocked(
        '还缺少原作时间线：请按故事发生顺序补事件，上映 / 集数信息不算。',
        'canon',
        '点「AI 提取时间线」或手动添加时间线条目。',
      )
    }
    if (canonHasStoryCharacters(project)) {
      const cast = entries.filter(
        (e) => e.category === '角色' && looksLikeCastList(e),
      )
      for (const e of cast) {
        warn(
          `「${e.title}」看起来是演员 / 配音名单，不是人物介绍；建议改成「角色名：人物介绍」。`,
          'canon',
        )
      }
    }
    if (canonHasStoryTimeline(project)) {
      const meta = entries.filter(
        (e) => e.category === '时间线' && looksLikeMetaTimeline(e),
      )
      for (const e of meta) {
        warn(
          `「${e.title}」更像上映 / 连载信息，不是故事内时间线；可以换一条事件节点。`,
          'canon',
        )
      }
    }
    const pendingSources = (project.canon?.sources || []).filter(
      (s) => !s.organizedAt,
    )
    if (pendingSources.length) {
      warn(
        `还有 ${pendingSources.length} 条原始资料没有整理；先点「AI 整理原作资料」，把角色和时间线分到对应分类。`,
        'canon',
      )
    }
    const seen = new Map<string, string>()
    for (const e of entries) {
      const key = `${e.category}|${e.title.trim().toLowerCase()}`
      if (!key.endsWith('|') && seen.has(key)) {
        warn(`有重复条目「${e.title}」，建议合并，避免 AI 收到互相矛盾的两份资料。`, 'canon')
      } else if (e.title.trim()) {
        seen.set(key, e.id)
      }
      if (e.title.trim() && String(e.content || '').trim().length < 12) {
        warn(`条目「${e.title}」内容太短，AI 很难据此核对事实。`, 'canon')
      }
    }
  }

  if (tab === 'chars') {
    if (!b.characters.length) {
      blocked('还没有角色卡：至少为主角和对手各建一张。', 'chars')
    }
    const names = new Map<string, number>()
    b.characters.forEach((c, i) => {
      const name = c.name.trim()
      if (!name) {
        blocked(`第 ${i + 1} 张角色卡还没有名字。`, 'chars')
        return
      }
      const key = name.toLowerCase()
      names.set(key, (names.get(key) || 0) + 1)
      if (!c.never.trim()) {
        blocked(`「${name}」还没有写「绝不会做的事」——这是防 OOC 的必填项。`, 'chars')
      }
      const missing = [
        !c.role.trim() ? '身份 / 定位' : '',
        !c.motivation.trim() ? '此刻的动机' : '',
        !c.fear.trim() ? '此刻的恐惧' : '',
        !c.speech.trim() ? '说话习惯' : '',
      ].filter(Boolean)
      if (missing.length) {
        warn(`「${name}」还缺：${missing.join('、')}。可以点 AI 生成补全后再锁定。`, 'chars')
      }
    })
    for (const [name, count] of names) {
      if (count > 1) blocked(`角色名「${name}」重复出现 ${count} 次，AI 会分不清。`, 'chars')
    }

    if (isFanProject(project)) {
      if (!canonHasStoryCharacters(project)) {
        blocked(
          '原作资料库里还没有角色介绍（演员 / 配音名单不算），角色卡没有可对照的原作依据。',
          'canon',
          '先到「原作参照」补原作角色，再回来锁定角色卡。',
        )
      } else {
        const canonNames = canonCharacterNames(project)
        const missing = canonNames.filter(
          (name) =>
            !b.characters.some(
              (c) =>
                c.name.trim() === name ||
                (c.name.trim().length > 1 &&
                  (c.name.includes(name) || name.includes(c.name.trim()))),
            ),
        )
        if (missing.length) {
          warn(
            `原作角色 ${missing.slice(0, 5).join('、')}${missing.length > 5 ? ' 等' : ''} 还没有建卡；如果是你有意不写，可以忽略。`,
            'chars',
          )
        }
        const castNames = new Set(
          (project.canon?.entries || [])
            .filter((e) => looksLikeCastList(e))
            .flatMap((e) =>
              String(e.content || '')
                .split(/[\n、/｜|,，]/)
                .map((x) => x.trim())
                .filter(Boolean),
            ),
        )
        for (const c of b.characters) {
          if (castNames.has(c.name.trim())) {
            warn(
              `「${c.name}」看起来是演员 / 配音名字，不是角色名；请确认后再锁定。`,
              'chars',
            )
          }
        }
      }
    }
  }

  if (tab === 'chars' && hasCanonTab(project) && !project.bible.locks?.canon) {
    blocked(
      '「原作参照」还没有锁定。角色卡要对照原作角色，请先确认并锁定原作资料，再锁定角色。',
      'canon',
    )
  }

  if (tab === 'style') {
    if (!(b.styleTraits || '').trim()) {
      blocked('「文风特征」还是空的：AI 每次生成都会读它。', 'style')
    }
    if (!(b.timeline || []).length) {
      blocked('叙事时间线还是空的：至少补 5 个事件节点。', 'style')
    }
    if (!b.styleSamples.length) {
      blocked('还没有文风样本：至少放 1 段最有代表性的原文。', 'style')
    }
    const emptySamples = b.styleSamples.filter(
      (s) => !String(s.text || '').trim(),
    )
    if (emptySamples.length) {
      blocked(`有 ${emptySamples.length} 段文风样本还是空的。`, 'style')
    }
    if (b.styleSamples.length > 0 && b.styleSamples.length < 3) {
      warn('文风样本少于 3 段，生成时风格可能不稳定；建议补到 3—5 段。', 'style')
    }
    const noNote = b.styleSamples.filter(
      (s) => String(s.text || '').trim() && !String(s.note || '').trim(),
    )
    if (noNote.length) {
      warn(`有 ${noNote.length} 段样本还没写「这段好在哪」，批注会影响 AI 模仿的侧重点。`, 'style')
    }
    if ((b.timeline || []).length > 0 && (b.timeline || []).length < 3) {
      warn('时间线节点较少，建议补到 5—8 个，再锁定。', 'style')
    }
    const duplicateTimes = new Set<string>()
    const seenTimes = new Set<string>()
    for (const e of b.timeline || []) {
      const key = `${e.time.trim()}|${e.event.trim()}`
      if (key !== '|' && seenTimes.has(key)) duplicateTimes.add(e.time || e.event)
      seenTimes.add(key)
    }
    if (duplicateTimes.size) {
      warn(`时间线有重复节点：${[...duplicateTimes].slice(0, 3).join('、')}。`, 'style')
    }
  }

  if (tab === 'world') {
    if (!b.worldEntries.length) {
      blocked('世界书还是空的：至少补 1 条同人设定或与原作的差异。', 'world')
    }
    for (const e of b.worldEntries) {
      if (!String(e.title || '').trim()) blocked('有世界书条目还没有标题。', 'world')
      if (!String(e.content || '').trim()) {
        blocked(`世界书条目「${e.title || '未命名'}」还没有内容。`, 'world')
      }
    }
    const seen = new Set<string>()
    for (const e of b.worldEntries) {
      const key = e.title.trim().toLowerCase()
      if (!key) continue
      if (seen.has(key)) warn(`世界书条目「${e.title}」重复，建议合并。`, 'world')
      seen.add(key)
    }
    if (b.worldEntries.some((e) => e.pending)) {
      warn('还有标着「待确认」的世界书条目；锁定前最好确认掉。', 'world')
    }
  }

  if (tab === 'world' && hasCanonTab(project) && !project.bible.locks?.canon) {
    blocked(
      '「原作参照」还没有锁定。世界书里的 AU 差异要以原作为参照，请先锁定原作资料。',
      'canon',
    )
  }

  if (tab === 'summary') {
    for (const dep of ['style', 'chars', 'world'] as LockTab[]) {
      if (!project.bible.locks?.[dep]) {
        blocked(
          `「${LOCK_LABELS[dep]}」还没有锁定。摘要与伏笔会引用它，请先确认并锁定。`,
          dep,
        )
      }
    }
    const written = writtenChapters(project)
    const missing = written.filter((c) => {
      const s = b.chapterSummaries.find((x) => x.chapter === c.chapter)
      return !s || !String(s.summary || '').trim()
    })
    if (missing.length) {
      blocked(
        `已写的第 ${missing
          .slice(0, 6)
          .map((c) => c.chapter)
          .join('、')}${missing.length > 6 ? ' 等' : ''} 章还没有摘要；先补齐，后续生成才不会断线。`,
        'summary',
      )
    }
    if (!b.chapterSummaries.length && !b.foreshadows.length) {
      blocked('章节摘要和伏笔清单都是空的：至少补一项。', 'summary')
    }
    for (const f of b.foreshadows) {
      if (!String(f.content || '').trim()) blocked(`伏笔 ${f.id} 还没有内容。`, 'summary')
      if (
        Number.isFinite(f.plantedCh) &&
        Number.isFinite(f.plannedCh) &&
        f.plannedCh < f.plantedCh
      ) {
        blocked(`伏笔 ${f.id} 的计划回收章早于埋设章，时间顺序不成立。`, 'summary')
      }
    }
    const far = b.foreshadows.filter(
      (f) =>
        f.status !== 'done' &&
        Number.isFinite(f.plannedCh) &&
        f.plannedCh <= project.existingCount + 1,
    )
    if (far.length) {
      warn(
        `有 ${far.length} 条伏笔的计划回收章已经过去（${far
          .slice(0, 3)
          .map((f) => `第${f.plannedCh}章`)
          .join('、')}），确认是否还要保留。`,
        'summary',
      )
    }
    const unwrittenSummary = b.chapterSummaries.filter(
      (s) =>
        s.chapter > project.existingCount &&
        !written.some((c) => c.chapter === s.chapter),
    )
    if (unwrittenSummary.length) {
      warn(
        `有 ${unwrittenSummary.length} 条摘要对应的章节还没有正文（第 ${unwrittenSummary
          .slice(0, 3)
          .map((s) => s.chapter)
          .join('、')} 章），确认是计划还是误填。`,
        'summary',
      )
    }
  }

  if (tab === 'direction') {
    const decisions = project.decisions || []
    if (!decisions.length) {
      blocked('还没有创作决策：至少先定结局落点与核心问题。', 'direction')
    }
    const unanswered = decisions.filter((d) => !String(d.answer || '').trim())
    if (unanswered.length) {
      blocked(
        `还有 ${unanswered.length} 个创作决策没有定：${unanswered
          .slice(0, 4)
          .map((d) => d.question)
          .join('、')}${unanswered.length > 4 ? ' 等' : ''}。`,
        'direction',
        '可以点每条决策旁的「AI 给思路」，再改成你自己的决定。',
      )
    }
    const fields: [string, string][] = [
      ['结局落点', b.direction.ending],
      ['核心问题', b.direction.core],
      ['不要的东西', b.direction.avoid],
      ['整体语调', b.direction.tone],
    ]
    for (const [label, value] of fields) {
      if (!String(value || '').trim()) blocked(`「${label}」还是空的。`, 'direction')
    }
    const deps: LockTab[] = ['style', 'chars', 'world', 'summary']
    if (hasCanonTab(project)) deps.unshift('canon')
    for (const dep of deps) {
      if (!project.bible.locks?.[dep]) {
        blocked(
          `「${LOCK_LABELS[dep]}」还没有锁定。总体方向要以所有档案为准，请先确认并锁定它。`,
          dep,
        )
      }
    }
    if (b.direction.openQuestions?.trim()) {
      warn(
        '「待作者确认的问题」里还有内容；锁定后这些问题会一直作为开放项，建议先处理。',
        'direction',
      )
    }
  }

  return {
    blockers: dedupeIssues(blockers),
    warnings: dedupeIssues(warnings),
    ready: blockers.length === 0,
  }
}

const DOWNSTREAM: Record<LockTab, LockTab[]> = {
  style: ['summary', 'direction'],
  chars: ['summary', 'direction'],
  world: ['summary', 'direction'],
  canon: ['chars', 'world', 'summary', 'direction'],
  summary: ['direction'],
  direction: [],
}

export function lockImpact(project: Project, tab: LockTab): LockImpact {
  const related = DOWNSTREAM[tab]
  const lockedDownstream = related.filter((t) => project.bible.locks?.[t])
  const written = writtenChapters(project).length
  const approvedOutlines = project.outlines.filter(
    (o) => o.status === 'approved',
  ).length
  const pieces: string[] = []
  if (written) pieces.push(`${written} 章已有正文`)
  if (approvedOutlines) pieces.push(`${approvedOutlines} 章细纲已冻结`)
  const note = pieces.length
    ? `${pieces.join('、')}会引用这组档案；解锁并修改后，建议重新跑一次一致性检查。`
    : '这是后续生成的基础档案；修改后，已经生成的内容需要重新核对。'
  return {
    tab,
    label: LOCK_LABELS[tab],
    lockedDownstream,
    related,
    writtenChapters: written,
    approvedOutlines,
    note,
  }
}

/** 供界面显示：需要同步检查的下游档案名称。 */
export function relatedLabels(tab: LockTab): string {
  return labelList(DOWNSTREAM[tab])
}

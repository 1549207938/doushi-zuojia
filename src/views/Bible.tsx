import { useMemo, useState } from 'react'
import {
  AiButton,
  AiRatioControl,
  EditableText,
  LockButton,
  Lockable,
  Field,
  Icon,
  Modal,
  Progress,
  Tag,
  useToast,
} from '../components'
import {
  aiGenerate,
  aiGenerateCanonEntries,
  aiPolish,
  aiSuggestDecision,
  type CanonFocus,
} from '../ai-assist'
import type {
  Bible as BibleType,
  Canon,
  CanonEntry,
  CanonSource,
  Decision,
  Project,
} from '../types'
import type { ProjectStats } from '../lib'
import { uid, isAiConfigured, countWords } from '../lib'
import { extractBible, type ExtractResult } from '../extract'
import { useStore } from '../store'
import { api } from '../api'
import { navigate } from '../router'
import { collectFromUrl } from '../origin'
import { runWithAiRatio, useButtonRatio } from '../ai-ratio'
import {
  CANON_GROUPS,
  canonCharacterCandidates,
  canonCorpus,
  canonHasStoryCharacters,
  canonHasStoryTimeline,
  groupCanonEntries,
  looksLikeCastList,
  looksLikeMetaTimeline,
  type CanonCharacterCandidate,
} from '../canon'
import {
  LOCK_LABELS,
  checkBibleLock,
  lockImpact,
  type LockCheck,
  type LockTab,
} from '../lock-check'

const TABS = [
  { key: 'style', label: '文风样本库', short: '文风' },
  { key: 'chars', label: '角色卡', short: '角色' },
  { key: 'world', label: '世界书', short: '设定' },
  { key: 'canon', label: '原作参照', short: '原作' },
  { key: 'summary', label: '摘要与伏笔', short: '脉络' },
  { key: 'direction', label: '总体方向', short: '方向' },
]

export default function Bible({
  project,
  stats,
}: {
  project: Project
  stats: ProjectStats
}) {
  const { user, updateProject } = useStore()
  const { notify } = useToast()
  const aiConfigured = isAiConfigured(user!.settings)
  const [tab, setTab] = useState('style')
  const [extractOpen, setExtractOpen] = useState(false)
  const [extracting, setExtracting] = useState(false)
  const [extractResult, setExtractResult] = useState<ExtractResult | null>(null)
  const [canonBusy, setCanonBusy] = useState(false)
  const [canonPublicBusy, setCanonPublicBusy] = useState(false)
  const [canonSourceOpen, setCanonSourceOpen] = useState(false)
  const [canonSourceText, setCanonSourceText] = useState('')
  const [originIndex, setOriginIndex] = useState(0)
  const [summaryBusy, setSummaryBusy] = useState(false)
  const [canonFocusBusy, setCanonFocusBusy] = useState<CanonFocus | null>(null)
  const [canonSourceMode, setCanonSourceMode] = useState<'text' | 'url'>('url')
  const [canonUrl, setCanonUrl] = useState('')
  const [canonUrlBusy, setCanonUrlBusy] = useState<'page' | 'book' | null>(null)
  const [canonFetchMsg, setCanonFetchMsg] = useState('')
  const [canonSourceUrl, setCanonSourceUrl] = useState('')
  const [canonFetchedTitle, setCanonFetchedTitle] = useState('')
  const [canonSourceKind, setCanonSourceKind] = useState<'page' | 'book'>('page')
  const [canonSourceChapterCount, setCanonSourceChapterCount] = useState(0)
  const [organizeBusy, setOrganizeBusy] = useState(false)
  const [sourcesOpen, setSourcesOpen] = useState(
    () => (project.canon?.entries?.length || 0) === 0,
  )
  const [expandedSourceId, setExpandedSourceId] = useState<string | null>(null)
  const [charPickOpen, setCharPickOpen] = useState(false)
  const [charPicked, setCharPicked] = useState<string[]>([])
  const [charExtractBusy, setCharExtractBusy] = useState(false)
  const [decisionBusy, setDecisionBusy] = useState<string | null>(null)
  const [decisionBatchRatio, setDecisionBatchRatio] = useButtonRatio(
    'decision:batch',
  )
  const [lockDialog, setLockDialog] = useState<{
    mode: 'lock' | 'unlock'
    tab: LockTab
    check?: LockCheck
  } | null>(null)
  const [unlockTogether, setUnlockTogether] = useState<LockTab[]>([])
  const b = project.bible
  // 原创项目没有“原作参照”：只有同人/粉丝项目（有原作或原作条目）才显示该页。
  const hasCanon = Boolean(
    project.originWork ||
      project.canon ||
      project.creatorRole === 'fan' ||
      project.workMode === 'fan' ||
      project.workMode === 'fanfic',
  )
  const tabs = TABS.filter((t) => t.key !== 'canon' || hasCanon)
  const canonEntries = project.canon?.entries || []
  const canonSources = project.canon?.sources || []
  const pendingSources = canonSources.filter((s) => !s.organizedAt).length
  const canonSettingCount = canonEntries.filter(
    (e) =>
      ['设定', '差异'].includes(e.category) &&
      e.title.trim() &&
      e.content.trim(),
  ).length
  const decisionTotal = (project.decisions || []).length
  const answeredDecisionCount = (project.decisions || []).filter((d) =>
    d.answer.trim(),
  ).length
  const canonGroups = useMemo(
    () => groupCanonEntries(canonEntries),
    [canonEntries],
  )
  const canonCharEntries = canonGroups.chars.filter(
    (e) => !looksLikeCastList(e),
  )
  const canonTimelineEntries = canonGroups.timeline.filter(
    (e) => !looksLikeMetaTimeline(e),
  )
  const charCandidates = useMemo(
    () => canonCharacterCandidates(project),
    [project],
  )

  // 粉丝模式：sourceChapters 就是原作全文；同人模式：原作全文单独存在 originChapters。
  const originFull = useMemo(() => {
    if (project.originChapters?.length) return project.originChapters
    if (project.creatorRole === 'fan') return project.sourceChapters
    return []
  }, [project.originChapters, project.creatorRole, project.sourceChapters])
  const originWords = useMemo(
    () => originFull.reduce((n, c) => n + countWords(c.text), 0),
    [originFull],
  )
  const originAt =
    originFull[Math.min(originIndex, Math.max(0, originFull.length - 1))]

  const patch = (fn: (b: BibleType) => BibleType) =>
    updateProject(project.id, (p) => ({ ...p, bible: fn(p.bible) }))

  const patchCanon = (fn: (c: Canon) => Canon) =>
    updateProject(project.id, (p) => ({
      ...p,
      canon: fn(
        p.canon || {
          sourceTitle: '原作',
          sourceAuthor: '',
          entries: [],
        },
      ),
    }))

  const patchDecision = (id: string, answer: string) =>
    updateProject(project.id, (p) => ({
      ...p,
      decisions: (p.decisions || []).map((d) =>
        d.id === id ? { ...d, answer } : d,
      ),
    }))

  // 摘要优先依据已经写出来的正文；没有正文时才退回导入/收集的原作章节。
  const chapterTextOf = (chapter: number) => {
    const written = project.chapters.find((c) => c.chapter === chapter)
    const text = (written?.final || written?.draft || '').trim()
    if (text) return text
    return project.sourceChapters.find((c) => c.chapter === chapter)?.text || ''
  }

  const summarizeWritten = async () => {
    const targets = project.chapters
      .filter((c) => (c.final || c.draft).trim())
      .filter(
        (c) =>
          !b.chapterSummaries.find(
            (s) => s.chapter === c.chapter && s.summary.trim(),
          ),
      )
      .slice(0, 10)
    if (!targets.length) {
      notify('已写章节都有摘要了；没写过的章节不会凭空生成摘要', 'warn')
      return
    }
    setSummaryBusy(true)
    try {
      const next = b.chapterSummaries.map((s) => ({ ...s }))
      for (const c of targets) {
        const text = (c.final || c.draft || '').trim()
        const v = await aiGenerate({
          settings: user!.settings,
          project,
          task: 'summary',
          label: `第 ${c.chapter} 章摘要`,
          current: '',
          extra: {
            章节: `第 ${c.chapter} 章`,
            原文: text.slice(0, 1800),
          },
        })
        if (!v) continue
        const idx = next.findIndex((s) => s.chapter === c.chapter)
        if (idx >= 0) next[idx] = { ...next[idx], summary: v }
        else next.push({ chapter: c.chapter, summary: v })
      }
      next.sort((a, b) => a.chapter - b.chapter)
      patch((x) => ({ ...x, chapterSummaries: next }))
      notify(`已按已写正文补 ${targets.length} 章摘要`)
    } catch (e) {
      notify(`补摘要失败：${(e as Error).message}`, 'error')
    } finally {
      setSummaryBusy(false)
    }
  }

  const collectPublicCanon = async () => {
    const currentTitle = project.canon?.sourceTitle?.trim() || ''
    const currentAuthor = project.canon?.sourceAuthor?.trim() || ''
    const title =
      (currentTitle && currentTitle !== '原作' ? currentTitle : '') ||
      project.originWork?.title?.trim() ||
      project.title
    if (!title?.trim()) {
      notify('请先把原作名称填到「原作参照」里', 'warn')
      return
    }
    setCanonPublicBusy(true)
    try {
      const r = await api.originInfo(
        title,
        currentAuthor || project.originWork?.author || '',
      )
      patchCanon((c) => ({
        ...c,
        sourceTitle:
          c.sourceTitle && c.sourceTitle !== '原作'
            ? c.sourceTitle
            : r.matchedTitle || title,
        sourceAuthor: c.sourceAuthor || r.sourceAuthor || '',
        entries: [
          ...c.entries,
          ...r.entries.map((e) => ({ id: uid(), ...e })),
        ],
      }))
      notify(`已从 ${r.sourceLabel} 补充 ${r.entries.length} 条，请核对来源`)
    } catch (e) {
      notify((e as Error).message, 'error')
    } finally {
      setCanonPublicBusy(false)
    }
  }

  const addCanonEntry = (category = '剧情') => {
    const title =
      category === '角色' ? '新角色' : category === '时间线' ? '新事件' : '新条目'
    patchCanon((c) => ({
      ...c,
      entries: [
        ...c.entries,
        { id: uid(), title, category, content: '', source: '' },
      ],
    }))
  }

  /** 合并原作条目：同名同类不重复，保留用户已经核对过的版本。 */
  const mergeCanonEntries = (
    incoming: { title: string; category: string; content: string; source: string }[],
  ) => {
    const existing = new Set(
      canonEntries
        .map((e) => `${e.category}|${e.title.trim().toLowerCase()}`)
        .filter((x) => !x.endsWith('|')),
    )
    const fresh = incoming.filter((e) => {
      const key = `${e.category}|${e.title.trim().toLowerCase()}`
      if (!e.title.trim() || existing.has(key)) return false
      existing.add(key)
      return true
    })
    if (fresh.length) {
      patchCanon((c) => ({
        ...c,
        entries: [...c.entries, ...fresh.map((e) => ({ id: uid(), ...e }))],
      }))
    }
    return fresh.length
  }

  const collectCanonFocus = async (focus: CanonFocus) => {
    if (!aiConfigured) {
      notify('请先在「设置」填写并保存 API Key', 'warn')
      return
    }
    setCanonFocusBusy(focus)
    try {
      const list = await aiGenerateCanonEntries({
        settings: user!.settings,
        project,
        corpus: canonCorpus(project, 18000),
        focus,
      })
      const added = mergeCanonEntries(list)
      if (added) {
        notify(
          focus === 'characters'
            ? `已从原作资料提取 ${added} 个角色，请核对人物介绍`
            : focus === 'timeline'
              ? `已从原作资料整理 ${added} 个时间线节点，请按故事顺序核对`
              : `已补充 ${added} 条原作资料，请核对`,
        )
      } else {
        notify('没有提取到新的条目；可以先通过「从资料生成」补一段原作资料', 'warn')
      }
    } catch (e) {
      notify((e as Error).message, 'error')
    } finally {
      setCanonFocusBusy(null)
    }
  }

  const fetchCanonSource = async (mode: 'page' | 'book') => {
    const url = canonUrl.trim()
    if (!url) {
      notify('请先粘贴网页网址', 'warn')
      return
    }
    setCanonUrlBusy(mode)
    setCanonFetchMsg(mode === 'book' ? '正在查找目录并抓取全部章节…' : '正在抓取网页正文…')
    try {
      if (mode === 'book') {
        const r = await collectFromUrl(url, (done, total) =>
          setCanonFetchMsg(`已抓取 ${done}/${total} 章…`),
        )
        setCanonSourceKind(r.singlePage ? 'page' : 'book')
        setCanonSourceChapterCount(r.singlePage ? 0 : r.chapters.length)
        const text = r.chapters
          .map((c) => `【第 ${c.chapter} 章 ${c.title}】\n${c.text}`)
          .join('\n\n')
          .slice(0, 60000)
        setCanonSourceText(text)
        setCanonSourceUrl(r.url)
        setCanonFetchedTitle(r.pageTitle || r.title || '')
        setCanonFetchMsg(
          r.singlePage
            ? `已抓取 1 页原作资料 · ${countWords(text).toLocaleString()} 字；可以提取条目了`
            : `已抓取 ${r.chapters.length} 章 · ${countWords(text).toLocaleString()} 字；可以提取条目了`,
        )
      } else {
        setCanonSourceKind('page')
        setCanonSourceChapterCount(0)
        const r = await api.collectUrl(url)
        setCanonSourceText(r.text || '')
        setCanonSourceUrl(r.url || url)
        setCanonFetchedTitle(r.title || '')
        setCanonFetchMsg(
          `已抓取「${r.title || '网页'}」约 ${countWords(r.text || '').toLocaleString()} 字；可以提取条目了`,
        )
      }
    } catch (e) {
      setCanonFetchMsg('')
      notify((e as Error).message, 'error')
    } finally {
      setCanonUrlBusy(null)
    }
  }

  const upsertCanonSource = (source: CanonSource) => {
    const list =
      source.kind === 'book'
        ? canonSources.filter((s) => s.kind !== 'book')
        : canonSources.slice()
    const index = source.url
      ? list.findIndex((s) => !!s.url && s.url === source.url)
      : -1
    let final = source
    if (index >= 0) {
      final = {
        ...list[index],
        ...source,
        id: list[index].id,
        createdAt: list[index].createdAt,
        organizedAt: undefined,
      }
    }
    const next =
      index >= 0
        ? list.map((s, i) => (i === index ? final : s))
        : [...list, final]
    patchCanon((c) => ({ ...c, sources: next }))
    setSourcesOpen(true)
    return final.id
  }

  const updateCanonSource = (id: string, patchValue: Partial<CanonSource>) =>
    patchCanon((c) => ({
      ...c,
      sources: (c.sources || []).map((s) =>
        s.id === id ? { ...s, ...patchValue } : s,
      ),
    }))

  const removeCanonSource = (id: string) => {
    patchCanon((c) => ({
      ...c,
      sources: (c.sources || []).filter((s) => s.id !== id),
    }))
    if (expandedSourceId === id) setExpandedSourceId(null)
  }

  const resetSourceModal = () => {
    setCanonSourceOpen(false)
    setCanonSourceText('')
    setCanonUrl('')
    setCanonFetchedTitle('')
    setCanonSourceUrl('')
    setCanonFetchMsg('')
    setCanonSourceChapterCount(0)
  }

  /** 把弹层里的正文原样存成一条原始资料，返回它的 id。 */
  const saveSourceFromModal = () => {
    const text = canonSourceText.trim()
    const title =
      canonFetchedTitle.trim() ||
      text.slice(0, 24).replace(/\s+/g, ' ').trim() ||
      '网页资料'
    const id = upsertCanonSource({
      id: uid(),
      title,
      url: canonSourceUrl || canonUrl.trim() || undefined,
      text: canonSourceKind === 'book' ? '' : text,
      kind: canonSourceKind,
      chapterCount:
        canonSourceKind === 'book' ? canonSourceChapterCount || undefined : undefined,
      words: countWords(text),
      createdAt: Date.now(),
    })
    patchCanon((c) => ({
      ...c,
      sourceUrl: canonSourceUrl || canonUrl.trim() || c.sourceUrl,
      sourceTitle:
        c.sourceTitle && c.sourceTitle !== '原作'
          ? c.sourceTitle
          : canonFetchedTitle || c.sourceTitle,
    }))
    return id
  }

  const saveCanonSourceOnly = () => {
    if (!canonSourceText.trim()) return
    saveSourceFromModal()
    resetSourceModal()
    notify('已保存到原始资料；进入原作参照后可以让 AI 整理')
  }

  const applyCanonSource = async () => {
    if (!canonSourceText.trim()) return
    const sourceId = saveSourceFromModal()
    setCanonBusy(true)
    try {
      const list = await aiGenerateCanonEntries({
        settings: user!.settings,
        project,
        sourceText: canonSourceText,
        focus: 'all',
      })
      const added = mergeCanonEntries(list)
      patchCanon((c) => ({
        ...c,
        sources: (c.sources || []).map((s) =>
          s.id === sourceId ? { ...s, organizedAt: Date.now() } : s,
        ),
      }))
      notify(
        added
          ? `已从资料提取 ${added} 条原作条目，请核对角色与时间线`
          : '提取完成，但没有新增条目；可能已经在资料库里了',
        added ? 'ok' : 'warn',
      )
      resetSourceModal()
    } catch (e) {
      notify(
        `资料已保存到原始资料，但提取失败：${(e as Error).message}`,
        'error',
      )
      resetSourceModal()
    } finally {
      setCanonBusy(false)
    }
  }

  const organizeCanon = async () => {
    if (!aiConfigured) return
    setOrganizeBusy(true)
    try {
      const existing = canonEntries
        .map((e) => `【已整理：${e.category}】${e.title}：${e.content}`)
        .join('\n')
      const material = [canonCorpus(project, 22000), existing]
        .filter(Boolean)
        .join('\n\n')
        .slice(0, 30000)
      if (!material.trim()) {
        notify('还没有可整理的原作资料，先添加网址或粘贴资料', 'warn')
        return
      }
      const list = await aiGenerateCanonEntries({
        settings: user!.settings,
        project,
        sourceText: material,
        focus: 'all',
      })
      const added = mergeCanonEntries(list)
      const counts = list.reduce<Record<string, number>>((acc, e) => {
        acc[e.category] = (acc[e.category] || 0) + 1
        return acc
      }, {})
      const summary = Object.entries(counts)
        .map(([k, v]) => `${k} ${v}`)
        .join(' · ')
      patchCanon((c) => ({
        ...c,
        entries: c.entries.filter((e) => e.title !== '原作资料（网页抓取）'),
        sources: (c.sources || []).map((s) => ({
          ...s,
          organizedAt: Date.now(),
        })),
      }))
      notify(
        added
          ? `AI 已整理 ${added} 条：${summary}；已按分类放好`
          : '这些资料已经整理过了，没有新增条目',
        added ? 'ok' : 'warn',
      )
      setSourcesOpen(false)
    } catch (e) {
      notify(`整理失败：${(e as Error).message}`, 'error')
    } finally {
      setOrganizeBusy(false)
    }
  }

  const toggleCharPick = (key: string) =>
    setCharPicked((prev) =>
      prev.includes(key) ? prev.filter((x) => x !== key) : [...prev, key],
    )

  const addPickedCanonCharacters = () => {
    if (b.locks?.chars) {
      notify('角色卡已锁定；先取消锁定，再把原作角色加进来', 'warn')
      return
    }
    const chosen = charCandidates.filter((c) => charPicked.includes(c.key))
    const existing = new Set(b.characters.map((c) => c.name.trim()))
    const fresh = chosen.filter((c) => !existing.has(c.name))
    if (!fresh.length) {
      notify(
        chosen.length
          ? '这些角色已经在角色卡里了'
          : '先勾选要加入的原作角色',
        'warn',
      )
      return
    }
    patch((x) => ({
      ...x,
      characters: [
        ...x.characters,
        ...fresh.map((c) => ({
          id: uid(),
          name: c.name,
          role: c.role || '原作角色',
          motivation: '',
          fear: '',
          speech: '',
          never: '',
          notes: c.profile,
        })),
      ],
    }))
    notify(
      `已从原作添加 ${fresh.length} 个角色；建议逐项点 AI 生成补全，再锁定角色卡`,
    )
    setCharPickOpen(false)
    setCharPicked([])
  }

  const extractCharactersForPicker = async () => {
    if (!aiConfigured) return
    setCharExtractBusy(true)
    try {
      const list = await aiGenerateCanonEntries({
        settings: user!.settings,
        project,
        corpus: canonCorpus(project, 18000),
        focus: 'characters',
      })
      const added = mergeCanonEntries(list)
      notify(
        added
          ? `已从原作补充 ${added} 个角色，勾选后加入角色卡`
          : '没有提取到新的原作角色',
        added ? 'ok' : 'warn',
      )
    } catch (e) {
      notify((e as Error).message, 'error')
    } finally {
      setCharExtractBusy(false)
    }
  }

  const openLock = (t: LockTab) =>
    setLockDialog({ mode: 'lock', tab: t, check: checkBibleLock(project, t) })

  const confirmLock = () => {
    if (!lockDialog || lockDialog.mode !== 'lock') return
    const t = lockDialog.tab
    patch((x) => ({ ...x, locks: { ...(x.locks || {}), [t]: true } }))
    if (t === 'direction') {
      updateProject(project.id, (p) => ({ ...p, decisionsLocked: true }))
    }
    setLockDialog(null)
    notify(`已锁定「${LOCK_LABELS[t]}」；后续生成会把它当作硬约束`)
  }

  const openUnlock = (t: LockTab) => {
    const impact = lockImpact(project, t)
    setUnlockTogether(impact.lockedDownstream)
    setLockDialog({ mode: 'unlock', tab: t })
  }

  const confirmUnlock = () => {
    if (!lockDialog || lockDialog.mode !== 'unlock') return
    const targets: LockTab[] = [lockDialog.tab, ...unlockTogether]
    patch((x) => {
      const locks = { ...(x.locks || {}) }
      for (const t of targets) locks[t] = false
      return { ...x, locks }
    })
    updateProject(project.id, (p) => ({
      ...p,
      decisionsLocked: targets.includes('direction') ? false : p.decisionsLocked,
    }))
    setLockDialog(null)
    notify(
      `已取消锁定：${targets.map((t) => LOCK_LABELS[t]).join('、')}；请同步修改相关档案，再重新锁定`,
    )
  }

  const suggestDecision = async (d: Decision) => {
    if (!aiConfigured) return
    if (
      d.answer.trim() &&
      !window.confirm('AI 会用一条新思路覆盖当前决定，之后你仍可以继续改。继续？')
    )
      return
    setDecisionBusy(d.id)
    try {
      const v = await aiSuggestDecision({
        settings: user!.settings,
        project,
        decision: d,
      })
      if (v) {
        patchDecision(d.id, v)
        notify('已填入 AI 思路；请按你的判断修改，最终以你写的内容为准')
      }
    } catch (e) {
      notify((e as Error).message, 'error')
    } finally {
      setDecisionBusy(null)
    }
  }

  const suggestAllDecisions = async () => {
    if (!aiConfigured) return
    const todo = (project.decisions || []).filter((d) => !d.answer.trim())
    if (!todo.length) {
      notify('所有决策都已填写；可以单条点「AI 给思路」换一个角度', 'warn')
      return
    }
    if (
      !window.confirm(
        `AI 将为 ${todo.length} 个还没定的决策各给一条思路，填入后你可以继续修改。继续？`,
      )
    )
      return
    setDecisionBusy('all')
    let done = 0
    let working = project
    try {
      for (const d of todo) {
        const v = await runWithAiRatio(decisionBatchRatio, () =>
          aiSuggestDecision({
            settings: user!.settings,
            project: working,
            decision: d,
          }),
        )
        if (!v) continue
        patchDecision(d.id, v)
        working = {
          ...working,
          decisions: (working.decisions || []).map((x) =>
            x.id === d.id ? { ...x, answer: v } : x,
          ),
        }
        done += 1
      }
      notify(`已为 ${done} 个决策填入 AI 思路；请逐条改成你的最终决定`)
    } catch (e) {
      notify((e as Error).message, 'error')
    } finally {
      setDecisionBusy(null)
    }
  }

  const addSample = () => {
    patch((x) => ({
      ...x,
      styleSamples: [
        ...x.styleSamples,
        { id: uid(), source: `第 ${x.styleSamples.length + 1} 段`, text: '', note: '' },
      ],
    }))
  }
  const addCharacter = () => {
    patch((x) => ({
      ...x,
      characters: [
        ...x.characters,
        {
          id: uid(),
          name: '新角色',
          role: '',
          motivation: '',
          fear: '',
          speech: '',
          never: '',
        },
      ],
    }))
  }
  const addWorld = () => {
    patch((x) => ({
      ...x,
      worldEntries: [
        ...x.worldEntries,
        { id: uid(), title: '新条目', category: '设定', content: '' },
      ],
    }))
  }
  const addForeshadow = () => {
    patch((x) => ({
      ...x,
      foreshadows: [
        ...x.foreshadows,
        {
          id: 'f' + (x.foreshadows.length + 1),
          content: '',
          plantedCh: 1,
          plannedCh: 15,
          status: 'open',
        },
      ],
    }))
  }

  const finish = () => {
    if (!stats.stage1) {
      notify('还有档案没填完：至少要有文风/角色卡/世界书/方向', 'warn')
      return
    }
    const unlocked = tabs.filter((t) => !b.locks?.[t.key as LockTab])
    if (
      unlocked.length &&
      !window.confirm(
        `还有 ${unlocked.map((t) => t.label).join('、')} 没有锁定。锁定后这份档案会成为后续生成的硬约束，建议先逐项检查并锁定。仍要进入第二阶段吗？`,
      )
    ) {
      return
    }
    updateProject(project.id, (p) => ({ ...p, stage: Math.max(p.stage, 2) as Project['stage'] }))
    notify('第一阶段完成，进入搭骨架')
    navigate(`/p/${project.id}/skeleton`)
  }

  const runExtract = async () => {
    if (!user) return
    setExtracting(true)
    setExtractResult(null)
    try {
      const result = await extractBible(project, user.settings)
      setExtractResult(result)
      if (result.usedDemo) {
        notify('演示模式只提取了文风候选与摘要；接入 API 可提取角色与设定', 'warn')
      }
    } catch (e) {
      notify(`提取失败：${(e as Error).message}`, 'error')
    } finally {
      setExtracting(false)
    }
  }

  const applyExtract = () => {
    if (!extractResult) return
    const r = extractResult
    patch((x) => ({
      ...x,
      styleTraits: x.locks?.style ? x.styleTraits : r.styleTraits || x.styleTraits,
      timeline: x.locks?.style ? x.timeline : r.timeline.length
        ? r.timeline.map((e, i) => ({
            id: uid(),
            time: e.time || `节点 ${i + 1}`,
            event: e.event,
            note: e.note,
          }))
        : x.timeline,
      styleSamples: x.locks?.style ? x.styleSamples : r.styleSamples.length
        ? r.styleSamples.map((s) => ({ id: uid(), ...s }))
        : x.styleSamples,
      characters: x.locks?.chars ? x.characters : r.characters.length
        ? r.characters.map((c) => ({ id: uid(), ...c }))
        : x.characters,
      worldEntries: x.locks?.world ? x.worldEntries : r.worldEntries.length
        ? r.worldEntries.map((w) => ({ id: uid(), ...w }))
        : x.worldEntries,
      chapterSummaries: x.locks?.summary ? x.chapterSummaries : r.chapterSummaries.length
        ? r.chapterSummaries
        : x.chapterSummaries,
      foreshadows: x.locks?.summary ? x.foreshadows : r.foreshadows.length
        ? r.foreshadows.map((f) => ({ ...f }))
        : x.foreshadows,
      direction: x.locks?.direction
        ? x.direction
        : r.direction
        ? {
            ending: r.direction.ending || x.direction.ending,
            core: r.direction.core || x.direction.core,
            avoid: r.direction.avoid || x.direction.avoid,
            tone: r.direction.tone || x.direction.tone,
            openQuestions:
              r.direction.openQuestions || x.direction.openQuestions,
          }
        : x.direction,
    }))
    setExtractOpen(false)
    setExtractResult(null)
    notify(
      Object.values(project.bible.locks || {}).some(Boolean)
        ? '已写入未锁定档案；锁定组已跳过'
        : '已写入续写圣经，请逐项校对后再开始续写',
    )
  }

  const fillCharactersFromCanon = () => {
    if (b.locks?.chars) {
      notify('角色卡已锁定；先取消锁定，再带入原作角色', 'warn')
      return
    }
    const candidates = canonCharacterCandidates(project)
    const existing = new Set(b.characters.map((c) => c.name.trim()))
    const fresh = candidates.filter((c) => !existing.has(c.name.trim()))
    if (!candidates.length) {
      notify('原作资料里还没有角色条目；先点「AI 整理原作资料」', 'warn')
      return
    }
    if (!fresh.length) {
      notify('原作角色都已在角色卡里了，可以去逐项补全', 'warn')
      return
    }
    if (
      !window.confirm(
        `将把 ${fresh.length} 个原作角色加入角色卡（保留现有 ${b.characters.length} 人）。加入后可以逐项用 AI 补全，再锁定。继续？`,
      )
    )
      return
    patch((x) => ({
      ...x,
      characters: [
        ...x.characters,
        ...fresh.map((c) => ({
          id: uid(),
          name: c.name,
          role: c.role || '原作角色',
          motivation: '',
          fear: '',
          speech: '',
          never: '',
          notes: c.profile,
        })),
      ],
    }))
    notify(`已从原作加入 ${fresh.length} 个角色，接下来补动机/说话习惯即可`)
    setTab('chars')
  }

  const fillWorldFromCanon = () => {
    if (b.locks?.world) {
      notify('世界书已锁定；先取消锁定，再带入原作设定', 'warn')
      return
    }
    const sourceEntries = canonEntries.filter(
      (e) =>
        ['设定', '差异'].includes(e.category) &&
        e.title.trim() &&
        e.content.trim(),
    )
    const existing = new Set(
      b.worldEntries.map((w) => w.title.trim().toLowerCase()),
    )
    const fresh = sourceEntries.filter((e) => {
      const title =
        e.category === '差异' ? `原作差异：${e.title}` : e.title
      return !existing.has(title.trim().toLowerCase())
    })
    if (!sourceEntries.length) {
      notify('原作资料里还没有可用的设定/差异条目；先 AI 整理原作资料', 'warn')
      return
    }
    if (!fresh.length) {
      notify('原作设定都已在世界书里了', 'warn')
      return
    }
    if (
      !window.confirm(
        `将把 ${fresh.length} 条原作设定/差异加入世界书，并标成「待确认」。你可以在世界书里确认后锁定。继续？`,
      )
    )
      return
    patch((x) => ({
      ...x,
      worldEntries: [
        ...x.worldEntries,
        ...fresh.map((e) => ({
          id: uid(),
          title:
            e.category === '差异' ? `原作差异：${e.title}` : e.title,
          category: '设定',
          content: `（原作资料）${e.content}`,
          pending: true,
        })),
      ],
    }))
    notify(`已加入 ${fresh.length} 条原作设定，去世界书逐条确认即可`)
    setTab('world')
  }

  const renderCanonEntry = (e: CanonEntry) => {
    const cast = e.category === '角色' && looksLikeCastList(e)
    const meta = e.category === '时间线' && looksLikeMetaTimeline(e)
    return (
    <div
      key={e.id}
      className={`card card-pad world-row canon-entry ${cast ? 'is-cast' : ''} ${meta ? 'is-meta' : ''}`}
    >
      <div className="world-head">
        <input
          className="input world-title"
          value={e.title}
          placeholder={e.category === '角色' ? '角色名' : '条目标题'}
          onChange={(ev) =>
            patchCanon((c) => ({
              ...c,
              entries: c.entries.map((it) =>
                it.id === e.id ? { ...it, title: ev.target.value } : it,
              ),
            }))
          }
        />
        <select
          className="input input-sm world-cat"
          value={e.category}
          onChange={(ev) =>
            patchCanon((c) => ({
              ...c,
              entries: c.entries.map((it) =>
                it.id === e.id ? { ...it, category: ev.target.value } : it,
              ),
            }))
          }
        >
          {['角色', '时间线', '剧情', '音乐', '主题', '差异', '设定'].map(
            (c) => (
              <option key={c}>{c}</option>
            ),
          )}
        </select>
        {cast && <Tag tone="gold">疑似演员表</Tag>}
        {meta && <Tag tone="gold">疑似上映信息</Tag>}
        <AiButton
                    ratioKey={`canon:${e.id}`}
          onGenerate={async () => {
            try {
              const v = await aiGenerate({
                settings: user!.settings,
                project,
                task: 'canon',
                skipContext: ['canon'],
                label: e.category === '角色' ? '原作角色' : '原作设定',
                current: e.content,
                extra: { 标题: e.title, 类别: e.category },
              })
              if (v)
                patchCanon((c) => ({
                  ...c,
                  entries: c.entries.map((it) =>
                    it.id === e.id ? { ...it, content: v } : it,
                  ),
                }))
            } catch (err) {
              notify((err as Error).message, 'error')
            }
          }}
          onPolish={async () => {
            try {
              const v = await aiPolish({
                settings: user!.settings,
                project,
                task: 'canon',
                skipContext: ['canon'],
                label: e.category === '角色' ? '原作角色' : '原作设定',
                current: e.content,
                extra: { 标题: e.title, 类别: e.category },
              })
              if (v)
                patchCanon((c) => ({
                  ...c,
                  entries: c.entries.map((it) =>
                    it.id === e.id ? { ...it, content: v } : it,
                  ),
                }))
            } catch (err) {
              notify((err as Error).message, 'error')
            }
          }}
          polishDisabled={!e.content.trim()}
        />
        <button
          className="icon-btn"
          title="删除条目"
          onClick={() =>
            patchCanon((c) => ({
              ...c,
              entries: c.entries.filter((it) => it.id !== e.id),
            }))
          }
        >
          <Icon name="trash" size={16} />
        </button>
      </div>
      <EditableText
        value={e.content}
        rows={e.category === '角色' ? 4 : 3}
        placeholder={
          e.category === '角色'
            ? '角色名放在标题；这里写身份、关系、性格、能力边界与关键经历'
            : e.category === '时间线'
              ? '故事内时间 / 阶段 + 发生了什么 + 对人物关系的影响'
              : '一条原作事实：关键剧情 / 曲目 / 主题 / 与原作的差异……'
        }
        onChange={(v) =>
          patchCanon((c) => ({
            ...c,
            entries: c.entries.map((it) =>
              it.id === e.id ? { ...it, content: v } : it,
            ),
          }))
        }
      />
      <input
        className="input input-sm"
        value={e.source || ''}
        placeholder="来源（可选，例如：萌娘百科 / 原作第 X 话 / 豆瓣）"
        onChange={(ev) =>
          patchCanon((c) => ({
            ...c,
            entries: c.entries.map((it) =>
              it.id === e.id ? { ...it, source: ev.target.value } : it,
            ),
          }))
        }
      />
    </div>
    )
  }

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <p className="eyebrow">第一阶段 · 预计 2—3 天</p>
          <h1 className="page-title">续写圣经</h1>
          <p className="page-sub">
            唯一不能省的一步。设定模糊，会在第 15 章左右集中爆炸。
          </p>
        </div>
        <div className="page-actions">
          <Tag tone={stats.stage1 ? 'green' : 'gold'}>
            {stats.stage1 ? '档案完整' : `${stats.bibleDone}/5`}
          </Tag>
          {project.canon && (
            <Tag tone="blue">原作参照 {project.canon.entries.length} 条</Tag>
          )}
          <button
            className="btn btn-outline"
            onClick={() => {
              setExtractOpen(true)
              setExtractResult(null)
            }}
            disabled={!aiConfigured}
            title={!aiConfigured ? '请先在「设置」填写并保存 API Key' : undefined}
          >
            <Icon name="sparkles" size={16} />
            AI 一键填写全部档案
          </button>
          <button
            className={`btn ${stats.stage1 ? 'btn-primary' : 'btn-outline'}`}
            onClick={finish}
          >
            <Icon name="arrowRight" size={16} />
            完成第一阶段
          </button>
        </div>
      </div>

      <div className="bible-hero card card-pad">
        <div className="bible-checks">
          {stats.bibleChecks.map((c, i) => (
            <div key={c.key} className={`bible-check ${c.done ? 'done' : ''}`}>
              <span className="bible-check-icon">
                {c.done ? <Icon name="check" size={13} /> : i + 1}
              </span>
              <span>{c.label}</span>
            </div>
          ))}
        </div>
        <div className="bible-meter">
          <Progress value={(stats.bibleDone / 5) * 100} />
          <span className="muted small">
            档案完整度 {stats.bibleDone}/5
          </span>
        </div>
      </div>

      <div className="tabs">
        {tabs.map((t) => (
          <button
            key={t.key}
            className={`tab ${tab === t.key ? 'on' : ''}`}
            onClick={() => setTab(t.key)}
          >
            {t.label}
          </button>
        ))}
      </div>

      <div className="lock-bar">
        <span>
          本页：<b>{LOCK_LABELS[tab as LockTab]}</b>。
          {b.locks?.[tab]
            ? '已锁定：整组只读，AI 生成会把它当作硬约束。点右侧可取消锁定，并查看需要同步修改的地方。'
            : '锁定前会检查档案是否完整、是否与其它档案冲突；有未确认的地方会先提示你前往处理。'}
        </span>
        <LockButton
          locked={!!b.locks?.[tab]}
          onLock={() => openLock(tab as LockTab)}
          onUnlock={() => openUnlock(tab as LockTab)}
        />
      </div>

      <Lockable locked={!!b.locks?.[tab]}>
      {/* ---------------- 文风 ---------------- */}
      {tab === 'style' && (
        <div className="tab-body">
          <Field
            label="文风特征（每次生成都会附上）"
            hint="例如：对话驱动、节奏轻快、心理描写用 {} 插入、场景切换干脆、少比喻。"
            action={
              <AiButton
                    ratioKey="style:traits"
                onGenerate={async () => {
                  try {
                    const v = await aiGenerate({
                      settings: user!.settings,
                      project,
                      task: 'styleTraits',
                      label: '文风特征',
                      current: b.styleTraits || '',
                      extra: {
                        文风样本: b.styleSamples
                          .slice(0, 4)
                          .map((x) => x.text)
                          .join('\n---\n')
                          .slice(0, 1200),
                      },
                    })
                    if (v)
                      patch((x) => ({ ...x, styleTraits: v }))
                  } catch (e) {
                    notify((e as Error).message, 'error')
                  }
                }}
                onPolish={async () => {
                  try {
                    const v = await aiPolish({
                      settings: user!.settings,
                      project,
                      task: 'styleTraits',
                      label: '文风特征',
                      current: b.styleTraits || '',
                    })
                    if (v) patch((x) => ({ ...x, styleTraits: v }))
                  } catch (e) {
                    notify((e as Error).message, 'error')
                  }
                }}
                polishDisabled={!b.styleTraits?.trim()}
              />
            }
          >
            <textarea
              className="input textarea"
              rows={2}
              value={b.styleTraits || ''}
              placeholder="用一句话总结你的文风……"
              onChange={(e) =>
                patch((x) => ({ ...x, styleTraits: e.target.value }))
              }
            />
          </Field>

          <div className="card card-pad">
            <div className="card-head">
              <div>
                <h3>叙事时间线</h3>
                <p className="muted small">
                  按事件发生顺序排列（不是章节顺序）。AI 一键填写也会生成它。
                </p>
              </div>
              <button
                className="btn btn-outline btn-sm"
                onClick={() =>
                  patch((x) => ({
                    ...x,
                    timeline: [
                      ...(x.timeline || []),
                      { id: uid(), time: '', event: '', note: '' },
                    ],
                  }))
                }
              >
                <Icon name="plus" size={14} />
                添加节点
              </button>
            </div>
            <div className="timeline-editor">
              {(b.timeline || []).map((e) => (
                <div className="timeline-row" key={e.id}>
                  <input
                    className="input input-sm"
                    value={e.time}
                    placeholder="时间 / 阶段"
                    onChange={(ev) =>
                      patch((x) => ({
                        ...x,
                        timeline: (x.timeline || []).map((it) =>
                          it.id === e.id
                            ? { ...it, time: ev.target.value }
                            : it,
                        ),
                      }))
                    }
                  />
                  <textarea
                    className="input textarea"
                    rows={2}
                    value={e.event}
                    placeholder="发生了什么"
                    onChange={(ev) =>
                      patch((x) => ({
                        ...x,
                        timeline: (x.timeline || []).map((it) =>
                          it.id === e.id
                            ? { ...it, event: ev.target.value }
                            : it,
                        ),
                      }))
                    }
                  />
                  <input
                    className="input input-sm"
                    value={e.note || ''}
                    placeholder="叙事位置（可选）"
                    onChange={(ev) =>
                      patch((x) => ({
                        ...x,
                        timeline: (x.timeline || []).map((it) =>
                          it.id === e.id
                            ? { ...it, note: ev.target.value }
                            : it,
                        ),
                      }))
                    }
                  />
                  <AiButton
                    ratioKey={`timeline:${e.id}`}
                    title="依据已有资料生成这个时间线节点"
                    onGenerate={async () => {
                      try {
                        const v = await aiGenerate({
                          settings: user!.settings,
                          project,
                          task: 'timeline',
                          label: '叙事时间线节点',
                          current: e.event,
                          extra: {
                            时间: e.time,
                            叙事位置: e.note || '',
                            作品名: project.title,
                            前提: project.premise,
                          },
                        })
                        if (v)
                          patch((x) => ({
                            ...x,
                            timeline: (x.timeline || []).map((it) =>
                              it.id === e.id ? { ...it, event: v } : it,
                            ),
                          }))
                      } catch (err) {
                        notify((err as Error).message, 'error')
                      }
                    }}
                    onPolish={async () => {
                      try {
                        const v = await aiPolish({
                          settings: user!.settings,
                          project,
                          task: 'timeline',
                          label: '叙事时间线节点',
                          current: e.event,
                          extra: { 时间: e.time, 叙事位置: e.note || '' },
                        })
                        if (v)
                          patch((x) => ({
                            ...x,
                            timeline: (x.timeline || []).map((it) =>
                              it.id === e.id ? { ...it, event: v } : it,
                            ),
                          }))
                      } catch (err) {
                        notify((err as Error).message, 'error')
                      }
                    }}
                    polishDisabled={!e.event.trim()}
                  />
                  <button
                    className="icon-btn"
                    onClick={() =>
                      patch((x) => ({
                        ...x,
                        timeline: (x.timeline || []).filter(
                          (it) => it.id !== e.id,
                        ),
                      }))
                    }
                  >
                    <Icon name="trash" size={15} />
                  </button>
                </div>
              ))}
              {(b.timeline || []).length === 0 && (
                <p className="muted small">
                  还没有时间线。点「AI 一键填写全部档案」会自动整理。
                </p>
              )}
            </div>
          </div>

          <div className="hint-row">
            <p className="muted">
              从已有章节里挑 1—2 段最能代表你风格的段落，共 6—12 段。每段后写一句话批注「好在哪里」。这份档案每次生成正文都会附上。
            </p>
            <button className="btn btn-outline btn-sm" onClick={addSample}>
              <Icon name="plus" size={15} />
              添加样本
            </button>
          </div>
          {b.styleSamples.length === 0 ? (
            <div className="card card-pad empty-inline">
              <p className="muted">还没有文风样本。先添加 3—5 段，再开始生成正文。</p>
            </div>
          ) : (
            <div className="sample-grid">
              {b.styleSamples.map((s) => (
                <div key={s.id} className="card card-pad sample-card">
                  <div className="sample-head">
                    <input
                      className="input input-sm"
                      value={s.source}
                      onChange={(e) =>
                        patch((x) => ({
                          ...x,
                          styleSamples: x.styleSamples.map((it) =>
                            it.id === s.id
                              ? { ...it, source: e.target.value }
                              : it,
                          ),
                        }))
                      }
                    />
                    <AiButton
                    ratioKey={`style-sample:${s.id}`}
                      title="根据这段原文写批注"
                      onGenerate={async () => {
                        try {
                          const v = await aiGenerate({
                            settings: user!.settings,
                            project,
                            task: 'styleNote',
                            label: '文风批注',
                            current: s.note,
                            extra: {
                              章节: s.source,
                              原文: s.text.slice(0, 500),
                            },
                          })
                          if (v)
                            patch((x) => ({
                              ...x,
                              styleSamples: x.styleSamples.map((it) =>
                                it.id === s.id ? { ...it, note: v } : it,
                              ),
                            }))
                        } catch (e) {
                          notify((e as Error).message, 'error')
                        }
                      }}
                      onPolish={async () => {
                        try {
                          const v = await aiPolish({
                            settings: user!.settings,
                            project,
                            task: 'styleNote',
                            label: '文风批注',
                            current: s.note,
                          })
                          if (v)
                            patch((x) => ({
                              ...x,
                              styleSamples: x.styleSamples.map((it) =>
                                it.id === s.id ? { ...it, note: v } : it,
                              ),
                            }))
                        } catch (e) {
                          notify((e as Error).message, 'error')
                        }
                      }}
                      polishDisabled={!s.note.trim()}
                    />
                    <button
                      className="icon-btn"
                      title="删除"
                      onClick={() =>
                        patch((x) => ({
                          ...x,
                          styleSamples: x.styleSamples.filter(
                            (it) => it.id !== s.id,
                          ),
                        }))
                      }
                    >
                      <Icon name="trash" size={16} />
                    </button>
                  </div>
                  <EditableText
                    value={s.text}
                    rows={5}
                    placeholder="粘贴一段原文……"
                    onChange={(v) =>
                      patch((x) => ({
                        ...x,
                        styleSamples: x.styleSamples.map((it) =>
                          it.id === s.id ? { ...it, text: v } : it,
                        ),
                      }))
                    }
                  />
                  <EditableText
                    single
                    value={s.note}
                    placeholder="这段好在哪里：对话节奏 / 心理克制 / 场景转换"
                    onChange={(v) =>
                      patch((x) => ({
                        ...x,
                        styleSamples: x.styleSamples.map((it) =>
                          it.id === s.id ? { ...it, note: v } : it,
                        ),
                      }))
                    }
                  />
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* ---------------- 角色 ---------------- */}
      {tab === 'chars' && (
        <div className="tab-body">
          <div className="hint-row">
            <p className="muted">
              每人一张卡。负面约束比正面描述更能防 OOC：「绝不会做的事」是必填项。
              同人 / 粉丝续写可以先把原作角色拉进来，再补同人改动。
            </p>
            <div className="row-gap">
              {hasCanon && (
                <button
                  className="btn btn-outline btn-sm"
                  onClick={() => {
                    setCharPicked([])
                    setCharPickOpen(true)
                  }}
                >
                  <Icon name="book" size={14} />
                  从原作找角色
                  {charCandidates.length ? (
                    <span className="btn-count">{charCandidates.length}</span>
                  ) : null}
                </button>
              )}
              <button className="btn btn-outline btn-sm" onClick={addCharacter}>
                <Icon name="plus" size={15} />
                添加空白角色
              </button>
            </div>
          </div>
          {hasCanon && charCandidates.length === 0 && (
            <div className="callout">
              <Icon name="info" size={15} />
              原作资料库里还没有可用的角色介绍。先到「原作参照 → 原作角色」补角色，或在这里点「从原作找角色 → AI 提取原作角色」。
            </div>
          )}
          {b.characters.length === 0 ? (
            <div className="card card-pad empty-inline">
              <p className="muted">
                还没有角色卡。至少为主角和对手各建一张；也可以从原作角色一键拉取。
              </p>
            </div>
          ) : (
            <div className="char-grid">
              {b.characters.map((c) => (
                <div key={c.id} className="card card-pad char-card">
                  <div className="char-head">
                    <div className="char-fields">
                      <input
                        className="input char-name"
                        value={c.name}
                        onChange={(e) =>
                          patch((x) => ({
                            ...x,
                            characters: x.characters.map((it) =>
                              it.id === c.id
                                ? { ...it, name: e.target.value }
                                : it,
                            ),
                          }))
                        }
                      />
                      <input
                        className="input input-sm"
                        value={c.role}
                        placeholder="身份 / 定位"
                        onChange={(e) =>
                          patch((x) => ({
                            ...x,
                            characters: x.characters.map((it) =>
                              it.id === c.id
                                ? { ...it, role: e.target.value }
                                : it,
                            ),
                          }))
                        }
                      />
                    </div>
                    <button
                      className="icon-btn"
                      title="删除"
                      onClick={() =>
                        patch((x) => ({
                          ...x,
                          characters: x.characters.filter(
                            (it) => it.id !== c.id,
                          ),
                        }))
                      }
                    >
                      <Icon name="trash" size={16} />
                    </button>
                  </div>
                  {(
                    [
                      ['motivation', '此刻的动机'],
                      ['fear', '此刻的恐惧'],
                      ['speech', '说话习惯'],
                      ['never', '绝不会做的事'],
                      ['notes', '边界 / 备注'],
                    ] as const
                  ).map(([key, label]) => (
                    <div className="char-line" key={key}>
                      <div className="char-line-head">
                        <span className="char-label">{label}</span>
                        <AiButton
                    ratioKey={`char:${c.id}:${key}`}
                          onGenerate={async () => {
                            try {
                              const v = await aiGenerate({
                                settings: user!.settings,
                                project,
                                task: 'character',
                                label,
                                current: c[key] || '',
                                extra: { 角色: c.name, 定位: c.role },
                              })
                              if (v)
                                patch((x) => ({
                                  ...x,
                                  characters: x.characters.map((it) =>
                                    it.id === c.id ? { ...it, [key]: v } : it,
                                  ),
                                }))
                            } catch (e) {
                              notify((e as Error).message, 'error')
                            }
                          }}
                          onPolish={async () => {
                            try {
                              const v = await aiPolish({
                                settings: user!.settings,
                                project,
                                task: 'character',
                                label,
                                current: c[key] || '',
                                extra: { 角色: c.name, 定位: c.role },
                              })
                              if (v)
                                patch((x) => ({
                                  ...x,
                                  characters: x.characters.map((it) =>
                                    it.id === c.id ? { ...it, [key]: v } : it,
                                  ),
                                }))
                            } catch (e) {
                              notify((e as Error).message, 'error')
                            }
                          }}
                          polishDisabled={!(c[key] || '').trim()}
                        />
                      </div>
                      <EditableText
                        value={c[key] || ''}
                        rows={2}
                        className={key === 'never' ? 'never' : ''}
                        placeholder={
                          key === 'never'
                            ? '例如：绝不会在对手面前示弱'
                            : key === 'notes'
                              ? '例如：会辨证采药，但不是医生，不能诊断开方'
                              : ''
                        }
                        onChange={(v) =>
                          patch((x) => ({
                            ...x,
                            characters: x.characters.map((it) =>
                              it.id === c.id ? { ...it, [key]: v } : it,
                            ),
                          }))
                        }
                      />
                    </div>
                  ))}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* ---------------- 世界书 ---------------- */}
      {tab === 'world' && (
        <div className="tab-body">
          <div className="hint-row">
            <p className="muted">
              一条只管一件事，事实前置，不写抒情。这是防止 AI 在第 20 章让角色「回到故事开始时的状态」的关键。
            </p>
            <button className="btn btn-outline btn-sm" onClick={addWorld}>
              <Icon name="plus" size={15} />
              添加条目
            </button>
          </div>
          <div className="world-list">
            {b.worldEntries.map((w) => (
              <div key={w.id} className="card card-pad world-row">
                <div className="world-head">
                  <input
                    className="input world-title"
                    value={w.title}
                    onChange={(e) =>
                      patch((x) => ({
                        ...x,
                        worldEntries: x.worldEntries.map((it) =>
                          it.id === w.id ? { ...it, title: e.target.value } : it,
                        ),
                      }))
                    }
                  />
                  {w.pending && <Tag tone="gold">待确认</Tag>}
                  <select
                    className="input input-sm world-cat"
                    value={w.category}
                    onChange={(e) =>
                      patch((x) => ({
                        ...x,
                        worldEntries: x.worldEntries.map((it) =>
                          it.id === w.id
                            ? { ...it, category: e.target.value }
                            : it,
                        ),
                      }))
                    }
                  >
                    {['病情', '关系', '时间线', '设定'].map((c) => (
                      <option key={c}>{c}</option>
                    ))}
                  </select>
                  {w.pending && (
                    <button
                      className="link-btn"
                      onClick={() =>
                        patch((x) => ({
                          ...x,
                          worldEntries: x.worldEntries.map((it) =>
                            it.id === w.id ? { ...it, pending: false } : it,
                          ),
                        }))
                      }
                    >
                      确认
                    </button>
                  )}
                  <AiButton
                    ratioKey={`world:${w.id}`}
                    onGenerate={async () => {
                      try {
                        const v = await aiGenerate({
                          settings: user!.settings,
                          project,
                          task: 'world',
                          skipContext: ['world'],
                          label: '世界书条目',
                          current: w.content,
                          extra: { 标题: w.title, 类别: w.category },
                        })
                        if (v)
                          patch((x) => ({
                            ...x,
                            worldEntries: x.worldEntries.map((it) =>
                              it.id === w.id ? { ...it, content: v } : it,
                            ),
                          }))
                      } catch (e) {
                        notify((e as Error).message, 'error')
                      }
                    }}
                    onPolish={async () => {
                      try {
                        const v = await aiPolish({
                          settings: user!.settings,
                          project,
                          task: 'world',
                          skipContext: ['world'],
                          label: '世界书条目',
                          current: w.content,
                          extra: { 标题: w.title, 类别: w.category },
                        })
                        if (v)
                          patch((x) => ({
                            ...x,
                            worldEntries: x.worldEntries.map((it) =>
                              it.id === w.id ? { ...it, content: v } : it,
                            ),
                          }))
                      } catch (e) {
                        notify((e as Error).message, 'error')
                      }
                    }}
                    polishDisabled={!w.content.trim()}
                  />
                  <button
                    className="icon-btn"
                    onClick={() =>
                      patch((x) => ({
                        ...x,
                        worldEntries: x.worldEntries.filter(
                          (it) => it.id !== w.id,
                        ),
                      }))
                    }
                  >
                    <Icon name="trash" size={16} />
                  </button>
                </div>
                <EditableText
                  value={w.content}
                  rows={3}
                  placeholder="一条事实：谁、在哪一章、处于什么状态、谁知道……"
                  onChange={(v) =>
                    patch((x) => ({
                      ...x,
                      worldEntries: x.worldEntries.map((it) =>
                        it.id === w.id ? { ...it, content: v } : it,
                      ),
                    }))
                  }
                />
              </div>
            ))}
          </div>
        </div>
      )}

      {/* ---------------- 摘要与伏笔 ---------------- */}
      {tab === 'summary' && (
        <div className="tab-body">
          <div className="two-col">
            <section className="card card-pad">
              <div className="card-head">
                <h3>已有章节摘要</h3>
                <div className="row-gap">
                  <button
                    className="btn btn-outline btn-sm"
                    onClick={summarizeWritten}
                    disabled={summaryBusy || !aiConfigured}
                    title={
                      !aiConfigured
                        ? '请先在「设置」填写并保存 API Key'
                        : '只依据已经写出来的正文生成，跳过未写章节'
                    }
                  >
                    <Icon name="sparkles" size={14} />
                    {summaryBusy ? '生成中…' : '从已写章节补摘要'}
                  </button>
                  <span className="muted small">
                    {b.chapterSummaries.length} 章
                  </span>
                </div>
              </div>
              <p className="muted small mb">
                逐章 3—5 句：发生了什么、情绪落在哪、留下什么没解决的线。
              </p>
              <div className="summary-list">
                {b.chapterSummaries.map((s) => (
                  <div key={s.chapter} className="summary-row">
                    <span className="summary-no">第 {s.chapter} 章</span>
                    <EditableText
                      value={s.summary}
                      rows={3}
                      placeholder="这一章发生了什么、情绪落在哪、留下了什么线"
                      onChange={(v) =>
                        patch((x) => ({
                          ...x,
                          chapterSummaries: x.chapterSummaries.map((it) =>
                            it.chapter === s.chapter
                              ? { ...it, summary: v }
                              : it,
                          ),
                        }))
                      }
                    />
                    <AiButton
                    ratioKey={`summary:${s.chapter}`}
                      title="依据原文生成这一章的摘要"
                      onGenerate={async () => {
                        try {
                          const src = chapterTextOf(s.chapter)
                          const v = await aiGenerate({
                            settings: user!.settings,
                            project,
                            task: 'summary',
                            skipContext: ['summaries'],
                            label: `第 ${s.chapter} 章摘要`,
                            current: s.summary,
                            extra: {
                              章节: `第 ${s.chapter} 章`,
                              原文: src.slice(0, 1800),
                            },
                          })
                          if (v)
                            patch((x) => ({
                              ...x,
                              chapterSummaries: x.chapterSummaries.map((it) =>
                                it.chapter === s.chapter
                                  ? { ...it, summary: v }
                                  : it,
                              ),
                            }))
                        } catch (e) {
                          notify((e as Error).message, 'error')
                        }
                      }}
                      onPolish={async () => {
                        try {
                          const src = chapterTextOf(s.chapter)
                          const v = await aiPolish({
                            settings: user!.settings,
                            project,
                            task: 'summary',
                            skipContext: ['summaries'],
                            label: `第 ${s.chapter} 章摘要`,
                            current: s.summary,
                            extra: {
                              章节: `第 ${s.chapter} 章`,
                              原文: src.slice(0, 1800),
                            },
                          })
                          if (v)
                            patch((x) => ({
                              ...x,
                              chapterSummaries: x.chapterSummaries.map((it) =>
                                it.chapter === s.chapter
                                  ? { ...it, summary: v }
                                  : it,
                              ),
                            }))
                        } catch (e) {
                          notify((e as Error).message, 'error')
                        }
                      }}
                      polishDisabled={!s.summary.trim()}
                    />
                  </div>
                ))}
                {b.chapterSummaries.length === 0 && (
                  <p className="muted small">
                    新建项目时没有导入章节，可以在「作品设置」里补。
                  </p>
                )}
              </div>
            </section>

            <section className="card card-pad">
              <div className="card-head">
                <h3>伏笔清单</h3>
                <button className="btn btn-outline btn-sm" onClick={addForeshadow}>
                  <Icon name="plus" size={15} />
                  添加
                </button>
              </div>
              <p className="muted small mb">
                还没收的钩子，标注计划在第几章附近回收。
              </p>
              <div className="fores-list">
                {b.foreshadows.map((f) => (
                  <div
                    key={f.id}
                    className={`fores-row ${f.status === 'done' ? 'done' : ''}`}
                  >
                    <button
                      className={`fores-dot ${f.status}`}
                      title={f.status === 'open' ? '标记为已回收' : '标记为未回收'}
                      onClick={() =>
                        patch((x) => ({
                          ...x,
                          foreshadows: x.foreshadows.map((it) =>
                            it.id === f.id
                              ? {
                                  ...it,
                                  status:
                                    it.status === 'open' ? 'done' : 'open',
                                }
                              : it,
                          ),
                        }))
                      }
                    >
                      {f.status === 'done' && <Icon name="check" size={11} />}
                    </button>
                    <div className="fores-main">
                      <EditableText
                        value={f.content}
                        rows={2}
                        placeholder="伏笔内容"
                        onChange={(v) =>
                          patch((x) => ({
                            ...x,
                            foreshadows: x.foreshadows.map((it) =>
                              it.id === f.id ? { ...it, content: v } : it,
                            ),
                          }))
                        }
                      />
                      <div className="fores-meta">
                        <AiButton
                    ratioKey={`foreshadow:${f.id}`}
                          onGenerate={async () => {
                            try {
                              const v = await aiGenerate({
                                settings: user!.settings,
                                project,
                                task: 'foreshadow',
                                label: '伏笔内容',
                                current: f.content,
                                extra: {
                                  埋设章: String(f.plantedCh),
                                  计划回收章: String(f.plannedCh),
                                },
                              })
                              if (v)
                                patch((x) => ({
                                  ...x,
                                  foreshadows: x.foreshadows.map((it) =>
                                    it.id === f.id ? { ...it, content: v } : it,
                                  ),
                                }))
                            } catch (e) {
                              notify((e as Error).message, 'error')
                            }
                          }}
                          onPolish={async () => {
                            try {
                              const v = await aiPolish({
                                settings: user!.settings,
                                project,
                                task: 'foreshadow',
                                label: '伏笔内容',
                                current: f.content,
                                extra: {
                                  埋设章: String(f.plantedCh),
                                  计划回收章: String(f.plannedCh),
                                },
                              })
                              if (v)
                                patch((x) => ({
                                  ...x,
                                  foreshadows: x.foreshadows.map((it) =>
                                    it.id === f.id ? { ...it, content: v } : it,
                                  ),
                                }))
                            } catch (e) {
                              notify((e as Error).message, 'error')
                            }
                          }}
                          polishDisabled={!f.content.trim()}
                        />
                        <span>{f.id}</span>
                        <span>第 {f.plantedCh} 章埋</span>
                        <span>第 {f.plannedCh} 章回收</span>
                        {f.status === 'done' && <Tag tone="green">已回收</Tag>}
                      </div>
                    </div>
                    <button
                      className="icon-btn"
                      onClick={() =>
                        patch((x) => ({
                          ...x,
                          foreshadows: x.foreshadows.filter(
                            (it) => it.id !== f.id,
                          ),
                        }))
                      }
                    >
                      <Icon name="trash" size={15} />
                    </button>
                  </div>
                ))}
              </div>
            </section>
          </div>
        </div>
      )}

      {/* ---------------- 原作参照 ---------------- */}
      {tab === 'canon' && (
        <div className="tab-body">
          <div className="canon-toolbar card card-pad">
            <div className="canon-toolbar-head">
              <div>
                <h3>原作资料库</h3>
                <p className="muted small">
                  先收集网页 / 资料原文，再让 AI 按角色、时间线、剧情、设定分类。
                  生成时 AI 会读取这些内容核对事实；和同人改写冲突时，以同人档案为准。
                </p>
              </div>
              <div className="canon-toolbar-badges">
                <Tag tone={canonSources.length ? 'blue' : 'gray'}>
                  {canonSources.length} 条原始资料
                </Tag>
                <Tag tone={pendingSources ? 'gold' : 'green'}>
                  {pendingSources ? `${pendingSources} 条待整理` : '资料已整理'}
                </Tag>
              </div>
            </div>
            <div className="canon-toolbar-actions">
              <button
                className="btn btn-primary btn-sm"
                disabled={
                  organizeBusy ||
                  !aiConfigured ||
                  (!canonSources.length && !canonEntries.length && !originFull.length)
                }
                title={
                  !aiConfigured
                    ? '请先在「设置」填写并保存 API Key'
                    : '把原始资料交给 AI，按角色 / 时间线 / 剧情 / 设定重新分类'
                }
                onClick={organizeCanon}
              >
                <Icon name="sparkles" size={14} />
                {organizeBusy
                  ? '整理中…'
                  : pendingSources
                    ? `AI 整理 ${pendingSources} 条资料`
                    : 'AI 整理原作资料'}
              </button>
              <button
                className="btn btn-outline btn-sm"
                onClick={() => {
                  setCanonSourceOpen(true)
                  setCanonFetchMsg('')
                  setCanonFetchedTitle('')
                  setCanonSourceUrl('')
                  setCanonSourceKind('page')
                  setCanonSourceChapterCount(0)
                }}
              >
                <Icon name="download" size={14} />
                从网址 / 资料添加
              </button>
              <button
                className="btn btn-outline btn-sm"
                disabled={canonPublicBusy || canonBusy}
                onClick={collectPublicCanon}
              >
                <Icon name="book" size={14} />
                {canonPublicBusy ? '查询中…' : '公开资料库（免 Key）'}
              </button>
              <button
                className="btn btn-outline btn-sm"
                disabled={!!canonFocusBusy || canonBusy || !aiConfigured}
                title={!aiConfigured ? '请先在「设置」填写并保存 API Key' : undefined}
                onClick={() => collectCanonFocus('all')}
              >
                <Icon name="sparkles" size={14} />
                {canonFocusBusy === 'all' ? '补全中…' : 'AI 补全原作'}
              </button>
              <button
                className="btn btn-outline btn-sm"
                onClick={() => addCanonEntry('剧情')}
              >
                <Icon name="plus" size={15} />
                添加条目
              </button>
            </div>
          </div>

          <div className="canon-health card card-pad">
            <div className="canon-health-main">
              <div className={`canon-health-item ${canonCharEntries.length ? 'done' : ''}`}>
                <b>{canonCharEntries.length}</b>
                <span>原作角色</span>
              </div>
              <div className={`canon-health-item ${canonTimelineEntries.length ? 'done' : ''}`}>
                <b>{canonTimelineEntries.length}</b>
                <span>原作时间线</span>
              </div>
              <div className="canon-health-item">
                <b>{canonEntries.length}</b>
                <span>全部条目</span>
              </div>
              <div
                className={`canon-health-item ${canonSources.length && !pendingSources ? 'done' : ''}`}
              >
                <b>{canonSources.length}</b>
                <span>原始资料</span>
              </div>
            </div>
            <p className="muted small">
              锁定原作参照前，至少要有一条真正的角色介绍和一条故事内时间线；
              演员 / 配音名单、上映 / 集数信息不算。
            </p>
          </div>

          <div className="card card-pad canon-meta">
            <div className="canon-meta-grid">
              <Field label="原作名">
                <input
                  className="input"
                  value={project.canon?.sourceTitle || ''}
                  placeholder="例如：四月是你的谎言"
                  onChange={(ev) =>
                    patchCanon((c) => ({ ...c, sourceTitle: ev.target.value }))
                  }
                />
              </Field>
              <Field label="原作者">
                <input
                  className="input"
                  value={project.canon?.sourceAuthor || ''}
                  placeholder="例如：新川直司"
                  onChange={(ev) =>
                    patchCanon((c) => ({ ...c, sourceAuthor: ev.target.value }))
                  }
                />
              </Field>
              <Field label="载体">
                <input
                  className="input"
                  value={project.canon?.media || ''}
                  placeholder="漫画 / 动画 / 小说 / 影视"
                  onChange={(ev) =>
                    patchCanon((c) => ({ ...c, media: ev.target.value }))
                  }
                />
              </Field>
            </div>
            {project.canon?.sourceUrl ? (
              <p className="muted small canon-source-url">
                <Icon name="book" size={13} />
                资料来源：
                <a href={project.canon.sourceUrl} target="_blank" rel="noreferrer">
                  {project.canon.sourceUrl}
                </a>
              </p>
            ) : null}
          </div>

          <div className="canon-handoff card card-pad">
            <div className="canon-handoff-head">
              <div>
                <h3>用原作资料填充其他档案</h3>
                <p className="muted small">
                  原作是源头：角色卡、世界书可以直接带入；摘要与伏笔、总体方向可以带着原作资料去写。
                </p>
              </div>
              {pendingSources > 0 && (
                <Tag tone="gold">{pendingSources} 条原始资料待整理</Tag>
              )}
            </div>
            {pendingSources > 0 && (
              <div className="callout warn canon-inline-warn">
                <Icon name="alert" size={14} />
                先把原始资料「AI 整理」成角色、时间线与剧情，再填充其他档案会更准。
              </div>
            )}
            <div className="canon-handoff-grid">
              <button
                className="canon-handoff-card"
                disabled={!canonCharEntries.length || !!b.locks?.chars}
                title={b.locks?.chars ? '角色卡已锁定，先取消锁定' : undefined}
                onClick={fillCharactersFromCanon}
              >
                <span className="canon-handoff-icon"><Icon name="user" size={17} /></span>
                <span>
                  <b>角色卡</b>
                  <em>
                    已有 {b.characters.length} 人 · 原作角色 {canonCharEntries.length} 个
                  </em>
                  <small>把原作角色加入角色卡，保留已有角色，再逐项补动机与口癖。</small>
                </span>
                <Icon name="arrowRight" size={15} />
              </button>
              <button
                className="canon-handoff-card"
                disabled={!canonSettingCount || !!b.locks?.world}
                title={b.locks?.world ? '世界书已锁定，先取消锁定' : undefined}
                onClick={fillWorldFromCanon}
              >
                <span className="canon-handoff-icon"><Icon name="book" size={17} /></span>
                <span>
                  <b>世界书</b>
                  <em>
                    已有 {b.worldEntries.length} 条 · 原作设定 {canonSettingCount} 条
                  </em>
                  <small>把原作设定 / 差异带进世界书，先标「待确认」，核对后再用。</small>
                </span>
                <Icon name="arrowRight" size={15} />
              </button>
              <button
                className="canon-handoff-card"
                onClick={() => setTab('summary')}
              >
                <span className="canon-handoff-icon"><Icon name="list" size={17} /></span>
                <span>
                  <b>摘要与伏笔</b>
                  <em>
                    {b.chapterSummaries.length} 章摘要 · {b.foreshadows.length} 条伏笔
                  </em>
                  <small>去摘要页填写续写脉络；原作时间线与剧情可作参考。</small>
                </span>
                <Icon name="arrowRight" size={15} />
              </button>
              <button
                className="canon-handoff-card"
                onClick={() => setTab('direction')}
              >
                <span className="canon-handoff-icon"><Icon name="target" size={17} /></span>
                <span>
                  <b>总体方向</b>
                  <em>
                    {answeredDecisionCount}/{decisionTotal || 0} 个决策已定
                  </em>
                  <small>去方向页用原作资料给结局、关系与核心问题提供思路。</small>
                </span>
                <Icon name="arrowRight" size={15} />
              </button>
            </div>
          </div>

          {canonSources.length > 0 && (
            <section className="canon-sources card card-pad">
              <div className="canon-section-head">
                <div>
                  <h3>
                    原始资料
                    <Tag tone="blue">{canonSources.length}</Tag>
                    {pendingSources > 0 && (
                      <Tag tone="gold">待整理 {pendingSources}</Tag>
                    )}
                  </h3>
                  <p className="muted small">
                    网页 / 资料的原文会完整保留在这里；AI 整理时会读取它们并分到角色、时间线、剧情等分类。
                  </p>
                </div>
                <div className="row-gap">
                  <button
                    className="btn btn-outline btn-sm"
                    disabled={organizeBusy || !aiConfigured}
                    onClick={organizeCanon}
                  >
                    <Icon name="sparkles" size={13} />
                    {organizeBusy ? '整理中…' : 'AI 整理这些资料'}
                  </button>
                  <button
                    className="link-btn"
                    onClick={() => setSourcesOpen((v) => !v)}
                  >
                    {sourcesOpen ? '收起原文' : '展开资料'}
                  </button>
                </div>
              </div>
              {sourcesOpen && (
                <div className="canon-source-list">
                  {canonSources.map((s) => (
                    <div className="canon-source-card" key={s.id}>
                      <div className="canon-source-head">
                        <input
                          className="input input-sm"
                          value={s.title}
                          placeholder="资料标题"
                          onChange={(e) =>
                            updateCanonSource(s.id, { title: e.target.value })
                          }
                        />
                        <Tag tone={s.kind === 'book' ? 'blue' : 'gray'}>
                          {s.kind === 'book'
                            ? `原作全文 · ${s.chapterCount || 0} 章`
                            : `网页资料 · ${countWords(s.text).toLocaleString()} 字`}
                        </Tag>
                        <Tag tone={s.organizedAt ? 'green' : 'gold'}>
                          {s.organizedAt ? '已整理' : '待整理'}
                        </Tag>
                        <button
                          className="icon-btn"
                          title="删除这条原始资料"
                          onClick={() => removeCanonSource(s.id)}
                        >
                          <Icon name="trash" size={15} />
                        </button>
                      </div>
                      {s.url && (
                        <p className="muted small canon-source-url">
                          <Icon name="book" size={13} />
                          来源：
                          <a href={s.url} target="_blank" rel="noreferrer">
                            {s.url}
                          </a>
                        </p>
                      )}
                      {s.kind === 'page' ? (
                        <>
                          <button
                            className="link-btn"
                            onClick={() =>
                              setExpandedSourceId(
                                expandedSourceId === s.id ? null : s.id,
                              )
                            }
                          >
                            {expandedSourceId === s.id
                              ? '收起原文'
                              : '查看 / 编辑原文'}
                          </button>
                          {expandedSourceId === s.id && (
                            <textarea
                              className="input textarea canon-source-text"
                              rows={8}
                              value={s.text}
                              onChange={(e) =>
                                updateCanonSource(s.id, { text: e.target.value })
                              }
                            />
                          )}
                        </>
                      ) : (
                        <p className="muted small">
                          全文已保存在「原作全文」卡片（{s.chapterCount || 0} 章）；
                          AI 整理时会读取。
                        </p>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </section>
          )}

          {!canonHasStoryCharacters(project) && (
            <div className="callout warn canon-gap">
              <Icon name="alert" size={15} />
              <span>
                还缺少<b>原作角色</b>：资料里只有剧情或演员名单。
                可以点下方「AI 提取原作角色」，或从网址 / 资料生成。
              </span>
              <button
                className="btn btn-outline btn-sm"
                disabled={!!canonFocusBusy || !aiConfigured}
                onClick={() => collectCanonFocus('characters')}
              >
                <Icon name="sparkles" size={13} />
                AI 提取原作角色
              </button>
            </div>
          )}
          {!canonHasStoryTimeline(project) && (
            <div className="callout warn canon-gap">
              <Icon name="alert" size={15} />
              <span>
                还缺少<b>原作时间线</b>：需要故事内的事件顺序，不是上映 / 集数信息。
              </span>
              <button
                className="btn btn-outline btn-sm"
                disabled={!!canonFocusBusy || !aiConfigured}
                onClick={() => collectCanonFocus('timeline')}
              >
                <Icon name="sparkles" size={13} />
                AI 提取时间线
              </button>
            </div>
          )}
          {canonGroups.chars.length > 0 &&
            canonCharEntries.length === 0 &&
            canonGroups.chars.some(looksLikeCastList) && (
              <div className="callout">
                <Icon name="info" size={15} />
                当前角色条目看起来是演员 / 配音名单。请改成「角色名」为标题、「人物介绍」为正文，
                AI 才能据此写同人。
              </div>
            )}

          {project.canon ? (
            <div className="callout canon-read-note">
              <Icon name="book" size={15} />
              来源：{project.canon.sourceTitle}
              {project.canon.sourceAuthor ? ` · ${project.canon.sourceAuthor}` : ''}
              {project.canon.media ? ` · ${project.canon.media}` : ''}
            </div>
          ) : null}

          {CANON_GROUPS.map((group) => {
            const list = canonGroups[group.key]
            const isChars = group.key === 'chars'
            const isTimeline = group.key === 'timeline'
            const extractFocus: CanonFocus | null = isChars
              ? 'characters'
              : isTimeline
                ? 'timeline'
                : null
            const displayList = isChars
              ? [...list].sort(
                  (a, b) => Number(looksLikeCastList(a)) - Number(looksLikeCastList(b)),
                )
              : isTimeline
                ? [...list].sort(
                    (a, b) =>
                      Number(looksLikeMetaTimeline(a)) -
                      Number(looksLikeMetaTimeline(b)),
                  )
                : list
            const listClass = isChars
              ? 'world-list canon-char-grid'
              : isTimeline
                ? 'world-list canon-timeline-list'
                : 'world-list'
            return (
              <section className={`canon-section canon-section-${group.key}`} key={group.key}>
                <div className="canon-section-head">
                  <div>
                    <h3>
                      {group.label}
                      <Tag
                        tone={
                          (isChars
                            ? canonCharEntries.length
                            : isTimeline
                              ? canonTimelineEntries.length
                              : list.length)
                            ? 'green'
                            : 'gold'
                        }
                      >
                        {isChars
                          ? canonCharEntries.length
                          : isTimeline
                            ? canonTimelineEntries.length
                            : list.length}
                      </Tag>
                      {isChars && list.length > canonCharEntries.length && (
                        <span className="muted small">
                          +{list.length - canonCharEntries.length} 条名单待整理
                        </span>
                      )}
                      {isTimeline &&
                        list.length > canonTimelineEntries.length && (
                          <span className="muted small">
                            +{list.length - canonTimelineEntries.length} 条上映信息待整理
                          </span>
                        )}
                    </h3>
                    <p className="muted small">{group.hint}</p>
                  </div>
                  <div className="row-gap">
                    {extractFocus && (
                      <button
                        className="btn btn-outline btn-sm"
                        disabled={!!canonFocusBusy || !aiConfigured}
                        title={
                          !aiConfigured
                            ? '请先在「设置」填写并保存 API Key'
                            : `根据原作全文与资料提取${group.label}`
                        }
                        onClick={() => collectCanonFocus(extractFocus)}
                      >
                        <Icon name="sparkles" size={13} />
                        {canonFocusBusy === extractFocus
                          ? '提取中…'
                          : isChars
                            ? 'AI 提取原作角色'
                            : 'AI 提取时间线'}
                      </button>
                    )}
                    <button
                      className="btn btn-outline btn-sm"
                      onClick={() => addCanonEntry(group.categories[0])}
                    >
                      <Icon name="plus" size={14} />
                      {isChars ? '添加角色' : isTimeline ? '添加事件' : '添加条目'}
                    </button>
                  </div>
                </div>
                {isChars && list.some(looksLikeCastList) && (
                  <div className="callout warn canon-inline-warn">
                    <Icon name="alert" size={14} />
                    黄标条目看起来是演员 / 配音名单，不是角色介绍。请改成「角色名」为标题、
                    「人物介绍」为正文，或直接删除。
                  </div>
                )}
                {isTimeline && list.some(looksLikeMetaTimeline) && (
                  <div className="callout warn canon-inline-warn">
                    <Icon name="alert" size={14} />
                    黄标条目更像上映 / 连载信息。原作时间线需要故事内的事件顺序。
                  </div>
                )}
                {list.length ? (
                  <div className={listClass}>{displayList.map(renderCanonEntry)}</div>
                ) : (
                  <div className="card card-pad empty-inline canon-empty">
                    <p className="muted">
                      {isChars
                        ? '还没有原作角色。角色名放标题，正文写身份、关系、性格与能力边界。'
                        : isTimeline
                          ? '还没有故事时间线。按故事发生顺序添加事件，不要写上映 / 连载信息。'
                          : '这一类还没有条目，可以用上方按钮补充。'}
                    </p>
                  </div>
                )}
              </section>
            )
          })}

          {originFull.length > 0 && originAt && (
            <details className="card card-pad origin-full-card">
              <summary className="origin-full-head">
                <div>
                  <b>原作全文</b>
                  <span className="muted small">
                    已收录 {originFull.length} 章 · {originWords.toLocaleString()} 字
                  </span>
                </div>
                <select
                  className="input input-sm"
                  value={String(
                    Math.min(originIndex, Math.max(0, originFull.length - 1)),
                  )}
                  onChange={(e) => setOriginIndex(Number(e.target.value))}
                  onClick={(e) => e.stopPropagation()}
                >
                  {originFull.map((c, i) => (
                    <option key={c.chapter} value={i}>
                      第 {c.chapter} 章 {c.title || '未命名'}
                    </option>
                  ))}
                </select>
              </summary>
              <div className="origin-full-text">{originAt.text}</div>
            </details>
          )}
        </div>
      )}

      {/* ---------------- 方向 ---------------- */}
      {tab === 'direction' && (
        <div className="tab-body">
          <div className="card card-pad decision-card">
            <div className="card-head">
              <div>
                <h3>创作决策（AI 每次生成都会读取）</h3>
                <p className="muted small">
                  这 {project.decisions?.length || 0} 个决定会作为硬约束写进上下文包。
                  AI 可以给思路，最终由你拍板；填入后可以直接改，改到你满意为止。
                </p>
              </div>
              <div className="row-gap">
                <AiRatioControl
                  value={decisionBatchRatio}
                  onChange={setDecisionBatchRatio}
                />
                <button
                  className="btn btn-outline btn-sm"
                  disabled={!aiConfigured || decisionBusy === 'all'}
                  title={
                    !aiConfigured
                      ? '请先在「设置」填写并保存 API Key'
                      : '只为还没填的决策各给一条思路，填入后仍可编辑'
                  }
                  onClick={suggestAllDecisions}
                >
                  <Icon name="sparkles" size={13} />
                  {decisionBusy === 'all' ? '生成中…' : 'AI 给全部思路'}
                </button>
                <Tag tone="blue">
                  {(project.decisions || []).filter((d) => d.answer.trim()).length}/
                  {(project.decisions || []).length} 已定
                </Tag>
              </div>
            </div>
            <div className="decision-list">
              {(project.decisions || []).map((d, idx) => (
                <div className="decision-row" key={d.id}>
                  <div className="decision-q">
                    <b>
                      {idx + 1}. {d.question}
                    </b>
                    {d.note && <small>{d.note}</small>}
                    <div className="decision-ai">
                      <AiButton
                    ratioKey={`decision:${d.id}`}
                        generateLabel="AI 给思路"
                        regenerateLabel="换个思路"
                        title="AI 会给一个具体推荐，填入后你可以继续修改"
                        onGenerate={() => suggestDecision(d)}
                      />
                    </div>
                  </div>
                  <select
                    className="input input-sm"
                    value={d.options.includes(d.answer) ? d.answer : ''}
                    onChange={(e) => patchDecision(d.id, e.target.value)}
                  >
                    <option value="">
                      {d.answer.trim() ? '自定义（已填写）' : '待定 / 自定义'}
                    </option>
                    {d.options.map((o) => (
                      <option key={o} value={o}>
                        {o}
                      </option>
                    ))}
                  </select>
                  <textarea
                    className="input textarea"
                    rows={2}
                    value={d.answer}
                    placeholder="写清你的决定，越具体越好"
                    onChange={(e) => patchDecision(d.id, e.target.value)}
                  />
                </div>
              ))}
            </div>
          </div>

          <div className="card card-pad direction-card">
            <div className="callout">
              <Icon name="info" size={16} />
              这一步必须由你决定，不能交给 AI。
            </div>
            <div className="form-grid">
              <Field label="结局大致走向" hint="主角得偿所愿？付出代价？时间线跳到几年后？还是开放式？" action={
                  <AiButton
                    ratioKey="direction:ending"
                    onGenerate={async () => {
                      try {
                        const v = await aiGenerate({
                          settings: user!.settings,
                          project,
                          task: 'ending',
                          skipContext: ['ending'],
                          label: '结局大致走向',
                          current: b.direction.ending,
                        })
                        if (v)
                          patch((x) => ({
                            ...x,
                            direction: { ...x.direction, ending: v },
                          }))
                      } catch (e) {
                        notify((e as Error).message, 'error')
                      }
                    }}
                    onPolish={async () => {
                      try {
                        const v = await aiPolish({
                          settings: user!.settings,
                          project,
                          task: 'ending',
                          skipContext: ['ending'],
                          label: '结局大致走向',
                          current: b.direction.ending,
                        })
                        if (v)
                          patch((x) => ({
                            ...x,
                            direction: { ...x.direction, ending: v },
                          }))
                      } catch (e) {
                        notify((e as Error).message, 'error')
                      }
                    }}
                    polishDisabled={!b.direction.ending.trim()}
                  />
                }>
                <EditableText
                  value={b.direction.ending}
                  rows={3}
                  placeholder="写清楚你想要的结局……"
                  onChange={(v) =>
                    patch((x) => ({
                      ...x,
                      direction: { ...x.direction, ending: v },
                    }))
                  }
                />
              </Field>
              <Field label="这部作品要解决的核心问题" hint="主角的成长？某段关系的定性？一个旧问题的答案？" action={
                  <AiButton
                    ratioKey="direction:core"
                    onGenerate={async () => {
                      try {
                        const v = await aiGenerate({
                          settings: user!.settings,
                          project,
                          task: 'core',
                          skipContext: ['core'],
                          label: '核心问题',
                          current: b.direction.core,
                        })
                        if (v)
                          patch((x) => ({
                            ...x,
                            direction: { ...x.direction, core: v },
                          }))
                      } catch (e) {
                        notify((e as Error).message, 'error')
                      }
                    }}
                    onPolish={async () => {
                      try {
                        const v = await aiPolish({
                          settings: user!.settings,
                          project,
                          task: 'core',
                          skipContext: ['core'],
                          label: '核心问题',
                          current: b.direction.core,
                        })
                        if (v)
                          patch((x) => ({
                            ...x,
                            direction: { ...x.direction, core: v },
                          }))
                      } catch (e) {
                        notify((e as Error).message, 'error')
                      }
                    }}
                    polishDisabled={!b.direction.core.trim()}
                  />
                }>
                <EditableText
                  value={b.direction.core}
                  rows={3}
                  placeholder="一句话说清核心问题……"
                  onChange={(v) =>
                    patch((x) => ({
                      ...x,
                      direction: { ...x.direction, core: v },
                    }))
                  }
                />
              </Field>
              <Field
                label="绝对不想要的东西"
                hint="用分号分隔。生成正文与去 AI 味扫描都会拿它做负面约束。"
                action={
                  <AiButton
                    ratioKey="direction:avoid"
                    onGenerate={async () => {
                      try {
                        const v = await aiGenerate({
                          settings: user!.settings,
                          project,
                          task: 'avoid',
                          skipContext: ['avoid'],
                          label: '不想要的东西',
                          current: b.direction.avoid,
                        })
                        if (v)
                          patch((x) => ({
                            ...x,
                            direction: { ...x.direction, avoid: v },
                          }))
                      } catch (e) {
                        notify((e as Error).message, 'error')
                      }
                    }}
                    onPolish={async () => {
                      try {
                        const v = await aiPolish({
                          settings: user!.settings,
                          project,
                          task: 'avoid',
                          skipContext: ['avoid'],
                          label: '不想要的东西',
                          current: b.direction.avoid,
                        })
                        if (v)
                          patch((x) => ({
                            ...x,
                            direction: { ...x.direction, avoid: v },
                          }))
                      } catch (e) {
                        notify((e as Error).message, 'error')
                      }
                    }}
                    polishDisabled={!b.direction.avoid.trim()}
                  />
                }
              >
                <EditableText
                  value={b.direction.avoid}
                  rows={4}
                  placeholder="不要写成纯恋爱甜文；不要让所有冲突都靠误会解决；不要反复用同一种煽情"
                  onChange={(v) =>
                    patch((x) => ({
                      ...x,
                      direction: { ...x.direction, avoid: v },
                    }))
                  }
                />
              </Field>
              <Field
                label="必须由作者拍板的问题"
                hint="AI 只给建议。这些问题决定后续与结局怎么走，不能交给 AI 替你选。"
              >
                <EditableText
                  value={b.direction.openQuestions || ''}
                  rows={4}
                  placeholder="例如：结局落点？核心关系如何定性？主角最怕失去什么？叙事视角？核心问题？"
                  onChange={(v) =>
                    patch((x) => ({
                      ...x,
                      direction: { ...x.direction, openQuestions: v },
                    }))
                  }
                />
              </Field>
              <div className="callout">
                <Icon name="alert" size={15} />
                必须由你拍板的四件事：① 结局落点 ② 核心关系如何定性 ③
                主角最怕失去什么 ④ 这部作品真正要解决的核心问题。
              </div>
              <Field
                label="整体语调"
                action={
                  <AiButton
                    ratioKey="direction:tone"
                    onGenerate={async () => {
                      try {
                        const v = await aiGenerate({
                          settings: user!.settings,
                          project,
                          task: 'tone',
                          skipContext: ['tone'],
                          label: '整体语调',
                          current: b.direction.tone,
                        })
                        if (v)
                          patch((x) => ({
                            ...x,
                            direction: { ...x.direction, tone: v },
                          }))
                      } catch (e) {
                        notify((e as Error).message, 'error')
                      }
                    }}
                    onPolish={async () => {
                      try {
                        const v = await aiPolish({
                          settings: user!.settings,
                          project,
                          task: 'tone',
                          skipContext: ['tone'],
                          label: '整体语调',
                          current: b.direction.tone,
                        })
                        if (v)
                          patch((x) => ({
                            ...x,
                            direction: { ...x.direction, tone: v },
                          }))
                      } catch (e) {
                        notify((e as Error).message, 'error')
                      }
                    }}
                    polishDisabled={!b.direction.tone.trim()}
                  />
                }>
                <EditableText
                  value={b.direction.tone}
                  rows={2}
                  placeholder="例如：克制、留白、少金句，像隔着玻璃看一场雨"
                  onChange={(v) =>
                    patch((x) => ({
                      ...x,
                      direction: { ...x.direction, tone: v },
                    }))
                  }
                />
              </Field>
            </div>
            <div className="avoid-chips">
              {b.direction.avoid
                .split(/[；;]/)
                .map((s) => s.trim())
                .filter(Boolean)
                .map((s) => (
                  <Tag key={s} tone="sakura">
                    {s}
                  </Tag>
                ))}
            </div>
          </div>
        </div>
      )}

      </Lockable>

      <Modal
        open={canonSourceOpen}
        title="从网页 / 资料添加原作资料"
        desc="粘贴网址可直接抓取网页正文；也可以粘贴维基 / 百科 / 原作梗概。先原样保存为资料，需要时再让 AI 按角色、时间线、剧情整理。"
        onClose={() => {
          if (canonBusy || canonUrlBusy) return
          setCanonSourceOpen(false)
        }}
        width={820}
        footer={
          <>
            <button
              className="btn btn-quiet"
              onClick={() => setCanonSourceOpen(false)}
              disabled={canonBusy || !!canonUrlBusy}
            >
              取消
            </button>
            <button
              className="btn btn-outline"
              disabled={canonBusy || !canonSourceText.trim() || !!canonUrlBusy}
              onClick={saveCanonSourceOnly}
              title="只保存原文，稍后可在原作参照里让 AI 整理"
            >
              <Icon name="download" size={15} />
              仅保存资料
            </button>
            <button
              className="btn btn-primary"
              disabled={
                canonBusy || !canonSourceText.trim() || !aiConfigured || !!canonUrlBusy
              }
              title={!aiConfigured ? '请先在「设置」填写并保存 API Key' : undefined}
              onClick={applyCanonSource}
            >
              <Icon name="sparkles" size={15} />
              {canonBusy ? '整理中…' : '保存并 AI 整理'}
            </button>
          </>
        }
      >
        <div className="source-mode">
          <button
            type="button"
            className={canonSourceMode === 'url' ? 'on' : ''}
            onClick={() => setCanonSourceMode('url')}
          >
            <Icon name="download" size={14} />
            输入网页网址
          </button>
          <button
            type="button"
            className={canonSourceMode === 'text' ? 'on' : ''}
            onClick={() => {
              setCanonSourceMode('text')
              setCanonSourceKind('page')
              setCanonSourceChapterCount(0)
            }}
          >
            <Icon name="pen" size={14} />
            粘贴资料
          </button>
        </div>

        {canonSourceMode === 'url' ? (
          <>
            <Field
              label="网页网址"
              hint="支持百科 / 维基 / 书评页 / 目录页 / 任意章节页。先抓当前页；如果这是整本书，点「抓取整本书」会按目录收集全部章节。"
            >
              <div className="url-row source-url-row">
                <input
                  className="input"
                  value={canonUrl}
                  onChange={(e) => setCanonUrl(e.target.value)}
                  placeholder="https://zh.wikipedia.org/wiki/..."
                />
                <button
                  type="button"
                  className="btn btn-outline"
                  disabled={!!canonUrlBusy}
                  onClick={() => fetchCanonSource('page')}
                >
                  {canonUrlBusy === 'page' ? '抓取中…' : '抓取当前页'}
                </button>
                <button
                  type="button"
                  className="btn btn-outline"
                  disabled={!!canonUrlBusy}
                  onClick={() => fetchCanonSource('book')}
                  title="会先找完整目录，再逐章抓取，可能需要一会儿"
                >
                  {canonUrlBusy === 'book' ? '抓取中…' : '抓取整本书'}
                </button>
              </div>
            </Field>
            {canonFetchMsg && (
              <div className="callout source-fetch-msg">
                <Icon name="info" size={15} />
                {canonFetchMsg}
              </div>
            )}
            <Field
              label="抓取到的正文（可编辑）"
              hint="提取时会忽略导航、广告与演员表；只写资料里出现的内容。"
            >
              <textarea
                className="input textarea"
                rows={10}
                value={canonSourceText}
                onChange={(e) => setCanonSourceText(e.target.value)}
                placeholder="抓取网页后会自动填入；也可以直接把正文粘贴到这里……"
              />
            </Field>
          </>
        ) : (
          <Field
            label="粘贴资料"
            hint="例如萌娘百科 / 维基百科的角色与剧情段落；也可以粘贴书评、原作梗概。只提取资料里写明的内容。"
          >
            <textarea
              className="input textarea"
              rows={12}
              value={canonSourceText}
              onChange={(e) => setCanonSourceText(e.target.value)}
              placeholder="把网页正文粘贴到这里……"
            />
          </Field>
        )}
      </Modal>

      <Modal
        open={charPickOpen}
        title="从原作添加角色"
        desc={
          project.canon?.sourceTitle
            ? `从《${project.canon.sourceTitle}》的资料库里挑选角色，加入后可以继续改写，也可以点 AI 生成补全。`
            : '从原作资料库里挑选角色，加入角色卡后再补同人改动。'
        }
        onClose={() => setCharPickOpen(false)}
        width={760}
        footer={
          <>
            <button className="btn btn-quiet" onClick={() => setCharPickOpen(false)}>
              取消
            </button>
            <button
              className="btn btn-primary"
              disabled={
                !charCandidates.some((c) => charPicked.includes(c.key))
              }
              onClick={addPickedCanonCharacters}
            >
              <Icon name="plus" size={15} />
              添加所选（
              {charCandidates.filter((c) => charPicked.includes(c.key)).length}）

            </button>
          </>
        }
      >
        <div className="char-pick-actions">
          <button
            className="btn btn-outline btn-sm"
            disabled={charExtractBusy || !aiConfigured}
            title={!aiConfigured ? '请先在「设置」填写并保存 API Key' : undefined}
            onClick={extractCharactersForPicker}
          >
            <Icon name="sparkles" size={14} />
            {charExtractBusy ? '提取中…' : 'AI 从原作提取角色'}
          </button>
          <button
            className="btn btn-outline btn-sm"
            onClick={() => {
              setCharPickOpen(false)
              setTab('canon')
            }}
          >
            <Icon name="book" size={14} />
            去原作资料库补充
          </button>
          <span className="muted small">{charCandidates.length} 个可加入的角色</span>
        </div>
        {charCandidates.length ? (
          <div className="char-pick-list">
            {charCandidates.map((c) => {
              const picked = charPicked.includes(c.key)
              const already = b.characters.some(
                (x) => x.name.trim() === c.name.trim(),
              )
              return (
                <label
                  key={c.key}
                  className={`char-pick-row ${picked ? 'picked' : ''} ${already ? 'already' : ''}`}
                >
                  <input
                    type="checkbox"
                    checked={picked || already}
                    disabled={already}
                    onChange={() => toggleCharPick(c.key)}
                  />
                  <span className="char-pick-main">
                    <b>
                      {c.name}
                      {already && <span className="muted small"> · 已在角色卡</span>}
                    </b>
                    <small>
                      {c.profile
                        ? c.profile.slice(0, 160)
                        : '暂无人物介绍；加入后可点 AI 生成补全。'}
                    </small>
                    {c.source && <em>{c.source}</em>}
                  </span>
                </label>
              )
            })}
          </div>
        ) : (
          <div className="card card-pad empty-inline">
            <p className="muted">
              原作资料库里还没有「角色名＋人物介绍」的条目。
              可以点上面的「AI 从原作提取角色」，或先去「原作参照 → 原作角色」补充。
            </p>
          </div>
        )}
      </Modal>

      <Modal
        open={!!lockDialog}
        title={
          lockDialog?.mode === 'lock'
            ? `锁定「${LOCK_LABELS[lockDialog.tab]}」前，先确认`
            : lockDialog
              ? `取消锁定「${LOCK_LABELS[lockDialog.tab]}」？`
              : ''
        }
        desc={
          lockDialog?.mode === 'lock'
            ? '锁定后这组档案会变成只读，并作为后续生成的硬约束。系统会先检查它是否完整、是否与其它档案冲突。'
            : '取消锁定后可以继续修改；如果下游档案已经锁定，建议一起解锁并重新确认。'
        }
        onClose={() => setLockDialog(null)}
        width={700}
        footer={
          lockDialog?.mode === 'lock' ? (
            <>
              <button className="btn btn-quiet" onClick={() => setLockDialog(null)}>
                取消
              </button>
              {lockDialog.check?.ready ? (
                <button className="btn btn-primary" onClick={confirmLock}>
                  <Icon name="lock" size={15} />
                  确认锁定
                </button>
              ) : (
                <button
                  className="btn btn-primary"
                  disabled={!lockDialog.check?.blockers.some((x) => x.tab)}
                  onClick={() => {
                    const target = lockDialog.check?.blockers.find((x) => x.tab)?.tab
                    if (target) {
                      setTab(target)
                      setLockDialog(null)
                    }
                  }}
                >
                  去处理第一项
                </button>
              )}
            </>
          ) : (
            <>
              <button className="btn btn-quiet" onClick={() => setLockDialog(null)}>
                取消
              </button>
              <button className="btn btn-danger" onClick={confirmUnlock}>
                确认取消锁定
              </button>
            </>
          )
        }
      >
        {lockDialog?.mode === 'lock' && lockDialog.check ? (
          <div className="lock-check">
            {lockDialog.check.blockers.length > 0 ? (
              <div className="lock-check-block">
                <h4>
                  <Icon name="alert" size={15} />
                  先处理这些问题（{lockDialog.check.blockers.length}）
                </h4>
                <ul>
                  {lockDialog.check.blockers.map((item, i) => (
                    <li key={`${item.text}-${i}`}>
                      <span>{item.text}</span>
                      {item.detail && <small>{item.detail}</small>}
                      {item.tab && (
                        <button
                          className="link-btn"
                          onClick={() => {
                            setTab(item.tab!)
                            setLockDialog(null)
                          }}
                        >
                          去{LOCK_LABELS[item.tab]}处理
                        </button>
                      )}
                    </li>
                  ))}
                </ul>
              </div>
            ) : (
              <div className="lock-check-ok">
                <Icon name="checkCircle" size={16} />
                检查通过：档案完整，和已确认的内容没有发现冲突。
              </div>
            )}
            {lockDialog.check.warnings.length > 0 && (
              <div className="lock-check-warn">
                <h4>
                  <Icon name="info" size={15} />
                  建议注意（{lockDialog.check.warnings.length}）
                </h4>
                <ul>
                  {lockDialog.check.warnings.map((item, i) => (
                    <li key={`${item.text}-${i}`}>
                      <span>{item.text}</span>
                      {item.tab && (
                        <button
                          className="link-btn"
                          onClick={() => {
                            setTab(item.tab!)
                            setLockDialog(null)
                          }}
                        >
                          去{LOCK_LABELS[item.tab]}查看
                        </button>
                      )}
                    </li>
                  ))}
                </ul>
                <p className="muted small">这些不是硬错误，确认后可以继续锁定。</p>
              </div>
            )}
            <p className="muted small">
              锁定后仍可点右上角的「取消锁定」回头修改；系统会提示哪些地方需要同步修改。
            </p>
          </div>
        ) : lockDialog ? (
          (() => {
            const impact = lockImpact(project, lockDialog.tab)
            return (
              <div className="lock-impact">
                <p>
                  修改「{impact.label}」后，需要同步检查：
                  <b>
                    {impact.related.length
                      ? impact.related.map((t) => LOCK_LABELS[t]).join('、')
                      : '没有下游档案'}
                  </b>
                  。
                </p>
                {impact.lockedDownstream.length > 0 && (
                  <div className="lock-unlock-list">
                    <p>这些下游档案目前也已锁定。勾选后会一起取消锁定：</p>
                    {impact.lockedDownstream.map((t) => (
                      <label key={t}>
                        <input
                          type="checkbox"
                          checked={unlockTogether.includes(t)}
                          onChange={(e) =>
                            setUnlockTogether((prev) =>
                              e.target.checked
                                ? [...new Set([...prev, t])]
                                : prev.filter((x) => x !== t),
                            )
                          }
                        />
                        {LOCK_LABELS[t]}
                      </label>
                    ))}
                  </div>
                )}
                <p className="muted small">{impact.note}</p>
                <div className="callout warn">
                  <Icon name="alert" size={15} />
                  取消锁定后这组档案会重新可编辑。改完记得重新走一遍锁定检查。
                </div>
              </div>
            )
          })()
        ) : null}
      </Modal>

      <Modal
        open={extractOpen}
        title="AI 一键填写全部档案"
        desc={
          project.sourceChapters.length
            ? `将依据已导入的 ${project.sourceChapters.length} 章原文（约 ${project.sourceChapters
                .reduce((a, c) => a + c.text.replace(/\s/g, '').length, 0)
                .toLocaleString()} 字）`
            : '还没有已有章节，将依据作品名、类型、一句话前提从零生成设定初稿（不伪造文风样本）'
        }
        onClose={() => {
          if (extracting) return
          setExtractOpen(false)
          setExtractResult(null)
        }}
        width={760}
        footer={
          extractResult ? (
            <>
              <button
                className="btn btn-quiet"
                onClick={() => setExtractResult(null)}
              >
                重新提取
              </button>
              <button className="btn btn-primary" onClick={applyExtract}>
                <Icon name="check" size={15} />
                应用到档案
              </button>
            </>
          ) : (
            <>
              <button
                className="btn btn-quiet"
                onClick={() => setExtractOpen(false)}
              >
                取消
              </button>
              <button
                className="btn btn-primary"
                onClick={runExtract}
                disabled={extracting || !aiConfigured}
              >
                <Icon name="sparkles" size={15} />
                {extracting
                  ? '生成中…'
                  : project.sourceChapters.length
                    ? '开始提取'
                    : '从零生成'}
              </button>
            </>
          )
        }
      >
        {extracting && (
          <div className="extract-loading">
            <span className="spinner" />
            <p>
              {project.sourceChapters.length
                ? '正在阅读原文、归纳文风与角色…'
                : '正在依据作品信息生成设定初稿…'}
            </p>
            <p className="muted small">通常需要 20—60 秒，请保持页面打开</p>
          </div>
        )}

        {!extracting && !extractResult && (
          <div className="extract-intro">
            <p>
              {project.sourceChapters.length
                ? '以你的正文为唯一权威，一次填满以下档案：'
                : '还没有正文，将依据作品名、类型、一句话前提从零生成以下档案（不伪造原文样本）：'}
            </p>
            <ul className="extract-list">
              <li>
                <b>文风与时间线</b>
                {project.sourceChapters.length
                  ? '风格特征、按事件发生顺序排列的时间线、8—10 段逐字样本'
                  : '建议的风格特征、计划时间线（文风样本留空，等有正文再补）'}
              </li>
              <li>
                <b>角色卡</b>主要角色与关系；含能力边界与「绝不会做的事」
              </li>
              <li>
                <b>世界书</b>同人 AU 设定、与原作者差异、待确认问题
              </li>
              <li>
                <b>章节摘要</b>逐章发生了什么、留下什么线
              </li>
              <li>
                <b>伏笔清单</b>按正文线索整理，标出埋设章与计划回收章
              </li>
              <li>
                <b>总体方向</b>AI 给建议，并单列必须由你拍板的问题
              </li>
            </ul>
            <div className="callout">
              <Icon name="info" size={15} />
              提取结果会覆盖同名档案，请提取后逐项校对；结局方向仍由你决定。
            </div>
          </div>
        )}

        {extractResult && (
          <div className="extract-result">
            <div className="extract-counts">
              {[
                ['文风样本', extractResult.styleSamples.length],
                ['时间线', extractResult.timeline.length],
                ['角色卡', extractResult.characters.length],
                ['世界书', extractResult.worldEntries.length],
                ['章节摘要', extractResult.chapterSummaries.length],
                ['伏笔', extractResult.foreshadows.length],
              ].map(([label, count]) => (
                <div key={String(label)} className="extract-count">
                  <b>{count}</b>
                  <span>{label}</span>
                </div>
              ))}
            </div>
            {extractResult.styleSamples[0] && (
              <div className="extract-preview">
                <span className="mini-label">文风样本示例</span>
                <p>{extractResult.styleSamples[0].text.slice(0, 160)}…</p>
                <span className="muted small">
                  批注：{extractResult.styleSamples[0].note}
                </span>
              </div>
            )}
            {extractResult.characters.length > 0 && (
              <div className="extract-preview">
                <span className="mini-label">角色</span>
                <p>{extractResult.characters.map((c) => c.name).join('、')}</p>
              </div>
            )}
            {extractResult.usedDemo && (
              <div className="callout warn">
                <Icon name="alert" size={15} />
                当前是演示模式，只提取了文风候选与摘要。到设置接入 API
                后可提取角色卡、世界书与伏笔。
              </div>
            )}
          </div>
        )}
      </Modal>
    </div>
  )
}

import { useEffect, useMemo, useRef, useState } from 'react'
import { Field, Icon, Modal, Segmented, useToast } from '../components'
import { AiField } from '../ai-field'
import { aiGenerate, aiPolish } from '../ai-assist'
import { api } from '../api'
import { navigate } from '../router'
import { useStore } from '../store'
import { buildEmptyProject, emptyBible } from '../data/seed'
import { parseChapters } from '../import'
import { collectFromUrl, collectOriginByAI } from '../origin'
import type { Canon, CanonSource, Project, SourceChapter } from '../types'
import { countWords, buildSchedule, cnDate, todayISO, uid, WEEK_CN, isAiConfigured } from '../lib'
import Shell from './Shell'
import { clearDraft, loadDraft, saveDraft } from '../draft'

interface NewProjectDraft {
  entry: Entry | null
  step: number
  title: string
  author: string
  genre: string
  premise: string
  sourceType: 'original' | 'continue'
  originTitle: string
  originAuthor: string
  originMode: 'name' | 'url'
  originUrl: string
  originChapters: SourceChapter[]
  originFileName: string
  canonEntries: Canon['entries']
  canonSources: CanonSource[]
  hasExisting: 'yes' | 'no'
  targetChapters: number
  wordsPerChapter: number
  ending: string
  core: string
  avoid: string
  startDate: string
  weekdays: number[]
  perSession: number
  raw: string
  importInfo: { name: string; chars: number } | null
}

type Entry = 'fan' | 'original' | 'fanfic'
const STEPS = ['故事档案', '方向与体量', '计划与已有内容']
const GENRES = ['青春 · 治愈', '都市 · 情感', '悬疑 · 推理', '奇幻 · 冒险', '科幻', '历史', '其他']

const ENTRIES: { key: Entry; title: string; desc: string; icon: string }[] = [
  {
    key: 'fan',
    title: '粉丝请进',
    desc: '为喜欢的作品补遗憾。填原作名 + 原作者，平台整理原作档案，从原作的结尾继续写你想要的后续。',
    icon: 'heart',
  },
  {
    key: 'original',
    title: '作家请进（原创）',
    desc: '写自己的原创小说。可以上传已有稿子让平台识别章节，也可以从第 1 章从零开始。',
    icon: 'pen',
  },
  {
    key: 'fanfic',
    title: '作家请进（同人）',
    desc: '写同人续写。填原作名 + 原作者收集原作；已写同人章节可上传，没写就直接进入下一步。',
    icon: 'book',
  },
]

export default function NewProject() {
  const { user, createProject } = useStore()
  const { notify } = useToast()
  const aiConfigured = user ? isAiConfigured(user.settings) : false
  const [entry, setEntry] = useState<Entry | null>(null)
  const [step, setStep] = useState(0)

  const [title, setTitle] = useState('')
  const [author, setAuthor] = useState(user?.name || '')
  const [genre, setGenre] = useState(GENRES[0])
  const [premise, setPremise] = useState('')
  const [sourceType, setSourceType] = useState<'original' | 'continue'>('continue')

  // 原作（同人 / 粉丝）
  const [originTitle, setOriginTitle] = useState('')
  const [originAuthor, setOriginAuthor] = useState('')
  const [originMode, setOriginMode] = useState<'name' | 'url'>('name')
  const [originUrl, setOriginUrl] = useState('')
  const [originChapters, setOriginChapters] = useState<SourceChapter[]>([])
  const [originUploading, setOriginUploading] = useState(false)
  const [originFileName, setOriginFileName] = useState('')
  const originFileRef = useRef<HTMLInputElement>(null)
  const [collecting, setCollecting] = useState(false)
  const [collectMsg, setCollectMsg] = useState('')
  const [canonEntries, setCanonEntries] = useState<Canon['entries']>([])
  const [canonSources, setCanonSources] = useState<CanonSource[]>([])
  const [expandedSource, setExpandedSource] = useState<string | null>(null)
  const [reviewConfirmed, setReviewConfirmed] = useState(false)
  const [showAllOriginChapters, setShowAllOriginChapters] = useState(false)
  const [editingChapter, setEditingChapter] = useState<number | null>(null)
  const [hasExisting, setHasExisting] = useState<'yes' | 'no'>('yes')

  const [targetChapters, setTargetChapters] = useState(30)
  const [wordsPerChapter, setWordsPerChapter] = useState(4000)
  const [ending, setEnding] = useState('')
  const [core, setCore] = useState('')
  const [avoid, setAvoid] = useState('')

  const [startDate, setStartDate] = useState(todayISO())
  const [weekdays, setWeekdays] = useState<number[]>([1, 3, 5])
  const [perSession, setPerSession] = useState(1)

  const [raw, setRaw] = useState('')
  const [importInfo, setImportInfo] = useState<{ name: string; chars: number } | null>(null)
  const [uploading, setUploading] = useState(false)
  const [creating, setCreating] = useState(false)
  const [hydrated, setHydrated] = useState(false)
  const [restored, setRestored] = useState(false)
  const [discardOpen, setDiscardOpen] = useState(false)
  const draftKey = user ? `new-project:${user.id}` : ''

  const fileRef = useRef<HTMLInputElement>(null)

  const parsed = useMemo(() => parseChapters(raw), [raw])
  const baseChapters = entry === 'fan' ? originChapters : parsed
  const existingCount = baseChapters.length
  const plan = { startDate, weekdays, perSession, note: '' }
  const preview = useMemo(
    () => buildSchedule(plan, existingCount + 1, Math.min(targetChapters, existingCount + 6)),
    [startDate, weekdays, perSession, existingCount, targetChapters],
  )

  const collectOriginPublic = async () => {
    if (!originTitle.trim()) {
      notify('请先填写原作名称', 'warn')
      return
    }
    setCollecting(true)
    setReviewConfirmed(false)
    setCollectMsg('正在查询公开资料库（晋江 / 豆瓣 / AniList，免 Key）…')
    try {
      const r = await api.originInfo(originTitle.trim(), originAuthor.trim())
      const added = mergeCanonEntries(
        r.entries.map((e) => ({
          id: uid(),
          title: e.title,
          category: e.category,
          content: e.content,
          source: e.source,
        })),
      )
      if (r.matchedTitle) setOriginTitle(r.matchedTitle)
      if (!originAuthor.trim() && r.sourceAuthor) setOriginAuthor(r.sourceAuthor)
      if (r.sourceUrl) setOriginUrl(r.sourceUrl)
      setCollectMsg(
        `已从 ${r.sourceLabel} 补充 ${added} 条公开资料（免 Key，请核对后再用）` +
          (r.entries.length > added
            ? `，${r.entries.length - added} 条同名已跳过`
            : '') +
          (originChapters.length
            ? `。已收集的 ${originChapters.length} 章原文会一起保存`
            : r.sourceUrl
              ? '。如需原文，可切换到「提供网址收集原文」，地址已填入。'
              : ''),
      )
      notify(`已补充 ${added} 条原作资料`)
    } catch (err) {
      setCollectMsg('')
      notify((err as Error).message, 'error')
    } finally {
      setCollecting(false)
    }
  }

  const onFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return
    setUploading(true)
    try {
      const r = await api.importFile(file)
      setRaw(r.text)
      setImportInfo({ name: r.filename, chars: r.chars })
      const n = parseChapters(r.text).length
      if (n) setTargetChapters((t) => Math.max(t, n + 30))
      notify(`已识别 ${n} 章 · ${r.chars.toLocaleString()} 字`)
    } catch (err) {
      notify((err as Error).message, 'error')
    } finally {
      setUploading(false)
      e.target.value = ''
    }
  }

  const onOriginFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return
    setOriginUploading(true)
    try {
      const r = await api.importFile(file)
      const chapters = parseChapters(r.text)
      if (!chapters.length) throw new Error('没有从文件里识别到章节')
      setOriginChapters(chapters)
      setOriginFileName(r.filename)
      setReviewConfirmed(false)
      setEditingChapter(null)
      if (entry === 'fan') {
        setTargetChapters((t) => Math.max(t, chapters.length + 30))
      }
      setCollectMsg(`已导入原作文件 ${r.filename} · ${chapters.length} 章`)
      if (!originTitle.trim()) {
        setOriginTitle(r.filename.replace(/\.[^.]+$/, '').slice(0, 40))
      }
      notify(`已导入原作 ${chapters.length} 章`)
    } catch (err) {
      notify((err as Error).message, 'error')
    } finally {
      setOriginUploading(false)
      e.target.value = ''
    }
  }

  // 公开资料、AI 整理、原文摘录的条目合并保存，不互相覆盖；
  // 同名条目视为重复，保留用户已经核对/改过的那条。
  const mergeCanonEntries = (incoming: Canon['entries']) => {
    const seen = new Set(
      canonEntries.map((e) => e.title.trim().toLowerCase()).filter(Boolean),
    )
    const fresh: Canon['entries'] = []
    for (const e of incoming) {
      const key = e.title.trim().toLowerCase()
      if (!key || seen.has(key)) continue
      seen.add(key)
      fresh.push(e)
    }
    if (fresh.length) setCanonEntries((prev) => [...prev, ...fresh])
    return fresh.length
  }

  const collectOrigin = async () => {
    if (!user) return
    if (originMode === 'url') {
      if (!originUrl.trim()) {
        notify('请先粘贴要抓取的原作网址', 'warn')
        return
      }
    } else if (!originTitle.trim() || !originAuthor.trim()) {
      notify('按名称收集时，请填写原作名和原作者；重名作品靠原作者区分', 'warn')
      return
    }
    setCollecting(true)
    setReviewConfirmed(false)
    setEditingChapter(null)
    setCollectMsg(originMode === 'url' ? '正在抓取网址内容…' : '正在收集原作内容…')
    try {
      if (originMode === 'url') {
        setOriginFileName('')
        const r = await collectFromUrl(originUrl.trim(), (done, total) => {
          setCollectMsg(`已收集 ${done}/${total} 章…`)
        })
        const pageTitle = originTitle.trim() || r.title || '网页资料'
        const sourceTitle = r.pageTitle?.trim() || pageTitle
        if (!originTitle.trim() && r.title) setOriginTitle(r.title)

        if (r.singlePage) {
          // 百科 / 维基 / 书评页：原样保存为一页原作资料，进入作品后再让 AI 整理。
          const pageText = r.chapters[0]?.text || ''
          upsertCanonSource({
            id: uid(),
            title: sourceTitle,
            url: originUrl.trim() || r.url,
            text: pageText,
            kind: 'page',
            words: countWords(pageText),
            createdAt: Date.now(),
          })
          setCollectMsg(
            `已新增网页资料「${pageTitle}」约 ${countWords(pageText).toLocaleString()} 字；可以继续输入其他网址，或进入作品后让 AI 整理到原作参照。`,
          )
          notify('已新增一条原作资料；不需要在这里分类')
          return
        }

        setOriginChapters(r.chapters)
        if (entry === 'fan') {
          setTargetChapters((t) => Math.max(t, r.chapters.length + 30))
        }
        upsertCanonSource({
          id: uid(),
          title: sourceTitle,
          url: originUrl.trim() || r.url,
          text: '',
          kind: 'book',
          chapterCount: r.chapters.length,
          words: r.chapters.reduce((n, c) => n + countWords(c.text), 0),
          createdAt: Date.now(),
        })
        setCollectMsg(
          `已收集 ${r.chapters.length} 章原文，并新增一条原作资料；进入作品后 AI 会整理成角色、时间线与剧情。`,
        )
        notify(`已收集 ${r.chapters.length} 章原文，并新增原作资料`)
      } else {
        const r = await collectOriginByAI(
          originTitle.trim(),
          originAuthor.trim(),
          user.settings,
        )
        const added = mergeCanonEntries(r.entries)
        setCollectMsg(
          added
            ? `已补充 ${added} 条原作档案（AI 整理，非原文）`
            : r.synopsis || '没有确认到这部作品，可改用网址或手动补充原作参照',
        )
        if (r.synopsis) setPremise((p) => p || r.synopsis.slice(0, 100))
        notify(
          r.entries.length ? '原作内容已收集' : '没有确认到作品',
          r.entries.length ? 'ok' : 'warn',
        )
      }
    } catch (err) {
      setCollectMsg('')
      notify((err as Error).message, 'error')
    } finally {
      setCollecting(false)
    }
  }

  const updateOriginChapter = (chapter: number, patch: Partial<SourceChapter>) => {
    setOriginChapters((prev) =>
      prev.map((c) => (c.chapter === chapter ? { ...c, ...patch } : c)),
    )
  }
  const removeOriginChapter = (chapter: number) => {
    setOriginChapters((prev) =>
      prev
        .filter((c) => c.chapter !== chapter)
        .map((c, i) => ({ ...c, chapter: i + 1 })),
    )
    setEditingChapter(null)
  }
  const updateCanonEntry = (
    id: string,
    patch: Partial<Canon['entries'][number]>,
  ) => {
    setCanonEntries((prev) =>
      prev.map((e) => (e.id === id ? { ...e, ...patch } : e)),
    )
  }
  const removeCanonEntry = (id: string) => {
    setCanonEntries((prev) => prev.filter((e) => e.id !== id))
  }
  const addCanonEntry = () => {
    setCanonEntries((prev) => [
      ...prev,
      { id: uid(), title: '', category: '设定', content: '', source: '手动补充' },
    ])
  }
  const upsertCanonSource = (source: CanonSource) => {
    setCanonSources((prev) => {
      const list =
        source.kind === 'book'
          ? prev.filter((s) => s.kind !== 'book')
          : prev.slice()
      const index = source.url
        ? list.findIndex((s) => !!s.url && s.url === source.url)
        : -1
      if (index >= 0) {
        return list.map((s, i) =>
          i === index
            ? { ...s, ...source, id: s.id, createdAt: s.createdAt }
            : s,
        )
      }
      return [...list, source]
    })
  }
  const updateCanonSource = (id: string, patch: Partial<CanonSource>) => {
    setCanonSources((prev) =>
      prev.map((s) => (s.id === id ? { ...s, ...patch } : s)),
    )
  }
  const removeCanonSource = (id: string) => {
    setCanonSources((prev) => prev.filter((s) => s.id !== id))
    if (expandedSource === id) setExpandedSource(null)
  }
  const needsReview =
    originChapters.length > 0 ||
    canonSources.length > 0 ||
    canonEntries.some((e) => e.title.trim() || e.content.trim())
  const originWordCount = useMemo(
    () => originChapters.reduce((n, c) => n + countWords(c.text), 0),
    [originChapters],
  )
  const sourceWordCount = useMemo(
    () => canonSources.reduce((n, s) => n + (s.words || countWords(s.text)), 0),
    [canonSources],
  )

  // 恢复上次未完成的新建草稿（刷新 / 关闭页面后仍在）
  useEffect(() => {
    if (!user || !draftKey) return
    let alive = true
    void loadDraft<NewProjectDraft>(draftKey).then((d) => {
      if (!alive) return
      const x = d?.data
      if (x && x.entry) {
        setEntry(x.entry)
        setStep(Math.min(Math.max(Number(x.step) || 0, 0), 2))
        setTitle(x.title || '')
        setAuthor(x.author || user.name)
        setGenre(x.genre || GENRES[0])
        setPremise(x.premise || '')
        setSourceType(x.sourceType === 'original' ? 'original' : 'continue')
        setOriginTitle(x.originTitle || '')
        setOriginAuthor(x.originAuthor || '')
        setOriginMode(x.originMode === 'url' ? 'url' : 'name')
        setOriginUrl(x.originUrl || '')
        setOriginChapters(Array.isArray(x.originChapters) ? x.originChapters : [])
        setOriginFileName(x.originFileName || '')
        setCanonEntries(Array.isArray(x.canonEntries) ? x.canonEntries : [])
        setCanonSources(Array.isArray(x.canonSources) ? x.canonSources : [])
        setHasExisting(x.hasExisting === 'no' ? 'no' : 'yes')
        setTargetChapters(Number(x.targetChapters) || 30)
        setWordsPerChapter(Number(x.wordsPerChapter) || 4000)
        setEnding(x.ending || '')
        setCore(x.core || '')
        setAvoid(x.avoid || '')
        setStartDate(x.startDate || todayISO())
        setWeekdays(Array.isArray(x.weekdays) && x.weekdays.length ? x.weekdays : [1, 3, 5])
        setPerSession(Number(x.perSession) || 1)
        setRaw(x.raw || '')
        setImportInfo(x.importInfo || null)
        setReviewConfirmed(false)
        setRestored(true)
        notify('已恢复上次未完成的新建作品草稿', 'ok')
      }
      setHydrated(true)
    })
    return () => {
      alive = false
    }
  }, [draftKey, user, notify])

  // 自动保存草稿（含上传/收集到的章节）
  useEffect(() => {
    if (!hydrated || !user || !entry || !draftKey) return
    const data: NewProjectDraft = {
      entry,
      step,
      title,
      author,
      genre,
      premise,
      sourceType,
      originTitle,
      originAuthor,
      originMode,
      originUrl,
      originChapters,
      originFileName,
      canonEntries,
      canonSources,
      hasExisting,
      targetChapters,
      wordsPerChapter,
      ending,
      core,
      avoid,
      startDate,
      weekdays,
      perSession,
      raw,
      importInfo,
    }
    const timer = window.setTimeout(() => {
      void saveDraft(draftKey, data)
    }, 350)
    return () => window.clearTimeout(timer)
  }, [
    hydrated,
    user,
    entry,
    draftKey,
    step,
    title,
    author,
    genre,
    premise,
    sourceType,
    originTitle,
    originAuthor,
    originMode,
    originUrl,
    originChapters,
    originFileName,
    canonEntries,
    canonSources,
    hasExisting,
    targetChapters,
    wordsPerChapter,
    ending,
    core,
    avoid,
    startDate,
    weekdays,
    perSession,
    raw,
    importInfo,
  ])

  const discardDraft = async () => {
    await clearDraft(draftKey)
    window.location.hash = '#/new'
    window.location.reload()
  }

  // 新建向导里的 AI 调用使用「当前表单快照」：作品名、类型、前提、已有章节、
  // 原作条目都以用户刚填/刚改的值为准，避免拿旧值生成。
  const aiProject = useMemo<Project>(() => {
    const currentSource = entry === 'fan' ? originChapters : parsed
    const bible = emptyBible()
    bible.direction = { ending, core, avoid, tone: '' }
    bible.chapterSummaries = currentSource.map((c) => ({
      chapter: c.chapter,
      summary: '',
    }))
    const validEntries = canonEntries.filter(
      (e) => e.title.trim() && e.content.trim(),
    )
    const validSources = canonSources.filter(
      (s) => s.title.trim() || s.text.trim(),
    )
    return {
      id: 'wizard',
      userId: user?.id || '',
      title: title.trim() || originTitle.trim() || '未命名作品',
      author: author.trim() || user?.name || '',
      genre,
      premise,
      sourceType: entry === 'original' ? sourceType : 'continue',
      existingCount: currentSource.length,
      targetChapters: Math.max(targetChapters, currentSource.length + 1),
      wordsPerChapter,
      stage: 1,
      bible,
      canon: originTitle.trim()
        ? {
            sourceTitle: originTitle.trim(),
            sourceAuthor: originAuthor.trim(),
            media: '原作',
            entries: validEntries,
            sources: validSources,
          }
        : undefined,
      decisions: [],
      workMode:
        entry === 'fan' ? 'fan' : entry === 'fanfic' ? 'fanfic' : 'original',
      creatorRole: entry === 'fan' ? 'fan' : 'author',
      originWork:
        entry === 'original'
          ? undefined
          : {
              title: originTitle.trim(),
              author: originAuthor.trim(),
              mode: originMode,
              url: originMode === 'url' ? originUrl.trim() : undefined,
              chapterCount: originChapters.length || undefined,
            },
      acts: [],
      outlines: [],
      chapters: [],
      tracking: { characterStates: [] },
      plan: { startDate, weekdays, perSession, note: '' },
      sourceChapters: currentSource,
      originChapters:
        entry === 'fan'
          ? undefined
          : originChapters.length
            ? originChapters
            : undefined,
      sourceTail: '',
      createdAt: 0,
      updatedAt: 0,
    }
  }, [
    entry,
    originChapters,
    parsed,
    canonEntries,
    canonSources,
    title,
    author,
    genre,
    premise,
    sourceType,
    targetChapters,
    wordsPerChapter,
    originTitle,
    originAuthor,
    originMode,
    originUrl,
    startDate,
    weekdays,
    perSession,
    user,
    ending,
    core,
    avoid,
  ])

  const originIdentityReady =
    originTitle.trim().length > 0 &&
    (originMode === 'url' || originAuthor.trim().length > 0)
  const canNext =
    step === 0
      ? entry === 'fan'
        ? originIdentityReady &&
          (originChapters.length > 0 ||
            canonEntries.length > 0 ||
            canonSources.length > 0) &&
          (!needsReview || reviewConfirmed)
        : title.trim().length > 0 &&
          (entry === 'original'
            ? true
            : originIdentityReady &&
              (hasExisting === 'no' || parsed.length > 0) &&
              (!needsReview || reviewConfirmed))
      : step === 1
        ? targetChapters > existingCount
        : true

  const create = async () => {
    if (!user || !entry) return
    const finalTitle =
      entry === 'fan' ? title.trim() || `${originTitle.trim()} · 续写` : title.trim()
    if (!finalTitle) {
      notify('请填写作品名', 'warn')
      return
    }
    let canon: Canon | undefined
    const reviewedEntries = canonEntries.filter(
      (e) => e.title.trim() && e.content.trim(),
    )
    const reviewedSources = canonSources.filter(
      (s) => s.title.trim() || s.text.trim(),
    )
    if (entry !== 'original' && originTitle.trim()) {
      canon = {
        sourceTitle: originTitle.trim() || '原作',
        sourceAuthor: originAuthor.trim(),
        media: '原作',
        entries: reviewedEntries,
        sources: reviewedSources,
      }
    }
    const p = buildEmptyProject(user.id, {
      title: finalTitle,
      author: author.trim() || user.name,
      genre,
      sourceType: entry === 'original' ? sourceType : 'continue',
      premise: premise.trim(),
      existingCount,
      targetChapters: Math.max(targetChapters, existingCount + 1),
      wordsPerChapter,
      plan,
      sourceChapters: baseChapters,
      originChapters:
        entry === 'fan'
          ? undefined
          : originChapters.length
            ? originChapters
            : undefined,
      sourceTail: baseChapters.length ? baseChapters[baseChapters.length - 1].text.slice(-1600) : '',
      ending,
      core,
      avoid,
      workMode:
        entry === 'fan' ? 'fan' : entry === 'fanfic' ? 'fanfic' : 'original',
      creatorRole: entry === 'fan' ? 'fan' : 'author',
      originWork:
        entry === 'original'
          ? undefined
          : {
              title: originTitle.trim(),
              author: originAuthor.trim(),
              mode: originFileName
                ? 'file'
                : originMode,
              url: originMode === 'url' ? originUrl.trim() : undefined,
              chapterCount: originChapters.length || undefined,
              note: originFileName
                ? '上传原作文件'
                : originMode === 'url'
                  ? originChapters.length
                    ? '从网址收集原文'
                    : '从网址收集原作资料（非正文）'
                  : 'AI 整理原作档案，非原文',
            },
      canon,
    })
    setCreating(true)
    const err = await createProject(p)
    setCreating(false)
    if (err) {
      notify(err, 'error')
      return
    }
    await clearDraft(draftKey)
    notify('作品已创建')
    navigate(`/p/${p.id}/overview`)
  }

  if (!entry) {
    return (
      <Shell>
        <main className="page page-mid">
          <div className="wizard-head">
            <button className="link-back" onClick={() => navigate('/projects')}>
              <Icon name="arrowLeft" size={16} />
              我的作品
            </button>
            <h1>新建作品</h1>
            <p className="muted">先选一个入口：粉丝补遗憾，还是作家写自己的故事。</p>
          </div>
          <div className="mode-grid entry-grid">
            {ENTRIES.map((e) => (
              <button
                key={e.key}
                className="mode-card entry-card"
                onClick={() => {
                  setEntry(e.key)
                  setStep(0)
                  setCanonEntries([])
                  setCollectMsg('')
                  setOriginChapters([])
                  setOriginUrl('')
                  setOriginMode('name')
                  setReviewConfirmed(false)
                  setEditingChapter(null)
                }}
              >
                <span className="mode-icon">
                  <Icon name={e.icon} size={22} />
                </span>
                <b>{e.title}</b>
                <small>{e.desc}</small>
              </button>
            ))}
          </div>
        </main>
      </Shell>
    )
  }

  return (
    <Shell>
      <main className="page page-mid">
        <div className="wizard-head">
          <div className="wizard-topline">
            <button className="link-back" onClick={() => setEntry(null)}>
              <Icon name="arrowLeft" size={16} />
              重选入口
            </button>
            {entry && (
              <button
                className="link-btn"
                onClick={() => setDiscardOpen(true)}
                title="清空本次未完成的新建草稿"
              >
                清空本次草稿
              </button>
            )}
          </div>
          <h1>新建作品</h1>
          <p className="muted">
            {entry === 'fan'
              ? '粉丝补遗憾：平台先整理原作内容，再从原作的结尾继续。'
              : entry === 'fanfic'
                ? '同人续写：填原作名 + 原作者收集原作；已写章节可上传，没写直接下一步。'
                : '原创：上传已有稿子或从零开始。'}
          </p>
        </div>

        <div className="wizard-steps">
          {STEPS.map((s, i) => (
            <div
              key={s}
              className={`wizard-step ${i === step ? 'on' : ''} ${i < step ? 'done' : ''}`}
            >
              <span className="wizard-num">
                {i < step ? <Icon name="check" size={14} /> : i + 1}
              </span>
              <span>{s}</span>
            </div>
          ))}
        </div>

        <div className="card card-pad wizard-card">
          {step === 0 && (
            <div className="form-grid">
              {entry !== 'original' && (
                <div className="card card-pad source-card">
                  <div className="card-head">
                    <div>
                      <h3>原作信息</h3>
                      <p className="muted small">
                        按「原作名 + 原作者」收集，或直接粘贴网址抓取。贴网址时不必先填名称；
                        百科 / 维基 / 书评页会作为原作资料提取，不会被当成小说章节。
                      </p>
                    </div>
                  </div>
                  <Field label="收集方式">
                    <Segmented
                      value={originMode}
                      onChange={setOriginMode}
                      options={[
                        { value: 'name', label: '按名称 + 作者收集' },
                        { value: 'url', label: '提供网址抓取内容' },
                      ]}
                    />
                    <p className="hint" style={{ marginTop: 6 }}>
                      两种方式可以叠加：公开资料补充条目，网址抓取原文或资料；核对后一起保存。
                    </p>
                  </Field>
                  <div className="grid-2">
                    <Field
                      label={originMode === 'url' ? '原作名称（可自动识别）' : '原作名称'}
                      required={originMode !== 'url'}
                    >
                      <input
                        className="input"
                        value={originTitle}
                        onChange={(e) => setOriginTitle(e.target.value)}
                        placeholder="抓取后会自动填入，也可以手动修改"
                      />
                    </Field>
                    <Field
                      label={originMode === 'url' ? '原作者（可选）' : '原作者'}
                      required={originMode !== 'url'}
                    >
                      <input
                        className="input"
                        value={originAuthor}
                        onChange={(e) => setOriginAuthor(e.target.value)}
                        placeholder="例如：新川直司；不确定可以先留空"
                      />
                    </Field>
                  </div>
                  {originMode === 'url' ? (
                    <>
                    <Field
                      label="原作网址"
                      hint="百科 / 维基 / 书评页、书籍详情页、目录页、任意章节页都可以。百度百科会自动改抓移动版；资料页会作为原作资料提取，不会被当成小说章节。"
                    >
                      <div className="url-row">
                        <input
                          className="input"
                          value={originUrl}
                          onChange={(e) => setOriginUrl(e.target.value)}
                          placeholder="https://baike.baidu.com/item/..."
                        />
                        <button
                          className="btn btn-outline btn-sm"
                          onClick={collectOrigin}
                          disabled={collecting || !originUrl.trim()}
                        >
                          <Icon name="download" size={14} />
                          {collecting ? '抓取中…' : '抓取网址内容'}
                        </button>
                      </div>
                    </Field>
                    <p className="hint">
                      站点仍拦截时，可以到「续写圣经 → 原作参照 → 从网址 / 资料生成」里粘贴正文；
                      也可以在这里上传原作文件。
                    </p>
                    </>
                  ) : (
                    <>
                    <div className="row-gap" style={{ marginTop: 12 }}>
                      <button
                        className="btn btn-outline btn-sm"
                        onClick={collectOrigin}
                        disabled={
                          collecting ||
                          !aiConfigured ||
                          !originTitle.trim() ||
                          !originAuthor.trim()
                        }
                        title={!aiConfigured ? '请先在「设置」填写并保存 API Key' : undefined}
                      >
                        <Icon name="sparkles" size={14} />
                        {collecting ? '收集中…' : 'AI 整理原作（需 Key）'}
                      </button>
                      <button
                        className="btn btn-outline btn-sm"
                        onClick={collectOriginPublic}
                        disabled={collecting || !originTitle.trim()}
                      >
                        <Icon name="book" size={14} />
                        {collecting ? '查询中…' : '公开资料库（免 Key）'}
                      </button>
                    </div>
                    <p className="hint">
                      免 Key 查询依次尝试晋江（网文）、豆瓣（电影 / 剧集 / 图书）和 AniList（动画 / 漫画）；
                      中文译名与角色名可能需要核对。需要全文时，可切换「提供网址抓取内容」或上传原作文件。
                    </p>
                    </>
                  )}
                  {collectMsg && (
                    <div className="callout">
                      <Icon name="info" size={15} />
                      {collectMsg}
                    </div>
                  )}
                  {(collectMsg.includes('没有确认到') ||
                    collectMsg.includes('无法确认') ||
                    collectMsg.includes('抓取失败')) && (
                    <div className="callout">
                      <Icon name="alert" size={15} />
                      抓不到或确认不到作品时，可以切换到「提供网址收集原文」，或直接上传原作文件。
                    </div>
                  )}
                  <div className="upload-box" style={{ marginTop: 10 }}>
                    <button
                      className="btn btn-outline btn-sm"
                      onClick={() => originFileRef.current?.click()}
                      disabled={originUploading}
                    >
                      <Icon name="upload" size={14} />
                      {originUploading ? '读取中…' : '上传原作文件'}
                    </button>
                    <span className="muted small">
                      支持 .txt / .docx / .doc / .md / .epub；网站抓不到时用这个
                    </span>
                    <input
                      ref={originFileRef}
                      type="file"
                      accept=".txt,.docx,.doc,.md,.markdown,.epub"
                      hidden
                      onChange={onOriginFile}
                    />
                  </div>
                  {originFileName && (
                    <div className="import-info">
                      <Icon name="file" size={14} />
                      原作文件：{originFileName}
                    </div>
                  )}
                  {(originChapters.length > 0 ||
                    canonSources.length > 0 ||
                    canonEntries.length > 0) && (
                    <div className="review-box">
                      <div className="review-head">
                        <div>
                          <b>核对收集到的内容</b>
                          <p className="muted small">
                            网页资料会原样保存，不需要在这里分类；进入作品后让 AI 整理到
                            「续写圣经 → 原作参照」。正文章节会作为粉丝续写的起点。标题、正文和条目都可以直接改，勾选确认后才会随作品保存。
                          </p>
                        </div>
                      </div>

                      {canonSources.length > 0 && (
                        <div className="review-group">
                          <div className="review-group-head">
                            <b>网页资料</b>
                            <span className="muted small">
                              {canonSources.length} 条 ·{' '}
                              {sourceWordCount.toLocaleString()} 字
                            </span>
                            <span className="muted small">
                              继续贴其他网址，会在这里新增资料
                            </span>
                          </div>
                          {canonSources.map((s) => (
                            <div className="review-source" key={s.id}>
                              <div className="review-source-head">
                                <input
                                  className="input input-sm"
                                  value={s.title}
                                  placeholder="资料标题"
                                  onChange={(e) =>
                                    updateCanonSource(s.id, {
                                      title: e.target.value,
                                    })
                                  }
                                />
                                <span className="tag tag-blue">
                                  {s.kind === 'book'
                                    ? `原作全文 · ${s.chapterCount || 0} 章`
                                    : `网页资料 · ${countWords(s.text).toLocaleString()} 字`}
                                </span>
                                <button
                                  className="link-btn danger"
                                  onClick={() => removeCanonSource(s.id)}
                                >
                                  删除
                                </button>
                              </div>
                              {s.url && (
                                <div className="review-source-url">
                                  来源：
                                  <a
                                    href={s.url}
                                    target="_blank"
                                    rel="noreferrer"
                                  >
                                    {s.url}
                                  </a>
                                </div>
                              )}
                              {s.kind === 'page' ? (
                                <>
                                  <button
                                    className="link-btn"
                                    onClick={() =>
                                      setExpandedSource(
                                        expandedSource === s.id ? null : s.id,
                                      )
                                    }
                                  >
                                    {expandedSource === s.id
                                      ? '收起全文'
                                      : `查看 / 编辑全文（${countWords(s.text).toLocaleString()} 字）`}
                                  </button>
                                  {expandedSource === s.id && (
                                    <textarea
                                      className="input textarea"
                                      rows={10}
                                      value={s.text}
                                      onChange={(e) =>
                                        updateCanonSource(s.id, {
                                          text: e.target.value,
                                        })
                                      }
                                    />
                                  )}
                                </>
                              ) : (
                                <p className="muted small">
                                  全文已作为「原作正文」保存（{s.chapterCount || 0}{' '}
                                  章）。进入作品后，AI 会把角色、时间线和剧情整理到原作参照。
                                </p>
                              )}
                            </div>
                          ))}
                        </div>
                      )}

                      {originChapters.length > 0 && (
                        <div className="review-group">
                          <div className="review-group-head">
                            <b>原作正文</b>
                            <span className="muted small">
                              {originChapters.length} 章 ·{' '}
                              {originWordCount.toLocaleString()} 字
                            </span>
                            {originChapters.length > 6 && (
                              <button
                                className="link-btn"
                                onClick={() =>
                                  setShowAllOriginChapters((v) => !v)
                                }
                              >
                                {showAllOriginChapters
                                  ? '收起'
                                  : `展开全部 ${originChapters.length} 章`}
                              </button>
                            )}
                          </div>
                          {(showAllOriginChapters
                            ? originChapters
                            : originChapters.slice(0, 6)
                          ).map((c) => (
                            <div className="review-chapter" key={c.chapter}>
                              <div className="review-chapter-head">
                                <b>第 {c.chapter} 章</b>
                                <input
                                  className="input input-sm"
                                  value={c.title}
                                  placeholder="章节标题"
                                  onChange={(e) =>
                                    updateOriginChapter(c.chapter, {
                                      title: e.target.value,
                                    })
                                  }
                                />
                                <span className="muted small">
                                  {countWords(c.text).toLocaleString()} 字
                                </span>
                                <button
                                  className="link-btn"
                                  onClick={() =>
                                    setEditingChapter(
                                      editingChapter === c.chapter
                                        ? null
                                        : c.chapter,
                                    )
                                  }
                                >
                                  {editingChapter === c.chapter
                                    ? '收起正文'
                                    : '编辑正文'}
                                </button>
                                <button
                                  className="link-btn danger"
                                  onClick={() => removeOriginChapter(c.chapter)}
                                >
                                  删除
                                </button>
                              </div>
                              {editingChapter === c.chapter && (
                                <textarea
                                  className="input textarea mono"
                                  rows={8}
                                  value={c.text}
                                  onChange={(e) =>
                                    updateOriginChapter(c.chapter, {
                                      text: e.target.value,
                                    })
                                  }
                                />
                              )}
                            </div>
                          ))}
                        </div>
                      )}

                      {canonEntries.length > 0 && (
                        <div className="review-group">
                          <div className="review-group-head">
                            <b>原作参照条目</b>
                            <span className="muted small">
                              {canonEntries.length} 条
                            </span>
                            <button className="link-btn" onClick={addCanonEntry}>
                              + 手动补一条
                            </button>
                          </div>
                          {canonEntries.map((e) => (
                            <div className="review-entry" key={e.id}>
                              <div className="review-entry-head">
                                <select
                                  className="input input-sm"
                                  value={e.category}
                                  onChange={(ev) =>
                                    updateCanonEntry(e.id, {
                                      category: ev.target.value,
                                    })
                                  }
                                >
                                  {[
                                    '角色',
                                    '剧情',
                                    '设定',
                                    '时间线',
                                    '音乐',
                                    '主题',
                                    '差异',
                                  ].map((c) => (
                                    <option key={c} value={c}>
                                      {c}
                                    </option>
                                  ))}
                                </select>
                                <input
                                  className="input input-sm"
                                  value={e.title}
                                  placeholder="条目标题"
                                  onChange={(ev) =>
                                    updateCanonEntry(e.id, {
                                      title: ev.target.value,
                                    })
                                  }
                                />
                                <button
                                  className="link-btn danger"
                                  onClick={() => removeCanonEntry(e.id)}
                                >
                                  删除
                                </button>
                              </div>
                              <textarea
                                className="input textarea"
                                rows={3}
                                value={e.content}
                                placeholder="条目内容：只写事实，标清来源"
                                onChange={(ev) =>
                                  updateCanonEntry(e.id, {
                                    content: ev.target.value,
                                  })
                                }
                              />
                              {e.source && (
                                <span className="muted small">
                                  来源：{e.source}
                                </span>
                              )}
                            </div>
                          ))}
                        </div>
                      )}

                      <label className="review-confirm">
                        <input
                          type="checkbox"
                          checked={reviewConfirmed}
                          onChange={(e) => setReviewConfirmed(e.target.checked)}
                        />
                        <span>我已核对以上内容，确认使用</span>
                      </label>
                    </div>
                  )}
                </div>
              )}

              {entry === 'fanfic' && (
                <>
                  <Field label="是否已写同人章节">
                    <Segmented
                      value={hasExisting}
                      onChange={setHasExisting}
                      options={[
                        { value: 'yes', label: '已写，上传文档' },
                        { value: 'no', label: '没写，直接下一步' },
                      ]}
                    />
                  </Field>
                  {hasExisting === 'yes' ? (
                    <Field
                      label="上传已有同人章节"
                      hint="支持 .doc / .docx / .txt / .md / .epub；自动识别「第 X 章」并按章号排序。"
                    >
                      <div className="upload-box">
                        <button
                          className="btn btn-outline btn-sm"
                          onClick={() => fileRef.current?.click()}
                          disabled={uploading}
                        >
                          <Icon name="upload" size={14} />
                          {uploading ? '识别中…' : '导入文件'}
                        </button>
                        <span className="muted small">也可以直接粘贴到下面</span>
                        <input
                          ref={fileRef}
                          type="file"
                          accept=".doc,.docx,.txt,.md,.markdown,.epub"
                          hidden
                          onChange={onFile}
                        />
                      </div>
                      {importInfo && (
                        <div className="import-info">
                          <Icon name="file" size={14} />
                          已导入 {importInfo.name} · {importInfo.chars.toLocaleString()} 字
                        </div>
                      )}
                      <textarea
                        className="input textarea mono"
                        rows={6}
                        value={raw}
                        onChange={(e) => setRaw(e.target.value)}
                        placeholder={'第一章 标题\n正文……\n\n第二章 标题\n正文……'}
                      />
                      <p className="hint">已识别 {parsed.length} 章</p>
                      {parsed.length > 0 && (
                        <div className="chapter-preview">
                          {parsed.slice(0, 8).map((c) => (
                            <div key={c.chapter} className="chapter-preview-row">
                              <b>第 {c.chapter} 章</b>
                              <span>{c.title || '未命名'}</span>
                              <span className="muted">
                                {countWords(c.text).toLocaleString()} 字
                              </span>
                            </div>
                          ))}
                        </div>
                      )}
                    </Field>
                  ) : (
                    <div className="callout">
                      <Icon name="info" size={15} />
                      没写也没关系，直接进入下一步，从第 1 章开始写。
                    </div>
                  )}
                </>
              )}

              {entry === 'fan' && (
                <div className="callout">
                  <Icon name="info" size={15} />
                  粉丝模式会用收集到的原作内容作为续写依据；如果只收集到原作档案，将从第 1
                  章按档案续写。
                </div>
              )}

              <div className="grid-2">
                <Field
                  label={entry === 'fan' ? '续写作品名（可选）' : '作品名'}
                  required={entry !== 'fan'}
                >
                  <input
                    className="input"
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    placeholder={
                      entry === 'fan'
                        ? `默认：${originTitle || '原作'} · 续写`
                        : '例如：长夜将尽'
                    }
                  />
                </Field>
                <Field label="作者署名">
                  <input
                    className="input"
                    value={author}
                    onChange={(e) => setAuthor(e.target.value)}
                  />
                </Field>
              </div>
              <div className="grid-2">
                <Field label="类型 / 题材">
                  <select
                    className="input"
                    value={genre}
                    onChange={(e) => setGenre(e.target.value)}
                  >
                    {GENRES.map((g) => (
                      <option key={g}>{g}</option>
                    ))}
                  </select>
                </Field>
                {entry === 'original' ? (
                  <Field label="作品类型">
                    <Segmented
                      value={sourceType}
                      onChange={setSourceType}
                      options={[
                        { value: 'continue', label: '续写已有' },
                        { value: 'original', label: '完全原创' },
                      ]}
                    />
                  </Field>
                ) : (
                  <Field label="已有章节数" hint="由上传/收集结果决定">
                    <div className="input readonly">{existingCount}</div>
                  </Field>
                )}
              </div>
              <AiField
                ratioKey="new:premise"
                label="一句话前提"
                value={premise}
                onChange={setPremise}
                onError={(e) => notify(e.message, 'error')}
                onGenerate={() =>
                  aiGenerate({
                    settings: user!.settings,
                    project: aiProject,
                    task: 'premise',
                    skipContext: ['premise'],
                    label: '一句话前提',
                    current: premise,
                    extra: {
                      作品名: title,
                      作者: author,
                      类型: genre,
                      作品类型:
                        entry === 'original'
                          ? sourceType === 'continue'
                            ? '续写已有'
                            : '完全原创'
                          : '同人续写',
                      原作: originTitle,
                    },
                  })
                }
                onPolish={() =>
                  aiPolish({
                    settings: user!.settings,
                    project: aiProject,
                    task: 'premise',
                    skipContext: ['premise'],
                    label: '一句话前提',
                    current: premise,
                  })
                }
              />
            </div>
          )}

          {step === 1 && (
            <div className="form-grid">
              <div className="grid-3">
                <Field label="已有章节数" hint="由导入/收集结果决定">
                  <div className="input readonly">{existingCount}</div>
                </Field>
                <Field label="目标总章数">
                  <input
                    className="input"
                    type="number"
                    min={existingCount + 1}
                    value={targetChapters}
                    onChange={(e) => setTargetChapters(Number(e.target.value))}
                  />
                </Field>
                <Field label="单章目标字数">
                  <input
                    className="input"
                    type="number"
                    min={500}
                    step={100}
                    value={wordsPerChapter}
                    onChange={(e) => setWordsPerChapter(Number(e.target.value))}
                  />
                </Field>
              </div>
              <AiField
                ratioKey="new:ending"
                label="结局大致走向"
                multiline
                rows={3}
                value={ending}
                onChange={setEnding}
                onError={(e) => notify(e.message, 'error')}
                onGenerate={() =>
                  aiGenerate({
                    settings: user!.settings,
                    project: aiProject,
                    task: 'ending',
                    skipContext: ['ending'],
                    label: '结局大致走向',
                    current: ending,
                    extra: {
                      作品名: title,
                      原作: originTitle,
                      类型: genre,
                      前提: premise,
                      核心问题: core,
                      不要: avoid,
                    },
                  })
                }
                onPolish={() =>
                  aiPolish({
                    settings: user!.settings,
                    project: aiProject,
                    task: 'ending',
                    skipContext: ['ending'],
                    label: '结局大致走向',
                    current: ending,
                  })
                }
              />
              <AiField
                ratioKey="new:core"
                label="这部作品要解决的核心问题"
                multiline
                rows={2}
                value={core}
                onChange={setCore}
                onError={(e) => notify(e.message, 'error')}
                onGenerate={() =>
                  aiGenerate({
                    settings: user!.settings,
                    project: aiProject,
                    task: 'core',
                    skipContext: ['core'],
                    label: '核心问题',
                    current: core,
                    extra: {
                      作品名: title,
                      原作: originTitle,
                      类型: genre,
                      前提: premise,
                      结局: ending,
                      不要: avoid,
                    },
                  })
                }
                onPolish={() =>
                  aiPolish({
                    settings: user!.settings,
                    project: aiProject,
                    task: 'core',
                    skipContext: ['core'],
                    label: '核心问题',
                    current: core,
                  })
                }
              />
              <AiField
                ratioKey="new:avoid"
                label="绝对不想要的东西"
                multiline
                rows={2}
                value={avoid}
                onChange={setAvoid}
                onError={(e) => notify(e.message, 'error')}
                onGenerate={() =>
                  aiGenerate({
                    settings: user!.settings,
                    project: aiProject,
                    task: 'avoid',
                    skipContext: ['avoid'],
                    label: '不想要的东西',
                    current: avoid,
                    extra: {
                      作品名: title,
                      原作: originTitle,
                      类型: genre,
                      前提: premise,
                      结局: ending,
                      核心问题: core,
                    },
                  })
                }
                onPolish={() =>
                  aiPolish({
                    settings: user!.settings,
                    project: aiProject,
                    task: 'avoid',
                    skipContext: ['avoid'],
                    label: '不想要的东西',
                    current: avoid,
                  })
                }
              />
            </div>
          )}

          {step === 2 && (
            <div className="form-grid">
              <div className="grid-3">
                <Field label="开始日期">
                  <input
                    className="input"
                    type="date"
                    value={startDate}
                    onChange={(e) => setStartDate(e.target.value)}
                  />
                </Field>
                <Field label="每次写几章">
                  <input
                    className="input"
                    type="number"
                    min={1}
                    max={5}
                    value={perSession}
                    onChange={(e) => setPerSession(Number(e.target.value))}
                  />
                </Field>
                <Field label="每周写作日">
                  <div className="weekday-row">
                    {[1, 2, 3, 4, 5, 6, 0].map((d) => (
                      <button
                        key={d}
                        type="button"
                        className={`weekday ${weekdays.includes(d) ? 'on' : ''}`}
                        onClick={() =>
                          setWeekdays((ws) =>
                            ws.includes(d) ? ws.filter((x) => x !== d) : [...ws, d],
                          )
                        }
                      >
                        {WEEK_CN[d]}
                      </button>
                    ))}
                  </div>
                </Field>
              </div>

              {entry === 'original' && sourceType === 'continue' && (
                <Field
                  label="导入已有章节（可选）"
                  hint="支持 .doc / .docx / .txt / .md / .epub；自动识别「第 X 章」并按章号排序。"
                >
                  <div className="upload-box">
                    <button
                      className="btn btn-outline btn-sm"
                      onClick={() => fileRef.current?.click()}
                      disabled={uploading}
                    >
                      <Icon name="upload" size={14} />
                      {uploading ? '识别中…' : '导入文件'}
                    </button>
                    <span className="muted small">也可以直接粘贴到下面</span>
                    <input
                      ref={fileRef}
                      type="file"
                      accept=".doc,.docx,.txt,.md,.markdown,.epub"
                      hidden
                      onChange={onFile}
                    />
                  </div>
                  {importInfo && (
                    <div className="import-info">
                      <Icon name="file" size={14} />
                      已导入 {importInfo.name} · {importInfo.chars.toLocaleString()} 字
                    </div>
                  )}
                  <textarea
                    className="input textarea mono"
                    rows={8}
                    value={raw}
                    onChange={(e) => setRaw(e.target.value)}
                    placeholder={'第一章 标题\n正文……\n\n第二章 标题\n正文……'}
                  />
                  <p className="hint">
                    已识别 {parsed.length} 章 ·{' '}
                    {parsed.reduce((n, c) => n + countWords(c.text), 0).toLocaleString()} 字。
                  </p>
                  {parsed.length > 0 && (
                    <div className="chapter-preview">
                      {parsed.map((c) => (
                        <div key={c.chapter} className="chapter-preview-row">
                          <b>第 {c.chapter} 章</b>
                          <span>{c.title || '未命名'}</span>
                          <span className="muted">
                            {countWords(c.text).toLocaleString()} 字
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </Field>
              )}

              {entry === 'fanfic' && (
                <div className="callout">
                  <Icon name="checkCircle" size={15} />
                  已有同人章节：{parsed.length} 章
                  {hasExisting === 'no' ? '（选择没写，将从第 1 章开始）' : ''}
                </div>
              )}

              <div className="plan-preview">
                <div className="plan-preview-head">
                  <Icon name="calendar" size={16} />
                  创建后前几章安排
                </div>
                {preview.length ? (
                  preview.slice(0, 4).map((s) => (
                    <div key={s.chapter} className="plan-preview-item">
                      <span>第 {s.chapter} 章</span>
                      <span className="muted">{cnDate(s.date)}</span>
                    </div>
                  ))
                ) : (
                  <p className="muted small">先选择写作日</p>
                )}
              </div>
            </div>
          )}

          {step === 0 && needsReview && !reviewConfirmed && (
            <p className="review-gate-hint">
              请先核对收集到的内容，并勾选「我已核对」，才能继续。
            </p>
          )}

          <div className="wizard-foot">
            <button
              className="btn btn-quiet"
              onClick={() => (step === 0 ? setEntry(null) : setStep((s) => s - 1))}
            >
              {step === 0 ? '上一步' : '上一步'}
            </button>
            {step < 2 ? (
              <button
                className="btn btn-primary"
                disabled={!canNext}
                onClick={() => setStep((s) => s + 1)}
              >
                下一步
                <Icon name="arrowRight" size={16} />
              </button>
            ) : (
              <button className="btn btn-primary" onClick={create} disabled={creating}>
                {creating ? '创建中…' : '创建作品'}
                <Icon name="arrowRight" size={16} />
              </button>
            )}
          </div>
        </div>

        <Modal
          open={discardOpen}
          title="清空本次草稿"
          desc="会清空这次新建作品填写的资料、上传/收集的章节和原作条目；不影响已经创建的作品。"
          onClose={() => setDiscardOpen(false)}
          footer={
            <>
              <button className="btn btn-quiet" onClick={() => setDiscardOpen(false)}>
                取消
              </button>
              <button className="btn btn-danger" onClick={() => void discardDraft()}>
                清空草稿
              </button>
            </>
          }
        >
          <p className="muted small">清空后页面会重新打开一个空白的新建流程。</p>
        </Modal>
      </main>
    </Shell>
  )
}

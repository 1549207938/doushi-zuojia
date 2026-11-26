import { useEffect, useState } from 'react'
import {
  AiButton,
  AiRatioControl,
  Field,
  LockButton,
  Icon,
  Modal,
  Progress,
  Ring,
  Tag,
  useToast,
} from '../components'
import type {
  ChapterStatus,
  CharacterState,
  Project,
  ScanReport,
  Version,
} from '../types'
import {
  buildContextPack,
  buildPrompt,
  canGenerate,
  chatCompletion,
  cleanChapterText,
  countWords,
  demoContinue,
  demoDraft,
  diffParagraphs,
  previousText,
  pushVersion,
  relativeTime,
  scanText,
  sleep,
  STATUS_META,
} from '../lib'
import { useStore } from '../store'
import {
  POLISH_MODE_LABELS,
  aiGenerate,
  aiPolish,
  type PolishMode,
} from '../ai-assist'
import { runWithAiRatio, useButtonRatio } from '../ai-ratio'
import { navigate } from '../router'
import { clearDraft, loadDraft, saveDraft } from '../draft'
import {
  EXPORT_FORMATS,
  exportFilename,
  getExportPrefs,
  mimeOf,
  renderChapter,
  saveExportFile,
  type ExportFormat,
} from '../export'

export default function ChapterStudio({
  project,
  chapterNo,
}: {
  project: Project
  chapterNo: number
}) {
  const { user, updateProject } = useStore()
  const { notify } = useToast()
  const settings = user!.settings
  const aiReady = canGenerate(settings)

  const chapter = project.chapters.find((c) => c.chapter === chapterNo)
  const outline = project.outlines.find((o) => o.chapter === chapterNo)
  const prev = previousText(project, chapterNo)
  const pack = buildContextPack(project, chapterNo, prev)
  const target = project.wordsPerChapter
  const meta = STATUS_META[chapter?.status || 'empty']

  const [text, setText] = useState('')
  const [busy, setBusy] = useState<string | null>(null)
  const [report, setReport] = useState<ScanReport | null>(null)
  const [promptOpen, setPromptOpen] = useState(false)
  const [trackOpen, setTrackOpen] = useState(false)
  const [stateDraft, setStateDraft] = useState<CharacterState[]>([])
  const [expanded, setExpanded] = useState<string | null>('style')
  const [versionOpen, setVersionOpen] = useState(false)
  const [selectedVersion, setSelectedVersion] = useState<Version | null>(null)
  const [zen, setZen] = useState(false)
  const [titleOpen, setTitleOpen] = useState(false)
  const [titleDraft, setTitleDraft] = useState('')
  const [elapsed, setElapsed] = useState(0)
  const [variation, setVariation] = useState('自动')
  const [polishMode, setPolishMode] = useState<PolishMode>('detail')
  const [generateRatio, setGenerateRatio] = useButtonRatio(
    `chapter:${project.id}:${chapterNo}:generate`,
  )
  const [continueRatio, setContinueRatio] = useButtonRatio(
    `chapter:${project.id}:${chapterNo}:continue`,
  )
  const [polishRatio, setPolishRatio] = useButtonRatio(
    `chapter:${project.id}:${chapterNo}:polish`,
  )
  const [publishOpen, setPublishOpen] = useState(false)
  const [unlockOpen, setUnlockOpen] = useState(false)
  const [unlockText, setUnlockText] = useState('')
  const [exportFormat, setExportFormat] = useState<ExportFormat>(
    () => getExportPrefs().format,
  )
  const [restoredDraft, setRestoredDraft] = useState(false)
  const draftKey = `chapter-draft:${project.id}:${chapterNo}`

  useEffect(() => {
    document.body.classList.toggle('zen-mode', zen)
    return () => document.body.classList.remove('zen-mode')
  }, [zen])

  useEffect(() => {
    const c = project.chapters.find((x) => x.chapter === chapterNo)
    const base = c?.final || c?.draft || ''
    setText(base)
    setReport(null)
    setRestoredDraft(false)
    let alive = true
    void loadDraft<{ text: string }>(draftKey).then((d) => {
      if (!alive) return
      const saved = d?.data?.text
      if (saved && saved.trim() && saved !== base) {
        setText(saved)
        setRestoredDraft(true)
        notify('已恢复上次未保存的正文', 'ok')
      }
    })
    return () => {
      alive = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chapterNo, project.id])

  // 输入中的正文自动存本地草稿；刷新/关闭页面后还能恢复。
  useEffect(() => {
    if (!chapter) return
    const base = chapter.final || chapter.draft || ''
    if (text === base) return
    const timer = window.setTimeout(() => {
      void saveDraft(draftKey, { text })
    }, 600)
    return () => window.clearTimeout(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [text, chapterNo, project.id, chapter?.final, chapter?.draft])

  useEffect(() => {
    if (!busy) {
      setElapsed(0)
      return
    }
    setElapsed(0)
    const timer = window.setInterval(() => setElapsed((n) => n + 1), 1000)
    return () => window.clearInterval(timer)
  }, [busy])

  if (!chapter) {
    return (
      <div className="page">
        <p>章节不存在。</p>
      </div>
    )
  }

  const words = countWords(text)
  const readyCount = pack.filter((p) => p.ready).length
  const versions = chapter.versions ?? []
  const locked = !!chapter.locked
  const publishChapter = () => {
    const body = text.trim()
    if (!body) {
      notify('还没有正文，先写一点再发布', 'warn')
      return
    }
    updateProject(project.id, (p) => ({
      ...p,
      chapters: p.chapters.map((c) =>
        c.chapter === chapterNo
          ? {
              ...c,
              draft: text,
              final: text,
              words: countWords(text),
              status: 'done' as ChapterStatus,
              locked: true,
              published: true,
              publishedAt: Date.now(),
              versions: pushVersion(c, text, '发布'),
            }
          : c,
      ),
    }))
    void clearDraft(draftKey)
    setRestoredDraft(false)
    setPublishOpen(false)
    notify('已确认发布：定稿锁文，已同步到我的收藏')
  }

  const unlockChapter = () => {
    if (unlockText.trim() !== '解锁') {
      notify('请输入「解锁」两个字确认', 'warn')
      return
    }
    updateProject(project.id, (p) => ({
      ...p,
      chapters: p.chapters.map((c) =>
        c.chapter === chapterNo
          ? {
              ...c,
              locked: false,
              published: false,
              publishedAt: undefined,
              status: 'drafted' as ChapterStatus,
              versions: pushVersion(c, text, '解锁前快照'),
            }
          : c,
      ),
    }))
    setUnlockOpen(false)
    setUnlockText('')
    notify('已解锁并撤回发布；修改后可重新发布')
  }

  const exportChapter = async () => {
    try {
      const currentProject = {
        ...project,
        chapters: project.chapters.map((c) =>
          c.chapter === chapterNo
            ? { ...c, draft: text, final: text, words: countWords(text) }
            : c,
        ),
      }
      const content = renderChapter(currentProject, chapterNo, exportFormat)
      const name = exportFilename(project, `第${chapterNo}章`, exportFormat)
      const way = await saveExportFile(name, content, mimeOf(exportFormat))
      if (way !== 'cancel') notify(way === 'picker' ? '已导出本章' : '已下载本章文件')
    } catch (e) {
      if ((e as Error).name !== 'AbortError') {
        notify(`导出失败：${(e as Error).message}`, 'error')
      }
    }
  }

  const saveText = (
    v: string,
    status?: ChapterStatus,
    versionLabel?: string,
  ) => {
    void clearDraft(draftKey)
    setRestoredDraft(false)
    updateProject(project.id, (p) => ({
      ...p,
      chapters: p.chapters.map((c) =>
        c.chapter === chapterNo
          ? {
              ...c,
              draft: v,
              words: countWords(v),
              versions: versionLabel
                ? pushVersion(c, v, versionLabel)
                : c.versions,
              status:
                status ??
                (c.status === 'empty' && v ? 'drafted' : c.status),
              updatedAt: Date.now(),
            }
          : c,
      ),
    }))
  }

  const generate = async (mode: '整章' | '续写') => {
    if (mode === '整章' && text.trim() && !window.confirm('当前正文会被覆盖，确定重新生成？'))
      return
    setBusy(mode)
    try {
      let out = ''
      if (settings.provider === 'demo') {
        await sleep(1100)
        out =
          mode === '续写'
            ? text + '\n' + demoContinue(project, chapterNo)
            : demoDraft(project, chapterNo, prev)
      } else {
        const ratioForMode = mode === '整章' ? generateRatio : continueRatio
        out = await runWithAiRatio(ratioForMode, async () => {
          const base = buildPrompt(
            project,
            chapterNo,
            prev,
            mode === '续写' ? '后半章' : '整章',
          )
          const isRewrite = mode === '整章' && text.trim().length > 0
          const angles: Record<string, string> = {
            自动: '自动选择一个新的切入角度',
            更多对话: '增加对话推进，减少叙述，让角色用说话与停顿表达',
            更克制: '更克制：少写心理，多用动作、物件与留白',
            更生活化: '更生活化：加入日常细节与毛边，减少戏剧化',
            更贴近原作: '更贴近原作漫画的叙事节奏与人物语气',
            换视角: '换一个在场角色的视角来观察同一场景',
          }
          const userMsg =
            mode === '续写'
              ? `${base}\n\n## 已写好的前半章（从下面停下的地方继续）\n${text.slice(
                  -2600,
                )}\n\n请直接续写后半章，不要重复前半章内容。`
              : isRewrite
                ? `${base}\n\n## 重写要求（这是重写，不是第一次写）\n上一版正文摘录：\n${text.slice(
                    0,
                    1200,
                  )}\n……\n${text.slice(
                    -800,
                  )}\n\n新版本必须与上一版明显不同：${
                    angles[variation] || angles['自动']
                  }。允许新的细节、比喻与对话，但必须严格保持：细纲事件、结尾钩子、人物关系、时间线、已锁定档案、创作决定；不得新增细纲之外的重大情节。`
                : base
          return chatCompletion(
            settings,
            [
              {
                role: 'system',
                content:
                  '你是一位中文长篇小说作者，严格按细纲、角色卡与既有文风写作。只输出正文，不要标题、不要解释、不要分点。',
              },
              { role: 'user', content: userMsg },
            ],
            isRewrite ? 1.05 : undefined,
          )
        })
      }
      const cleaned = cleanChapterText(out)
      setText(cleaned)
      saveText(cleaned, 'drafted', 'AI 初稿')
      notify(mode === '续写' ? '已续写后半章' : '初稿已生成')
    } catch (e) {
      notify(`生成失败：${(e as Error).message}`, 'error')
    } finally {
      setBusy(null)
    }
  }

  const polishDraft = async () => {
    if (!text.trim() || locked) return
    setBusy('润笔')
    try {
      const v = await runWithAiRatio(polishRatio, () =>
        aiPolish({
          settings,
          project,
          task: 'prose',
          label: '本章正文',
          current: text,
          extra: {
            章节号: `第 ${chapterNo} 章`,
            细纲事件: outline?.event || '',
            本章结尾钩子: outline?.hook || '',
            上一章结尾: prev.slice(-600),
          },
          mode: polishMode,
        }),
      )
      if (!v.trim()) throw new Error('没有返回润色结果')
      const cleaned = cleanChapterText(v)
      setText(cleaned)
      saveText(
        cleaned,
        'drafted',
        `AI 润笔（${POLISH_MODE_LABELS[polishMode].split(' · ')[0]}）`,
      )
      notify(
        `${polishMode === 'expand' ? '已扩写' : polishMode === 'detail' ? '已补足细节' : '已润笔'}：保留原情节，已存为新版本`,
      )
    } catch (e) {
      notify(`润笔失败：${(e as Error).message}`, 'error')
    } finally {
      setBusy(null)
    }
  }

  const runCheck = () => {
    if (!text.trim()) {
      notify('还没有正文可以检查', 'warn')
      return
    }
    const r = scanText(text, project, chapterNo)
    setReport(r)
    const pick = (types: string[]) =>
      r.issues
        .filter((i) => types.includes(i.type))
        .map((i) => i.title)
        .join('；') || '未发现明显问题'
    updateProject(project.id, (p) => ({
      ...p,
      chapters: p.chapters.map((c) =>
        c.chapter === chapterNo
          ? {
              ...c,
              consistency: {
                voice: pick(['角色', '对话']),
                facts: pick(['事实']),
                pacing: pick(['节奏']),
              },
              status: c.status === 'empty' ? c.status : 'checked',
            }
          : c,
      ),
    }))
    notify(`一致性检查完成 · 风格分 ${r.score}`)
  }

  const runScan = () => {
    if (!text.trim()) {
      notify('还没有正文可以扫描', 'warn')
      return
    }
    setReport(scanText(text, project, chapterNo))
    notify('去 AI 味扫描完成')
  }

  const openTracking = () => {
    const states =
      project.tracking.characterStates.length > 0
        ? project.tracking.characterStates
        : project.bible.characters.slice(0, 6).map((c) => ({
            name: c.name,
            knows: '',
            unknown: '',
            mood: '',
          }))
    setStateDraft(states.map((s) => ({ ...s })))
    setTrackOpen(true)
  }

  const complete = () => {
    updateProject(project.id, (p) => ({
      ...p,
      tracking: { characterStates: stateDraft },
      chapters: p.chapters.map((c) =>
        c.chapter === chapterNo
          ? {
              ...c,
              draft: text,
              final: text,
              words: countWords(text),
              versions: pushVersion(c, text, '定稿'),
              status: 'done',
            }
          : c,
      ),
    }))
    setTrackOpen(false)
    notify(`第 ${chapterNo} 章完成，状态表已更新`)
    if (chapterNo < project.targetChapters) {
      navigate(`/p/${project.id}/chapter/${chapterNo + 1}`)
    } else {
      navigate(`/p/${project.id}/chapters`)
    }
  }

  const prompt = buildPrompt(project, chapterNo, prev)

  const restoreVersion = () => {
    if (locked) {
      notify('本章已锁定，不能回滚版本', 'warn')
      return
    }
    if (!selectedVersion) return
    setText(selectedVersion.text)
    saveText(
      selectedVersion.text,
      'drafted',
      `回滚自「${selectedVersion.label}」`,
    )
    setVersionOpen(false)
    setSelectedVersion(null)
    notify('已恢复该版本，旧稿已另存为版本快照')
  }

  const copyPrompt = async () => {
    try {
      await navigator.clipboard.writeText(prompt)
      notify('上下文包提示词已复制')
    } catch {
      notify('复制失败，请手动选择', 'warn')
    }
  }

  return (
    <div className="studio">
      <div className="studio-head">
        <button
          className="icon-btn"
          onClick={() => navigate(`/p/${project.id}/chapters`)}
          title="返回章节列表"
        >
          <Icon name="arrowLeft" size={18} />
        </button>
        <div className="studio-title">
          <p className="eyebrow">
            续写 · {outline ? '细纲已冻结' : '暂无细纲'}
          </p>
          <div className="studio-title-row">
            <h2>{chapter.title || `第 ${chapterNo} 章`}</h2>
            <button
              className="title-edit-btn"
              title={locked ? '本章已锁定' : '修改章节标题'}
              disabled={locked}
              onClick={() => {
                setTitleDraft(chapter.title)
                setTitleOpen(true)
              }}
            >
              <Icon name="pen" size={14} />
            </button>
          </div>
        </div>
        <div className="studio-status">
          <Tag tone={chapter.published ? 'green' : meta.tone}>
            {chapter.published ? '已发布' : meta.label}
          </Tag>
          {chapter.published ? (
            <button
              className="btn btn-quiet btn-sm"
              onClick={() => {
                setUnlockText('')
                setUnlockOpen(true)
              }}
            >
              解锁
            </button>
          ) : (
            <button
              className="btn btn-primary btn-sm"
              disabled={!text.trim()}
              onClick={() => setPublishOpen(true)}
            >
              确认发布
            </button>
          )}
          <span className="studio-count">
            <b>{words.toLocaleString()}</b> / {target} 字
          </span>
        </div>
        <div className="studio-nav">
          {chapter.status === 'done' && (
            <button
              className="btn btn-quiet btn-sm"
              disabled={locked}
              onClick={() => {
                if (
                  !window.confirm('重开后本章回到「初稿」状态，正文保留。继续？')
                )
                  return
                updateProject(project.id, (p) => ({
                  ...p,
                  chapters: p.chapters.map((c) =>
                    c.chapter === chapterNo
                      ? {
                          ...c,
                          status: 'drafted',
                          final: '',
                          versions: pushVersion(c, text, '重开前快照'),
                        }
                      : c,
                  ),
                }))
                notify('已重开本章')
              }}
            >
              重开
            </button>
          )}
          <button
            className="btn btn-quiet btn-sm"
            disabled={chapterNo <= project.existingCount + 1}
            onClick={() => {
              saveText(text)
              navigate(`/p/${project.id}/chapter/${chapterNo - 1}`)
            }}
          >
            上一章
          </button>
          <button
            className="btn btn-quiet btn-sm"
            disabled={chapterNo >= project.targetChapters}
            onClick={() => {
              saveText(text)
              navigate(`/p/${project.id}/chapter/${chapterNo + 1}`)
            }}
          >
            下一章
          </button>
        </div>
      </div>

      <div className="studio-body">
        <div className="studio-editor card">
          <div className="studio-toolbar">
            <span className="toolbar-hint">
              <Icon name="pen" size={14} /> 正文
            </span>
            {restoredDraft && (
              <span className="restored-tip" title="刷新前未保存的正文已恢复，点保存写入项目">
                已恢复未保存正文
              </span>
            )}
            <span className="muted small">
              目标 {target} 字 · 建议 4—6 个场景
            </span>
            <div className="toolbar-actions">
              <select
                className="input input-sm export-format"
                value={exportFormat}
                onChange={(e) => setExportFormat(e.target.value as ExportFormat)}
                title="导出格式"
              >
                {EXPORT_FORMATS.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.label}
                  </option>
                ))}
              </select>
              <button className="btn btn-quiet btn-sm" onClick={exportChapter}>
                <Icon name="download" size={14} />
                导出本章
              </button>
              <button
                className="btn btn-quiet btn-sm"
                onClick={() => {
                  setSelectedVersion(null)
                  setVersionOpen(true)
                }}
              >
                <Icon name="clock" size={14} />
                版本{versions.length ? ` ${versions.length}` : ''}
              </button>
              <button
                className={`btn btn-quiet btn-sm ${zen ? 'active' : ''}`}
                onClick={() => setZen((z) => !z)}
              >
                <Icon name="eye" size={14} />
                {zen ? '退出专注' : '专注'}
              </button>
              <button
                className="btn btn-quiet btn-sm"
                disabled={locked}
                onClick={() => saveText(text, undefined, '手动保存')}
              >
                保存
              </button>
              <button
                className="btn btn-outline btn-sm"
                disabled={locked}
                onClick={runCheck}
              >
                <Icon name="scan" size={14} />
                一致性检查
              </button>
            </div>
          </div>
          <textarea
            className="manuscript"
            readOnly={locked}
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
                e.preventDefault()
                saveText(text, undefined, '手动保存')
                notify('已保存')
              }
            }}
            placeholder={
              chapterNo === project.existingCount + 1
                ? '从上一章结尾接着写。或者先在右侧点击「生成初稿」。'
                : '这一章还没有正文。'
            }
            spellCheck={false}
          />
          <div className="studio-foot">
            <div className="word-meter">
              <Progress value={(words / target) * 100} />
              <span className={words >= target * 0.9 ? 'ok' : ''}>
                {words.toLocaleString()} 字
                {words < target * 0.72 && words > 0 && ' · 字数不足，建议续写后半章'}
              </span>
            </div>
            <div className="studio-foot-actions">
              <button
                className="btn btn-ghost btn-sm"
                onClick={() => setPromptOpen(true)}
              >
                <Icon name="copy" size={14} />
                查看上下文包
              </button>
              <button
                className="btn btn-primary btn-sm"
                onClick={openTracking}
                disabled={locked}
              >
                <Icon name="check" size={15} />
                标记完成
              </button>
            </div>
          </div>
        </div>

        <aside className="studio-rail">
          <section className="card card-pad rail-card">
            <div className="rail-head">
              <h4>AI 助手</h4>
              <div className="row-gap">
                {settings.provider === 'demo' && <Tag tone="gold">演示模式</Tag>}
              </div>
            </div>
            <button
              className="ai-btn primary"
              onClick={() => generate('整章')}
              disabled={!!busy || locked || !aiReady}
              title={!aiReady ? '请先在「设置」填写并保存 API Key' : undefined}
            >
              <Icon name="sparkles" size={17} />
              <span>
                <b>
                  {busy === '整章'
                    ? `正在生成… ${elapsed}s`
                    : text
                      ? '重新生成初稿'
                      : '生成初稿'}
                </b>
                <small>按上下文包与细纲，生成 4,000+ 字</small>
              </span>
            </button>
            <div className="ai-action-ratio">
              <span>生成初稿比例</span>
              <AiRatioControl
                compact
                value={generateRatio}
                onChange={setGenerateRatio}
              />
            </div>
            <button
              className="ai-btn"
              onClick={() => generate('续写')}
              disabled={!!busy || !text || locked || !aiReady}
              title={!aiReady ? '请先在「设置」填写并保存 API Key' : undefined}
            >
              <Icon name="pen" size={17} />
              <span>
                <b>
                  {busy === '续写' ? `正在续写… ${elapsed}s` : '续写后半章'}
                </b>
                <small>字数不够时，分两段写，不要压缩</small>
              </span>
            </button>
            <div className="ai-action-ratio">
              <span>续写比例</span>
              <AiRatioControl
                compact
                value={continueRatio}
                onChange={setContinueRatio}
              />
            </div>
            {text.trim() && (
              <div className="variation-row polish-mode-row">
                <span className="mini-label">润笔方式</span>
                <select
                  className="input input-sm"
                  value={polishMode}
                  disabled={locked}
                  onChange={(e) => setPolishMode(e.target.value as PolishMode)}
                >
                  {(Object.keys(POLISH_MODE_LABELS) as PolishMode[]).map((m) => (
                    <option key={m} value={m}>
                      {POLISH_MODE_LABELS[m]}
                    </option>
                  ))}
                </select>
              </div>
            )}
            {text.trim() && (
              <button
                className="ai-btn"
                onClick={polishDraft}
                disabled={!!busy || locked || !aiReady}
                title={
                  !aiReady
                    ? '请先在「设置」填写并保存 API Key'
                    : '只改表达与细节，不改变情节、人物与事实'
                }
              >
                <Icon name="pen" size={17} />
                <span>
                  <b>{busy === '润笔' ? `润笔中… ${elapsed}s` : 'AI 润笔 / 延展'}</b>
                  <small>补细节、扩写或贴近原作，不动情节</small>
                </span>
              </button>
            )}
            {text.trim() && (
              <div className="variation-row">
                <span className="mini-label">重写方向</span>
                <select
                  className="input input-sm"
                  value={variation}
                  disabled={locked}
                  onChange={(e) => setVariation(e.target.value)}
                >
                  {['自动', '更多对话', '更克制', '更生活化', '更贴近原作', '换视角'].map(
                    (x) => (
                      <option key={x}>{x}</option>
                    ),
                  )}
                </select>
              </div>
            )}
            <button className="ai-btn" onClick={runScan} disabled={!text || locked}>
              <Icon name="scan" size={17} />
              <span>
                <b>去 AI 味扫描</b>
                <small>金句结尾 / 对称心理 / 比喻密度</small>
              </span>
            </button>
            <p className="rail-note">
              {!aiReady
                ? 'AI 服务待配置：到「设置」选择服务商并填写 API Key 后才能生成。'
                : settings.provider === 'demo'
                  ? '演示模式生成的是结构草稿。到「设置」填入 API 后，会按上下文包生成完整正文。'
                  : '每次生成都会附带文风样本、角色卡、世界书、伏笔与上一章结尾。'}
            </p>
          </section>

          {report && (
            <section className="card card-pad rail-card">
              <div className="rail-head">
                <h4>检查报告</h4>
                <Ring value={report.score} size={52} stroke={5} label={`${report.score}`} />
              </div>
              <div className="scan-metrics">
                <span>
                  <b>{report.words}</b> 字
                </span>
                <span>
                  <b>{Math.round(report.dialogueRatio * 100)}%</b> 对话
                </span>
                <span>
                  <b>{report.metaphorPer1000.toFixed(1)}</b> 比喻/千字
                </span>
                <span>
                  <b>{report.paragraphs}</b> 段
                </span>
              </div>
              <div className="issue-list">
                {report.issues.length === 0 && (
                  <p className="muted small">没有发现明显问题。</p>
                )}
                {report.issues.map((i) => (
                  <div key={i.id} className={`issue ${i.severity}`}>
                    <div className="issue-head">
                      <Tag
                        tone={
                          i.severity === 'high'
                            ? 'sakura'
                            : i.severity === 'mid'
                              ? 'gold'
                              : 'gray'
                        }
                      >
                        {i.type}
                      </Tag>
                      <b>{i.title}</b>
                    </div>
                    <p>{i.detail}</p>
                    {i.excerpt && <blockquote>{i.excerpt}</blockquote>}
                  </div>
                ))}
              </div>
            </section>
          )}

          <section className="card card-pad rail-card">
            <div className="rail-head">
              <h4>上下文包</h4>
              <Tag tone={readyCount === pack.length ? 'green' : 'gold'}>
                {readyCount}/{pack.length}
              </Tag>
            </div>
            <div className="ctx-list">
              {pack.map((item) => (
                <div
                  key={item.key}
                  className={`ctx-item ${item.ready ? 'ready' : ''}`}
                >
                  <button
                    className="ctx-head"
                    onClick={() =>
                      setExpanded(expanded === item.key ? null : item.key)
                    }
                  >
                    <span className="ctx-dot">
                      {item.ready ? (
                        <Icon name="check" size={11} />
                      ) : (
                        <Icon name="alert" size={11} />
                      )}
                    </span>
                    <span className="ctx-label">{item.label}</span>
                    <span className="ctx-detail">{item.detail}</span>
                    <Icon
                      name="chevronDown"
                      size={14}
                      className={expanded === item.key ? 'rot' : ''}
                    />
                  </button>
                  {expanded === item.key && (
                    <pre className="ctx-body">
                      {item.content || '（这一项还是空的）'}
                    </pre>
                  )}
                </div>
              ))}
            </div>
          </section>

          {outline && (
            <section className="card card-pad rail-card">
              <div className="rail-head">
                <h4>本章细纲</h4>
                <Tag tone="green">已冻结</Tag>
              </div>
              <p className="outline-event-text">{outline.event}</p>
              <div className="outline-grid">
                <div>
                  <span className="mini-label">情绪</span>
                  <p>
                    {outline.emotionFrom} → {outline.emotionTo}
                  </p>
                </div>
                <div>
                  <span className="mini-label">钩子</span>
                  <p>{outline.hook}</p>
                </div>
              </div>
            </section>
          )}
        </aside>
      </div>

      <Modal
        open={promptOpen}
        title="本章上下文包"
        desc="这就是每次生成正文时，附在提示词里的全部材料。"
        onClose={() => setPromptOpen(false)}
        width={760}
        footer={
          <>
            <button className="btn btn-quiet" onClick={() => setPromptOpen(false)}>
              关闭
            </button>
            <button className="btn btn-primary" onClick={copyPrompt}>
              <Icon name="copy" size={15} />
              复制提示词
            </button>
          </>
        }
      >
        <pre className="prompt-pre">{prompt}</pre>
      </Modal>

      <Modal
        open={trackOpen}
        title={`完成第 ${chapterNo} 章`}
        desc="更新角色状态追踪表。下一章生成时会带上它。"
        onClose={() => setTrackOpen(false)}
        width={720}
        footer={
          <>
            <button className="btn btn-quiet" onClick={() => setTrackOpen(false)}>
              再改改
            </button>
            <button className="btn btn-primary" onClick={complete}>
              <Icon name="check" size={15} />
              {chapterNo < project.targetChapters
                ? '完成并进入下一章'
                : '完成全章'}
            </button>
          </>
        }
      >
        <div className="state-editor">
          {stateDraft.map((s, i) => (
            <div key={s.name} className="state-row">
              <b>{s.name}</b>
              {(
                [
                  ['knows', '此刻知道什么'],
                  ['unknown', '还不知道什么'],
                  ['mood', '情绪落在哪'],
                ] as const
              ).map(([key, label]) => (
                <label key={key} className="state-field">
                  <span>{label}</span>
                  <input
                    className="input input-sm"
                    value={s[key]}
                    onChange={(e) =>
                      setStateDraft((arr) =>
                        arr.map((it, idx) =>
                          idx === i ? { ...it, [key]: e.target.value } : it,
                        ),
                      )
                    }
                  />
                </label>
              ))}
            </div>
          ))}
        </div>
      </Modal>

      <Modal
        open={titleOpen}
        title="修改章节标题"
        desc="标题会显示在章节列表、总览和导出的正文里。"
        onClose={() => setTitleOpen(false)}
        width={520}
        footer={
          <>
            <button className="btn btn-quiet" onClick={() => setTitleOpen(false)}>
              取消
            </button>
            <button
              className="btn btn-primary"
              onClick={() => {
                updateProject(project.id, (p) => ({
                  ...p,
                  chapters: p.chapters.map((c) =>
                    c.chapter === chapterNo
                      ? { ...c, title: titleDraft.trim() }
                      : c,
                  ),
                }))
                setTitleOpen(false)
                notify('标题已更新')
              }}
            >
              保存标题
            </button>
          </>
        }
      >
        <Field
          label="章节标题"
          hint="可以留空，列表里会显示「第 N 章」。"
          action={
            <AiButton
              ratioKey={`chapter:${chapterNo}:tracking`}
              onGenerate={async () => {
                try {
                  const v = await aiGenerate({
                    settings,
                    project,
                    task: 'chapterTitle',
                    label: '章节标题',
                    current: titleDraft,
                    extra: {
                      章节号: `第 ${chapterNo} 章`,
                      细纲事件: outline?.event || '',
                      上一章结尾: prev.slice(-400),
                    },
                  })
                  if (v) setTitleDraft(v)
                } catch (e) {
                  notify((e as Error).message, 'error')
                }
              }}
              onPolish={async () => {
                try {
                  const v = await aiPolish({
                    settings,
                    project,
                    task: 'chapterTitle',
                    label: '章节标题',
                    current: titleDraft,
                    extra: {
                      章节号: `第 ${chapterNo} 章`,
                      细纲事件: outline?.event || '',
                    },
                  })
                  if (v) setTitleDraft(v)
                } catch (e) {
                  notify((e as Error).message, 'error')
                }
              }}
              polishDisabled={!titleDraft.trim()}
            />
          }
        >
          <input
            className="input"
            value={titleDraft}
            onChange={(e) => setTitleDraft(e.target.value)}
            placeholder={`第 ${chapterNo} 章`}
            autoFocus
          />
        </Field>
      </Modal>

      <Modal
        open={versionOpen}
        title={`第 ${chapterNo} 章 · 版本`}
        desc="每次生成、手动保存、定稿都会留下快照。选一个版本查看与当前正文的差异。"
        onClose={() => {
          setVersionOpen(false)
          setSelectedVersion(null)
        }}
        width={900}
        footer={
          selectedVersion ? (
            <>
              <button
                className="btn btn-quiet"
                onClick={() => setSelectedVersion(null)}
              >
                取消选择
              </button>
              <button className="btn btn-primary" onClick={restoreVersion}>
                <Icon name="refresh" size={15} />
                恢复此版本
              </button>
            </>
          ) : (
            <button
              className="btn btn-quiet"
              onClick={() => setVersionOpen(false)}
            >
              关闭
            </button>
          )
        }
      >
        <div className="version-layout">
          <div className="version-list">
            {versions.length === 0 && (
              <p className="muted small">
                还没有版本。点「生成初稿」或「保存」就会留下第一份快照。
              </p>
            )}
            {versions.map((v) => (
              <button
                key={v.id}
                className={`version-item ${
                  selectedVersion?.id === v.id ? 'on' : ''
                }`}
                onClick={() => setSelectedVersion(v)}
              >
                <span className="version-dot" />
                <span className="version-main">
                  <b>{v.label}</b>
                  <small>
                    {relativeTime(v.ts)} · {v.words} 字
                  </small>
                </span>
                {selectedVersion?.id === v.id && (
                  <Icon name="check" size={14} />
                )}
              </button>
            ))}
          </div>
          <div className="version-diff">
            {selectedVersion ? (
              <>
                <div className="diff-head">
                  对比：{selectedVersion.label} → 当前稿
                  <span className="muted small">红=删除，绿=新增</span>
                </div>
                <div className="diff-body">
                  {diffParagraphs(selectedVersion.text, text).map((d, i) => (
                    <p key={i} className={`diff-line ${d.type}`}>
                      {d.text}
                    </p>
                  ))}
                </div>
              </>
            ) : (
              <p className="muted small">
                选择左侧一个版本，与当前正文逐段对比。
              </p>
            )}
          </div>
        </div>
      </Modal>

      <Modal
        open={publishOpen}
        title="确认发布"
        desc="发布后本章会定稿锁文，并实时出现在「我的收藏」；普通编辑将不能修改。"
        onClose={() => setPublishOpen(false)}
        footer={
          <>
            <button className="btn btn-quiet" onClick={() => setPublishOpen(false)}>
              再检查一下
            </button>
            <button className="btn btn-primary" onClick={publishChapter}>
              确认发布
            </button>
          </>
        }
      >
        <p className="muted small">
          第 {chapterNo} 章 · {words.toLocaleString()} 字。发布前请确认没有需要再改的地方。
        </p>
      </Modal>

      <Modal
        open={unlockOpen}
        title="特殊情况解锁"
        desc="解锁会撤回发布状态，已发布内容会从收藏页暂时消失；修改后需要重新发布。"
        onClose={() => setUnlockOpen(false)}
        footer={
          <>
            <button className="btn btn-quiet" onClick={() => setUnlockOpen(false)}>
              取消
            </button>
            <button className="btn btn-danger" onClick={unlockChapter}>
              确认解锁
            </button>
          </>
        }
      >
        <Field label="输入「解锁」两个字确认">
          <input
            className="input"
            value={unlockText}
            onChange={(e) => setUnlockText(e.target.value)}
            placeholder="解锁"
          />
        </Field>
      </Modal>
    </div>
  )
}

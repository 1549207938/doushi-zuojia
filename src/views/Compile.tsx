import { useMemo, useState } from 'react'
import { Icon, Progress, Tag, useToast } from '../components'
import {
  countWords,
  downloadFile,
  exportMarkdown,
  projectStats,
  scanText,
  STATUS_META,
} from '../lib'
import {
  EXPORT_FORMATS,
  exportFilename,
  getExportPrefs,
  mimeOf,
  renderProject,
  saveExportFile,
  type ExportFormat,
} from '../export'
import type { Project } from '../types'

const PASSES = [
  {
    key: 'rhythm',
    n: '第一遍',
    title: '读节奏',
    desc: '只看每章的开头和结尾，检查各章钩子是否重复。',
  },
  {
    key: 'arc',
    n: '第二遍',
    title: '读角色弧线',
    desc: '单独追踪主角、对手与重要配角三条线，看每一幕结束时状态变化是否成立。',
  },
  {
    key: 'style',
    n: '第三遍',
    title: '读文风一致性',
    desc: '抽开头、中段、后段各读 2000 字，感受语感是否漂移。',
  },
]

export default function Compile({ project }: { project: Project }) {
  const { notify } = useToast()
  const stats = projectStats(project)
  const [checked, setChecked] = useState<Record<string, boolean>>({})

  const doneChapters = project.chapters.filter((c) => c.words > 0)
  const writableChapters = project.chapters.filter(
    (c) => c.words > 0 || (c.final || c.draft).trim(),
  )
  const [exportSelected, setExportSelected] = useState<number[]>(
    () => writableChapters.map((c) => c.chapter),
  )
  const [includeSource, setIncludeSource] = useState(true)
  const [exportFormat, setExportFormat] = useState<ExportFormat>(
    () => getExportPrefs().format,
  )
  const selectedSet = new Set(exportSelected)
  const toggleChapter = (n: number) => {
    setExportSelected((prev) =>
      prev.includes(n) ? prev.filter((x) => x !== n) : [...prev, n].sort((a, b) => a - b),
    )
  }
  const toggleAllChapters = (on: boolean) => {
    setExportSelected(on ? writableChapters.map((c) => c.chapter) : [])
  }

  const endings = doneChapters.map((c) => {
    const text = (c.final || c.draft).trim()
    const paras = text.split(/\n\s*\n/).filter(Boolean)
    return {
      chapter: c.chapter,
      last: (paras[paras.length - 1] || '').slice(0, 70),
    }
  })

  const hookWords = ['电话', '短信', '消息', '门', '名字', '回头', '声音', '沉默', '雨']
  const hotWords = hookWords
    .map((w) => ({
      word: w,
      count: endings.filter((e) => e.last.includes(w)).length,
    }))
    .filter((x) => x.count >= 2)

  const reports = doneChapters.map((c) => ({
    chapter: c.chapter,
    report: scanText(c.final || c.draft, project, c.chapter),
    status: c.status,
  }))
  const avgScore = reports.length
    ? Math.round(reports.reduce((a, r) => a + r.report.score, 0) / reports.length)
    : 0

  const maxDone = doneChapters.reduce((a, c) => Math.max(a, c.chapter), 0)
  const overdue = project.bible.foreshadows.filter(
    (f) => f.status === 'open' && f.plannedCh <= maxDone,
  )
  const unchecked = doneChapters.filter(
    (c) => !c.consistency.voice && c.status !== 'done',
  )
  const shortOnes = doneChapters.filter(
    (c) => c.words > 0 && c.words < project.wordsPerChapter * 0.72,
  )

  const issues = useMemo(() => {
    const list: { title: string; detail: string; tone: 'sakura' | 'gold' }[] = []
    if (overdue.length)
      list.push({
        title: `${overdue.length} 条伏笔逾期`,
        detail: overdue.map((f) => `${f.id}（计划第 ${f.plannedCh} 章）`).join('、'),
        tone: 'sakura',
      })
    if (unchecked.length)
      list.push({
        title: `${unchecked.length} 章没做一致性检查`,
        detail: unchecked.map((c) => `第 ${c.chapter} 章`).join('、'),
        tone: 'gold',
      })
    if (shortOnes.length)
      list.push({
        title: `${shortOnes.length} 章字数偏短`,
        detail: shortOnes
          .map((c) => `第 ${c.chapter} 章 ${c.words} 字`)
          .join('、'),
        tone: 'gold',
      })
    return list
  }, [project])

  const exportMd = async () => {
    if (!exportSelected.length) {
      notify('先在「导出章节设置」里勾选要导出的章节', 'warn')
      return
    }
    try {
      const content = renderProject(project, exportFormat, {
        chapters: exportSelected,
        includeSource,
      })
      const suffix =
        exportSelected.length === writableChapters.length ? '全本' : '选章'
      const name = exportFilename(project, suffix, exportFormat)
      const way = await saveExportFile(name, content, mimeOf(exportFormat))
      if (way !== 'cancel') {
        notify(
          way === 'picker'
            ? `已导出 ${exportSelected.length} 章`
            : `已下载 ${exportSelected.length} 章文件`,
        )
      }
    } catch (e) {
      if ((e as Error).name !== 'AbortError') {
        notify(`导出失败：${(e as Error).message}`, 'error')
      }
    }
  }

  const exportJson = async () => {
    try {
      const way = await saveExportFile(
        `${project.title}-备份.json`,
        JSON.stringify(project, null, 2),
        'application/json',
      )
      if (way !== 'cancel') notify(way === 'picker' ? '已导出项目备份' : '已下载项目备份')
    } catch (e) {
      if ((e as Error).name !== 'AbortError') {
        notify(`导出失败：${(e as Error).message}`, 'error')
      }
    }
  }

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <p className="eyebrow">第四阶段 · 预计 3—5 天</p>
          <h1 className="page-title">统稿</h1>
          <p className="page-sub">
            不要逐章精修。先做三遍通读，再集中修一遍，然后定稿。
          </p>
        </div>
        <div className="page-actions">
          <Tag tone={stats.stage3 ? 'green' : 'gold'}>
            {stats.done}/{stats.total} 章完成
          </Tag>
          <button className="btn btn-outline" onClick={exportJson}>
            <Icon name="download" size={15} />
            备份
          </button>
          <button className="btn btn-primary" onClick={exportMd}>
            <Icon name="download" size={15} />
            导出全文
          </button>
        </div>
      </div>

      <div className="card card-pad">
        <div className="card-head">
          <h3>三遍通读</h3>
          <span className="muted small">
            完成度 {Object.values(checked).filter(Boolean).length}/3
          </span>
        </div>
        <Progress
          value={(Object.values(checked).filter(Boolean).length / 3) * 100}
        />
        <div className="pass-list">
          {PASSES.map((p) => (
            <button
              key={p.key}
              className={`pass-card ${checked[p.key] ? 'done' : ''}`}
              onClick={() =>
                setChecked((c) => ({ ...c, [p.key]: !c[p.key] }))
              }
            >
              <span className="pass-check">
                {checked[p.key] ? (
                  <Icon name="check" size={14} />
                ) : (
                  <span className="pass-num">{p.n}</span>
                )}
              </span>
              <span className="pass-main">
                <b>{p.title}</b>
                <small>{p.desc}</small>
              </span>
              <span className="pass-state">
                {checked[p.key] ? '已读' : '待读'}
              </span>
            </button>
          ))}
        </div>
      </div>

      <div className="overview-cols">
        <section className="card card-pad">
          <div className="card-head">
            <h3>中程体检</h3>
            <Tag tone={issues.length ? 'sakura' : 'green'}>
              {issues.length ? `${issues.length} 项待处理` : '状态良好'}
            </Tag>
          </div>
          {issues.length === 0 ? (
            <p className="muted small">
              没有逾期伏笔、没有漏检章节、字数都在目标线上。
            </p>
          ) : (
            <div className="health-list">
              {issues.map((i) => (
                <div key={i.title} className="health-item">
                  <Tag tone={i.tone}>注意</Tag>
                  <div>
                    <b>{i.title}</b>
                    <p className="muted small">{i.detail}</p>
                  </div>
                </div>
              ))}
            </div>
          )}
          <div className="divider" />
          <div className="mini-stats">
            <div>
              <span>伏笔回收率</span>
              <b>
                {project.bible.foreshadows.length
                  ? Math.round(
                      (project.bible.foreshadows.filter(
                        (f) => f.status === 'done',
                      ).length /
                        project.bible.foreshadows.length) *
                        100,
                    )
                  : 0}
                %
              </b>
            </div>
            <div>
              <span>平均风格分</span>
              <b>{avgScore}</b>
            </div>
            <div>
              <span>已写字数</span>
              <b>{stats.totalWords.toLocaleString()}</b>
            </div>
          </div>
        </section>

        <section className="card card-pad">
          <div className="card-head">
            <h3>重复钩子检查</h3>
          </div>
          {hotWords.length === 0 ? (
            <p className="muted small">最近章节的结尾没有明显重复的关键词。</p>
          ) : (
            <div className="hook-chips">
              {hotWords.map((h) => (
                <Tag key={h.word} tone="gold">
                  「{h.word}」出现在 {h.count} 章结尾
                </Tag>
              ))}
            </div>
          )}
          <div className="divider" />
          <p className="muted small">
            连续五章都用同一种结尾方式，就要换钩子。下面是最近章节的结尾摘录。
          </p>
          <div className="ending-list">
            {endings.slice(-6).reverse().map((e) => (
              <div key={e.chapter} className="ending-row">
                <span className="ending-no">第 {e.chapter} 章</span>
                <span className="ending-text">{e.last || '（空）'}</span>
              </div>
            ))}
          </div>
        </section>
      </div>

      <section className="card card-pad">
        <div className="card-head">
          <h3>文风一致性</h3>
          <span className="muted small">
            {reports.length} 章已扫描 · 平均 {avgScore} 分
          </span>
        </div>
        {reports.length === 0 ? (
          <p className="muted small">还没有可扫描的正文。</p>
        ) : (
          <div className="score-table">
            {reports.map((r) => (
              <div key={r.chapter} className="score-row">
                <span className="score-ch">第 {r.chapter} 章</span>
                <div className="score-bar">
                  <span
                    style={{ width: `${r.report.score}%` }}
                    className={
                      r.report.score >= 80
                        ? 'good'
                        : r.report.score >= 60
                          ? 'mid'
                          : 'bad'
                    }
                  />
                </div>
                <span className="score-num">{r.report.score}</span>
                <span className="score-issues">
                  {r.report.issues.length
                    ? r.report.issues.map((i) => i.title).join(' · ')
                    : '无问题'}
                </span>
                <Tag tone={STATUS_META[r.status].tone}>
                  {STATUS_META[r.status].label}
                </Tag>
              </div>
            ))}
          </div>
        )}
      </section>

      <section className="card card-pad">
        <div className="card-head">
          <div>
            <h3>导出章节设置</h3>
            <p className="muted small">
              勾选要导出的章节；空章节、未写章节不会导出正文。
            </p>
          </div>
          <div className="row-gap">
            <button
              className="btn btn-quiet btn-sm"
              onClick={() => toggleAllChapters(true)}
            >
              全选
            </button>
            <button
              className="btn btn-quiet btn-sm"
              onClick={() => toggleAllChapters(false)}
            >
              全不选
            </button>
            <span className="muted small">
              已选 {exportSelected.length}/{writableChapters.length} 可导出
              （共 {project.chapters.length} 章）
            </span>
          </div>
        </div>
        <label className="export-source-toggle">
          <input
            type="checkbox"
            checked={includeSource}
            onChange={(e) => setIncludeSource(e.target.checked)}
          />
          <span>
            包含导入/收集的原作章节（{project.sourceChapters.length} 章）
          </span>
        </label>
        {project.chapters.length === 0 ? (
          <p className="muted small">还没有章节。</p>
        ) : (
          <div className="export-chapter-grid">
            {project.chapters.map((c) => {
              const writable =
                c.words > 0 || (c.final || c.draft).trim().length > 0
              return (
                <label
                  key={c.chapter}
                  className={`export-chapter-item ${selectedSet.has(c.chapter) ? 'on' : ''} ${writable ? '' : 'blank'}`}
                  title={writable ? undefined : '这一章还没有正文'}
                >
                  <input
                    type="checkbox"
                    checked={selectedSet.has(c.chapter)}
                    disabled={!writable}
                    onChange={() => toggleChapter(c.chapter)}
                  />
                  <span>第 {c.chapter} 章</span>
                  <small>
                    {writable ? `${c.words.toLocaleString()} 字` : '未写'}
                  </small>
                </label>
              )
            })}
          </div>
        )}
      </section>

      <section className="card card-pad">
        <div className="card-head">
          <h3>定稿导出</h3>
        </div>
        <div className="export-row">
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
          <button className="btn btn-primary" onClick={exportMd}>
            <Icon name="download" size={16} />
            导出 Markdown 全文
          </button>
          <button className="btn btn-outline" onClick={exportJson}>
            <Icon name="download" size={16} />
            导出项目备份
          </button>
          <span className="muted small">
            共 {doneChapters.length} 章 ·{' '}
            {countWords(doneChapters.map((c) => c.final || c.draft).join('')).toLocaleString()}{' '}
            字
          </span>
        </div>
      </section>
    </div>
  )
}

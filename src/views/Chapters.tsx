import { Icon, Progress, Tag } from '../components'
import { countWords, projectStats, STATUS_META } from '../lib'
import type { Project } from '../types'
import { navigate } from '../router'

export default function Chapters({ project }: { project: Project }) {
  const stats = projectStats(project)

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <p className="eyebrow">第三阶段 · 核心阶段</p>
          <h1 className="page-title">逐章生产</h1>
          <p className="page-sub">
            每一章：上下文包 → 初稿 → 一致性检查 → 去 AI 味 → 更新状态。
          </p>
        </div>
        <div className="page-actions">
          <Tag tone="blue">{stats.written}/{stats.total} 章有稿</Tag>
          {stats.nextChapter && (
            <button
              className="btn btn-primary"
              onClick={() => navigate(`/p/${project.id}/chapter/${stats.nextChapter}`)}
            >
              <Icon name="pen" size={16} />
              继续第 {stats.nextChapter} 章
            </button>
          )}
        </div>
      </div>

      <div className="card card-pad">
        <div className="card-head">
          <h3>全部章节</h3>
          <span className="muted small">
            已写 {stats.totalWords.toLocaleString()} 字 · 目标{' '}
            {(stats.total * project.wordsPerChapter).toLocaleString()} 字
          </span>
        </div>
        <Progress value={stats.progress * 100} />
        <div className="chapter-table">
          <div className="chapter-table-head">
            <span>章</span>
            <span>标题 / 核心事件</span>
            <span>状态</span>
            <span>字数</span>
            <span>伏笔</span>
            <span />
          </div>
          {project.chapters.map((c) => {
            const outline = project.outlines.find((o) => o.chapter === c.chapter)
            const meta = STATUS_META[c.status]
            const words = c.words || countWords(c.draft)
            return (
              <button
                key={c.chapter}
                className={`chapter-row status-${c.status}`}
                onClick={() =>
                  navigate(`/p/${project.id}/chapter/${c.chapter}`)
                }
              >
                <span className="chapter-no">
                  {String(c.chapter).padStart(2, '0')}
                </span>
                <span className="chapter-name">
                  <b>{c.title || `第 ${c.chapter} 章`}</b>
                  <small>{outline?.event || '细纲尚未生成'}</small>
                </span>
                <span>
                  <Tag tone={meta.tone}>{meta.label}</Tag>
                </span>
                <span className="chapter-words">
                  {words ? words.toLocaleString() : '—'}
                </span>
                <span className="chapter-fores">
                  {outline?.payoffs.length ? (
                    <Tag tone="gold">收 {outline.payoffs.join('、')}</Tag>
                  ) : (
                    <span className="muted small">—</span>
                  )}
                </span>
                <span className="chapter-go">
                  <Icon name="chevronRight" size={16} />
                </span>
              </button>
            )
          })}
        </div>
      </div>

      <div className="callout card card-pad">
        <Icon name="info" size={16} />
        <span>
          每写完 5 章做一次中程体检：把最近 5 章的状态表与伏笔表交给分析，只看漂移与逾期，不改大纲。
        </span>
        <button
          className="btn btn-outline btn-sm"
          onClick={() => navigate(`/p/${project.id}/compile`)}
        >
          去体检
        </button>
      </div>
    </div>
  )
}

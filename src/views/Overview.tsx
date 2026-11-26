import { Icon, Progress, Ring, Tag } from '../components'
import { cnDate, countWords, nextTask, STATUS_META } from '../lib'
import type { ProjectStats } from '../lib'
import type { Project } from '../types'
import { navigate } from '../router'

export default function Overview({
  project,
  stats,
}: {
  project: Project
  stats: ProjectStats
}) {
  const next = nextTask(project)
  const nextCh = stats.nextChapter
  const upcoming = project.chapters
    .filter((c) => c.chapter >= (nextCh || project.targetChapters))
    .slice(0, 5)

  const stages = [
    {
      n: 1,
      title: '建续写圣经',
      desc: '文风 · 角色 · 设定 · 伏笔 · 方向',
      done: stats.stage1,
      active: !stats.stage1,
      href: 'bible',
      meta: `${stats.bibleDone}/5 份档案`,
    },
    {
      n: 2,
      title: '搭骨架与细纲',
      desc: '幕结构，以及每批五章的冻结细纲',
      done: stats.stage2,
      active: stats.stage1 && !stats.stage2,
      href: 'skeleton',
      meta: `${stats.approved}/${stats.total} 章已冻结`,
    },
    {
      n: 3,
      title: '逐章生产',
      desc: '上下文包 → 初稿 → 检查 → 去 AI 味',
      done: stats.stage3,
      active: stats.stage2 && !stats.stage3,
      href: 'chapters',
      meta: `${stats.written}/${stats.total} 章有稿`,
    },
    {
      n: 4,
      title: '统稿',
      desc: '节奏、角色弧线、文风三遍通读',
      done: false,
      active: stats.stage3,
      href: 'compile',
      meta: stats.stage3 ? '可以开始' : '待全部完成',
    },
  ]

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <p className="eyebrow">
            第 {project.existingCount} 章之后 · 目标 {project.targetChapters} 章
          </p>
          <h1 className="page-title">{project.title}</h1>
          <p className="page-sub">
            {project.premise || '还没有写一句话前提'}
          </p>
        </div>
        <div className="page-actions">
          {project.preset === 'real' && (
            <Tag tone="blue">真实稿 · {project.existingCount} 章原文</Tag>
          )}
          {project.demo && <Tag tone="sakura">示例项目</Tag>}
          <button
            className="btn btn-primary"
            onClick={() =>
              navigate(
                nextCh
                  ? `/p/${project.id}/chapter/${nextCh}`
                  : `/p/${project.id}/chapters`,
              )
            }
          >
            <Icon name="pen" size={16} />
            {nextCh ? `写第 ${nextCh} 章` : '查看章节'}
          </button>
        </div>
      </div>

      <section className="card overview-hero">
        <div className="hero-main">
          <p className="eyebrow">
            {next
              ? `今天 · ${cnDate(next.date)}`
              : '已排到最后一批计划'}
          </p>
          <h2>
            {nextCh ? `第 ${nextCh} 章` : '全书章节已完成'}
            <span className="hero-dot">·</span>
            <span className="hero-soft">
              {nextCh ? '只推进这一章' : '去做三遍通读'}
            </span>
          </h2>
          <p className="hero-desc">
            {nextCh
              ? '准备好上下文包，再让 AI 写。细纲冻结之后，不自由发挥。'
              : '节奏、角色弧线、文风一致性，各读一遍，再集中修。'}
          </p>
          <div className="hero-actions">
            {nextCh && (
              <button
                className="btn btn-primary"
                onClick={() => navigate(`/p/${project.id}/chapter/${nextCh}`)}
              >
                进入写作台
                <Icon name="arrowRight" size={16} />
              </button>
            )}
            <button
              className="btn btn-outline"
              onClick={() => navigate(`/p/${project.id}/schedule`)}
            >
              <Icon name="calendar" size={16} />
              查看更新计划
            </button>
          </div>
        </div>
        <div className="hero-side">
          <Ring
            value={
              stats.total ? (stats.written / stats.total) * 100 : 0
            }
            size={116}
            stroke={8}
            label={`${Math.round(
              stats.total ? (stats.written / stats.total) * 100 : 0,
            )}%`}
            sub={`${stats.written}/${stats.total} 章有稿`}
          />
          <div className="hero-facts">
            <div>
              <b>{stats.totalWords.toLocaleString()}</b>
              <span>续写字数</span>
            </div>
            <div>
              <b>{stats.openFores}</b>
              <span>未收伏笔</span>
            </div>
          </div>
        </div>
      </section>

      <h3 className="section-title">四阶段工作流</h3>
      <div className="stage-grid">
        {stages.map((s) => (
          <button
            key={s.n}
            className={`stage-card ${s.done ? 'done' : ''}`}
            onClick={() => navigate(`/p/${project.id}/${s.href}`)}
          >
            <div className="stage-card-top">
              <span className="stage-num">
                {s.done ? <Icon name="check" size={15} /> : s.n}
              </span>
              <span className={`stage-state ${s.done ? 'done' : ''}`}>
                {s.done ? '已完成' : s.active ? '进行中' : '待开始'}
              </span>
            </div>
            <h4>{s.title}</h4>
            <p>{s.desc}</p>
            <span className="stage-meta">{s.meta}</span>
          </button>
        ))}
      </div>

      <div className="overview-cols">
        <section className="card">
          <div className="card-head">
            <h3>接下来的章节</h3>
            <button
              className="link-btn"
              onClick={() => navigate(`/p/${project.id}/chapters`)}
            >
              全部章节
              <Icon name="chevronRight" size={14} />
            </button>
          </div>
          <div className="chapter-mini-list">
            {upcoming.map((c) => {
              const outline = project.outlines.find(
                (o) => o.chapter === c.chapter,
              )
              const meta = STATUS_META[c.status]
              return (
                <button
                  key={c.chapter}
                  className="chapter-mini"
                  onClick={() =>
                    navigate(`/p/${project.id}/chapter/${c.chapter}`)
                  }
                >
                  <span className="chapter-mini-no">
                    {String(c.chapter).padStart(2, '0')}
                  </span>
                  <span className="chapter-mini-main">
                    <b>{c.title || `第 ${c.chapter} 章`}</b>
                    <small>
                      {c.words
                        ? `${c.words} 字`
                        : outline?.event || '待生成细纲'}
                    </small>
                  </span>
                  <Tag tone={meta.tone}>{meta.label}</Tag>
                </button>
              )
            })}
          </div>
        </section>

        <section className="card card-pad">
          <h3 className="card-title">一条底线</h3>
          <blockquote className="quote">
            细纲冻结之后，不要让 AI 在写正文时「自由发挥」。
            <br />
            长篇的体量下，每一次「让它自己看着办」，都会在五章之后变成要回头修的债。
          </blockquote>
          <div className="divider" />
          <div className="mini-stats">
            <div>
              <span>已有章节</span>
              <b>{project.existingCount} 章</b>
            </div>
            <div>
              <span>单章目标</span>
              <b>{project.wordsPerChapter} 字</b>
            </div>
            <div>
              <span>计划节奏</span>
              <b>
                每周 {project.plan.weekdays.length} 天 · 每天{' '}
                {project.plan.perSession} 章
              </b>
            </div>
          </div>
          <div className="divider" />
          <div className="next-plan">
            <Icon name="calendar" size={16} />
            {next ? (
              <span>
                下一次写作：<b>{cnDate(next.date)}</b>
              </span>
            ) : (
              <span>更新计划还没排</span>
            )}
          </div>
          {project.plan.note && (
            <p className="plan-note">
              <Icon name="info" size={14} />
              {project.plan.note}
            </p>
          )}
          <div className="overview-actions">
            <button
              className="btn btn-quiet btn-sm"
              onClick={() => navigate(`/p/${project.id}/schedule`)}
            >
              调整节奏
            </button>
            <button
              className="btn btn-quiet btn-sm"
              onClick={() => navigate(`/p/${project.id}/compile`)}
            >
              统稿检查
            </button>
          </div>
        </section>
      </div>

      <section className="card card-pad">
        <div className="card-head">
          <h3>章节总览</h3>
          <span className="muted small">
            当前 {countWords(project.chapters.map((c) => c.draft).join(''))} 字
          </span>
        </div>
        <Progress value={stats.progress * 100} />
        <div className="chapter-dots">
          {project.chapters.map((c) => {
            const meta = STATUS_META[c.status]
            return (
              <button
                key={c.chapter}
                className={`chapter-dot ${meta.tone}`}
                title={`第 ${c.chapter} 章 · ${meta.label}`}
                onClick={() =>
                  navigate(`/p/${project.id}/chapter/${c.chapter}`)
                }
              >
                {c.chapter}
              </button>
            )
          })}
        </div>
      </section>
    </div>
  )
}

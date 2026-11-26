import { Empty, Icon, Progress, Tag } from '../components'
import { navigate } from '../router'
import { useStore } from '../store'
import { relativeTime } from '../lib'
import Shell from './Shell'

const STAGE_NAME: Record<number, string> = {
  1: '建续写圣经',
  2: '搭骨架与细纲',
  3: '逐章生产',
  4: '统稿',
}

export default function Projects() {
  const { user, projects, updateProject } = useStore()
  const totalWords = projects.reduce(
    (a, p) => a + p.chapters.reduce((x, c) => x + c.words, 0),
    0,
  )
  const totalWritten = projects.reduce(
    (a, p) => a + p.chapters.filter((c) => c.words > 0).length,
    0,
  )

  const hour = new Date().getHours()
  const hello = hour < 6 ? '夜深了' : hour < 12 ? '早上好' : hour < 18 ? '下午好' : '晚上好'

  return (
    <Shell active="projects">
      <main className="page page-wide">
        <div className="home-head">
          <div>
            <p className="eyebrow">我的书房</p>
            <h1 className="home-title">
              {hello}，{user?.name}
            </h1>
            <p className="home-sub">
              先搭骨架，再填肉，最后统一修皮。今天也只推进一章。
            </p>
          </div>
          <button className="btn btn-primary" onClick={() => navigate('/new')}>
            <Icon name="plus" size={17} />
            新建作品
          </button>
        </div>

        <div className="stats-row">
          <div className="stat">
            <span className="stat-num">{projects.length}</span>
            <span className="stat-label">进行中的作品</span>
          </div>
          <div className="stat">
            <span className="stat-num">{totalWritten}</span>
            <span className="stat-label">有稿章节</span>
          </div>
          <div className="stat">
            <span className="stat-num">{totalWords.toLocaleString()}</span>
            <span className="stat-label">累计字数</span>
          </div>
          <div className="stat">
            <span className="stat-num">4</span>
            <span className="stat-label">阶段工作流</span>
          </div>
        </div>

        {projects.length === 0 ? (
          <div className="card card-pad">
            <div className="onboard">
              <div className="onboard-head">
                <div>
                  <h3>第一次使用？三步开始</h3>
                  <p className="muted small">
                    都是作家把长篇拆成四个阶段，不需要一次想清楚全部，先建作品再慢慢补。
                  </p>
                </div>
                <button className="btn btn-quiet btn-sm" onClick={() => navigate('/guide')}>
                  看新手指南
                  <Icon name="arrowRight" size={14} />
                </button>
              </div>
              <div className="onboard-steps">
                <div>
                  <b>1</b>
                  <span>新建作品</span>
                  <small>原创 / 同人 / 粉丝续写</small>
                </div>
                <div>
                  <b>2</b>
                  <span>填自己的 AI Key</span>
                  <small>设置 → AI 生成（可选）</small>
                </div>
                <div>
                  <b>3</b>
                  <span>按四阶段写</span>
                  <small>续写圣经 → 细纲 → 逐章 → 统稿</small>
                </div>
              </div>
              <div className="onboard-actions">
                <button className="btn btn-primary" onClick={() => navigate('/new')}>
                  <Icon name="plus" size={16} />
                  新建第一部作品
                </button>
                <button className="btn btn-outline" onClick={() => navigate('/guide')}>
                  先看怎么用
                </button>
              </div>
            </div>
          </div>
        ) : (
          <div className="proj-grid">
            {projects.map((p, i) => {
              const written = p.chapters.filter((c) => c.words > 0).length
              const total = p.targetChapters - p.existingCount
              const pct = total ? (written / total) * 100 : 0
              return (
                <div
                  key={p.id}
                  className="proj-card"
                  role="button"
                  tabIndex={0}
                  onClick={() => navigate(`/p/${p.id}/overview`)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault()
                      navigate(`/p/${p.id}/overview`)
                    }
                  }}
                >
                  <div className={`proj-cover tone-${i % 4}`}>
                    <span className="proj-genre">{p.genre}</span>
                    <h3>{p.title}</h3>
                    <span className="proj-author">{p.author}</span>
                    <span className="proj-no">
                      {String(p.existingCount + written + 1).padStart(2, '0')}
                    </span>
                  </div>
                  <div className="proj-body">
                    <div className="proj-meta">
                      <button
                        className={`fav-toggle ${p.favorite ? 'on' : ''}`}
                        title={p.favorite ? '从我的收藏移除' : '收录到我的收藏'}
                        onClick={(e) => {
                          e.stopPropagation()
                          updateProject(p.id, (x) => ({
                            ...x,
                            favorite: !x.favorite,
                          }))
                        }}
                      >
                        <Icon name="star" size={13} />
                        收录收藏
                      </button>
                      <Tag
                        tone={
                          p.preset === 'real'
                            ? 'blue'
                            : p.demo
                              ? 'sakura'
                              : 'blue'
                        }
                      >
                        {p.preset === 'real'
                          ? '真实稿'
                          : p.demo
                            ? '示例项目'
                            : STAGE_NAME[p.stage]}
                      </Tag>
                      <span className="muted small">
                        {p.chapters.filter((c) => c.published).length} 章已发布 ·{' '}
                        {written} / {total} 章
                      </span>
                    </div>
                    <Progress value={pct} />
                    <div className="proj-foot">
                      <span className="small">
                        已有 {p.existingCount} 章 · 目标 {p.targetChapters} 章
                      </span>
                      <span className="muted small">
                        {relativeTime(p.updatedAt)}
                      </span>
                    </div>
                  </div>
                </div>
              )
            })}
            <button className="proj-card proj-new" onClick={() => navigate('/new')}>
              <span className="proj-new-icon">
                <Icon name="plus" size={26} />
              </span>
              <span>开始一部新作品</span>
              <span className="muted small">四阶段引导 · 从第一章骨架开始</span>
            </button>
          </div>
        )}
      </main>
    </Shell>
  )
}

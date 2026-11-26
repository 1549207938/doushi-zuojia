import { Icon } from '../components'
import { navigate } from '../router'
import Shell from './Shell'

const STEPS = [
  {
    n: '01',
    title: '新建作品',
    desc: '原创、同人或粉丝续写。填作品名和作者，有旧稿就上传，没有就从第 1 章开始。',
    action: '去新建作品',
    href: '/new',
  },
  {
    n: '02',
    title: '续写圣经',
    desc: '把文风、角色、世界书、摘要伏笔和总体方向定下来。可 AI 生成，也可以手动写。',
    action: '回我的作品',
    href: '/projects',
  },
  {
    n: '03',
    title: '幕与细纲',
    desc: '把目标章数拆成 4 幕，每批 5 章出细纲。冻结一批就能先写，不用等全部冻结。',
    action: '回我的作品',
    href: '/projects',
  },
  {
    n: '04',
    title: '逐章生产',
    desc: '按上下文包生成或手写每一章；满意后点「确认发布」定稿锁文。',
    action: '回我的作品',
    href: '/projects',
  },
  {
    n: '05',
    title: '统稿与导出',
    desc: '检查节奏和去 AI 味，勾选要导出的章节，导出 Markdown / TXT / HTML。',
    action: '回我的作品',
    href: '/projects',
  },
]

export default function Guide() {
  return (
    <Shell active="guide">
      <main className="page page-mid">
        <div className="page-head">
          <div>
            <p className="eyebrow">第一次使用</p>
            <h1 className="page-title">从这里开始</h1>
            <p className="page-sub">
              都是作家不是一个「一键成书」按钮，而是一条把长篇写完的路线。按顺序走，随时可以回首页换作品。
            </p>
          </div>
          <div className="page-actions">
            <button className="btn btn-primary" onClick={() => navigate('/projects')}>
              <Icon name="arrowLeft" size={16} />
              返回首页
            </button>
          </div>
        </div>

        <section className="card card-pad guide-card">
          <h3>四阶段工作流</h3>
          <div className="guide-stages">
            {['续写圣经', '幕与细纲', '逐章生产', '统稿'].map((s, i) => (
              <div className="guide-stage" key={s}>
                <b>{i + 1}</b>
                <span>{s}</span>
              </div>
            ))}
          </div>
          <p className="muted small">
            先搭骨架，再填肉，最后统一修皮。设定越清楚，AI 越不容易写偏。
          </p>
        </section>

        <div className="guide-list">
          {STEPS.map((s) => (
            <section className="card card-pad guide-step" key={s.n}>
              <span className="guide-no">{s.n}</span>
              <div>
                <h4>{s.title}</h4>
                <p className="muted small">{s.desc}</p>
              </div>
              <button className="btn btn-quiet btn-sm" onClick={() => navigate(s.href)}>
                {s.action}
                <Icon name="arrowRight" size={14} />
              </button>
            </section>
          ))}
        </div>

        <section className="card card-pad">
          <h3>几个常用位置</h3>
          <ul className="guide-tips">
            <li>
              <b>点左上角「都是作家」或「我的作品」</b>：随时回首页。
            </li>
            <li>
              <b>作品左侧「当前作品」下拉</b>：不离开当前页就能切换其它作品。
            </li>
            <li>
              <b>点右上角头像</b>：进入账号设置，改笔名、密码。
            </li>
            <li>
              <b>设置 → 导出设置</b>：选默认导出格式和文件夹；每次导出仍会弹出保存位置确认。
            </li>
            <li>
              <b>我的收藏</b>：上传电子书、按名称/网址收录，或把首页作品「收录收藏」后在这里读已发布章节。
            </li>
          </ul>
        </section>
      </main>
    </Shell>
  )
}

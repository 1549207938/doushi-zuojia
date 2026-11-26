import { useMemo } from 'react'
import { EditableText, Field, Icon, Tag } from '../components'
import { buildSchedule, cnDate, todayISO, WEEK_CN } from '../lib'
import type { Project } from '../types'
import { useStore } from '../store'
import { navigate } from '../router'

export default function Schedule({ project }: { project: Project }) {
  const { updateProject } = useStore()
  const plan = project.plan

  const patchPlan = (patch: Partial<typeof plan>) =>
    updateProject(project.id, (p) => ({ ...p, plan: { ...p.plan, ...patch } }))

  const schedule = useMemo(
    () =>
      buildSchedule(
        plan,
        project.existingCount + 1,
        project.targetChapters,
      ),
    [plan, project.existingCount, project.targetChapters],
  )

  const today = todayISO()
  const doneSet = new Set(
    project.chapters.filter((c) => c.status === 'done').map((c) => c.chapter),
  )
  const finish = schedule[schedule.length - 1]?.date
  const todayItems = schedule.filter((s) => s.date === today)

  const groups = useMemo(() => {
    const map: Record<number, typeof schedule> = {}
    for (const s of schedule) {
      const diff = Math.floor(
        (new Date(s.date).getTime() - new Date(plan.startDate).getTime()) /
          86400000,
      )
      const week = Math.max(1, Math.floor(diff / 7) + 1)
      map[week] = map[week] || []
      map[week].push(s)
    }
    return Object.entries(map)
      .map(([w, items]) => ({ week: Number(w), items }))
      .sort((a, b) => a.week - b.week)
  }, [schedule, plan.startDate])

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <p className="eyebrow">节奏</p>
          <h1 className="page-title">更新计划</h1>
          <p className="page-sub">
            把目标章数排进日历。每天只推进当天的量，剩下的交给明天。
          </p>
        </div>
        <div className="page-actions">
          <Tag tone="blue">
            {schedule.filter((s) => doneSet.has(s.chapter)).length}/
            {schedule.length} 章完成
          </Tag>
        </div>
      </div>

      <div className="overview-cols">
        <section className="card card-pad">
          <div className="card-head">
            <h3>计划设置</h3>
          </div>
          <div className="form-grid">
            <div className="grid-3">
              <Field label="开始日期">
                <input
                  className="input"
                  type="date"
                  value={plan.startDate}
                  onChange={(e) => patchPlan({ startDate: e.target.value })}
                />
              </Field>
              <Field label="每次写几章">
                <input
                  className="input"
                  type="number"
                  min={1}
                  max={5}
                  value={plan.perSession}
                  onChange={(e) =>
                    patchPlan({ perSession: Number(e.target.value) || 1 })
                  }
                />
              </Field>
              <Field label="预计完成">
                <div className="input readonly">
                  {finish ? cnDate(finish) : '未排期'}
                </div>
              </Field>
            </div>
            <Field label="每周写作日">
              <div className="weekday-row">
                {[1, 2, 3, 4, 5, 6, 0].map((d) => (
                  <button
                    key={d}
                    type="button"
                    className={`weekday ${plan.weekdays.includes(d) ? 'on' : ''}`}
                    onClick={() =>
                      patchPlan({
                        weekdays: plan.weekdays.includes(d)
                          ? plan.weekdays.filter((x) => x !== d)
                          : [...plan.weekdays, d],
                      })
                    }
                  >
                    {WEEK_CN[d]}
                  </button>
                ))}
              </div>
            </Field>
            <Field label="给自己的备注">
              <EditableText
                value={plan.note}
                rows={2}
                placeholder="例如：周末留给统稿与改稿"
                onChange={(v) => patchPlan({ note: v })}
              />
            </Field>
          </div>
        </section>

        <section className="card card-pad">
          <div className="card-head">
            <h3>今天</h3>
            <span className="muted small">{cnDate(today)}</span>
          </div>
          {todayItems.length === 0 ? (
            <div className="today-empty">
              <Icon name="leaf" size={22} />
              <p>今天没有排写作任务。</p>
              <span className="muted small">
                可以是休息日，也可以提前写下一章。
              </span>
            </div>
          ) : (
            <div className="today-list">
              {todayItems.map((s) => {
                const ch = project.chapters.find((c) => c.chapter === s.chapter)
                const outline = project.outlines.find(
                  (o) => o.chapter === s.chapter,
                )
                return (
                  <button
                    key={s.chapter}
                    className="today-item"
                    onClick={() =>
                      navigate(`/p/${project.id}/chapter/${s.chapter}`)
                    }
                  >
                    <span className="today-no">第 {s.chapter} 章</span>
                    <span className="today-title">
                      {ch?.title || outline?.event || '待写'}
                    </span>
                    <Icon name="arrowRight" size={16} />
                  </button>
                )
              })}
            </div>
          )}
          <div className="divider" />
          <div className="mini-stats">
            <div>
              <span>总章数</span>
              <b>{schedule.length}</b>
            </div>
            <div>
              <span>每周</span>
              <b>
                {plan.weekdays.length} 天 × {plan.perSession} 章
              </b>
            </div>
            <div>
              <span>预计周数</span>
              <b>{groups.length} 周</b>
            </div>
          </div>
        </section>
      </div>

      <section className="card card-pad">
        <div className="card-head">
          <h3>排期</h3>
          <span className="muted small">点击任意一章进入写作台</span>
        </div>
        {schedule.length === 0 ? (
          <p className="muted small">先选择每周写作日，排期会自动生成。</p>
        ) : (
          <div className="schedule-groups">
            {groups.map((g) => (
              <div key={g.week} className="schedule-group">
                <div className="schedule-week">第 {g.week} 周</div>
                <div className="schedule-items">
                  {g.items.map((s) => {
                    const ch = project.chapters.find(
                      (c) => c.chapter === s.chapter,
                    )
                    const outline = project.outlines.find(
                      (o) => o.chapter === s.chapter,
                    )
                    const done = doneSet.has(s.chapter)
                    return (
                      <button
                        key={s.chapter}
                        className={`schedule-item ${done ? 'done' : ''} ${
                          s.date === today ? 'today' : ''
                        }`}
                        onClick={() =>
                          navigate(`/p/${project.id}/chapter/${s.chapter}`)
                        }
                      >
                        <span className="sched-date">{cnDate(s.date)}</span>
                        <span className="sched-ch">第 {s.chapter} 章</span>
                        <span className="sched-title">
                          {ch?.title || outline?.event || '未命名'}
                        </span>
                        {done ? (
                          <Tag tone="green">已完成</Tag>
                        ) : s.date === today ? (
                          <Tag tone="sakura">今天</Tag>
                        ) : (
                          <Tag tone="gray">待写</Tag>
                        )}
                      </button>
                    )
                  })}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  )
}

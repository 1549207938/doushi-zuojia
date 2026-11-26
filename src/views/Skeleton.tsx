import { useState } from 'react'
import {
  AiButton,
  AiRatioControl,
  EditableText,
  Empty,
  Icon,
  Progress,
  Tag,
  useToast,
} from '../components'
import { aiGenerate, aiPolish, buildProjectBrief } from '../ai-assist'
import { runWithAiRatio, useButtonRatio } from '../ai-ratio'
import type { Act, Outline, Project } from '../types'
import {
  canGenerate as canGenerateWithAi,
  chatCompletion,
  demoActs,
  demoOutlines,
  sleep,
  uid,
  buildSchedule,
} from '../lib'
import { useStore } from '../store'
import { navigate } from '../router'

function extractJson(raw: string): unknown {
  const start = raw.indexOf('[')
  const end = raw.lastIndexOf(']')
  if (start === -1 || end === -1) throw new Error('模型没有返回 JSON 数组')
  return JSON.parse(raw.slice(start, end + 1))
}

export default function Skeleton({ project }: { project: Project }) {
  const { user, updateProject } = useStore()
  const { notify } = useToast()
  const [busy, setBusy] = useState<string | null>(null)
  const [actsRatio, setActsRatio] = useButtonRatio('skeleton:acts')
  const [outlinesRatio, setOutlinesRatio] = useButtonRatio('skeleton:outlines')
  const settings = user!.settings
  const aiReady = canGenerateWithAi(settings)

  const total = project.targetChapters - project.existingCount
  const approved = project.outlines.filter((o) => o.status === 'approved').length

  const actApproved = project.acts.filter((a) => a.status === 'approved').length

  const patchAct = (id: string, fn: (a: Act) => Act) =>
    patchProject((p) => ({
      ...p,
      acts: p.acts.map((a) => (a.id === id ? fn(a) : a)),
    }))

  const addAct = () => {
    const last = project.acts[project.acts.length - 1]
    const start = last
      ? Math.max(last.endCh + 1, project.existingCount + 1)
      : project.existingCount + 1
    const end = Math.min(start + 4, project.targetChapters)
    patchProject((p) => ({
      ...p,
      acts: [
        ...p.acts,
        {
          id: uid(),
          name: `第 ${p.acts.length + 1} 幕 · 未命名`,
          theme: '',
          startCh: start,
          endCh: end,
          conflict: '',
          climaxCh: start,
          closeCh: end,
          changes: [],
          status: 'draft',
        },
      ],
    }))
  }

  const freezeAct = (id: string) => {
    const a = project.acts.find((x) => x.id === id)
    if (!a) return
    if (!a.name.trim() || !a.theme.trim() || !a.conflict.trim()) {
      notify('先补全幕名、主题与核心冲突，再冻结', 'warn')
      return
    }
    if (
      !Number.isFinite(a.startCh) ||
      !Number.isFinite(a.endCh) ||
      a.startCh > a.endCh
    ) {
      notify('这一幕的起止章不成立（起始章不能大于结束章）', 'warn')
      return
    }
    if (
      a.climaxCh < a.startCh ||
      a.climaxCh > a.endCh ||
      a.closeCh < a.startCh ||
      a.closeCh > a.endCh
    ) {
      notify('高潮章 / 收束章必须落在这一幕的起止章范围内', 'warn')
      return
    }
    const overlap = project.acts.find(
      (o) =>
        o.id !== a.id &&
        o.status === 'approved' &&
        Math.max(o.startCh, a.startCh) <= Math.min(o.endCh, a.endCh),
    )
    if (overlap) {
      notify(`与已冻结的「${overlap.name}」章节范围重叠，先调整再冻结`, 'warn')
      return
    }
    patchAct(id, (x) => ({ ...x, status: 'approved' }))
    notify('这一幕已冻结，后续细纲按它生成')
  }

  const unfreezeAct = (id: string) => {
    const a = project.acts.find((x) => x.id === id)
    if (!a) return
    const affected = project.outlines.filter(
      (o) =>
        o.status === 'approved' &&
        o.chapter >= a.startCh &&
        o.chapter <= a.endCh,
    ).length
    if (
      !window.confirm(
        affected
          ? `这一幕下已有 ${affected} 章细纲冻结。解冻后幕结构可改，但这些细纲需要重新核对；继续？`
          : '解冻后这一幕可以重新修改。继续？',
      )
    )
      return
    patchAct(id, (x) => ({ ...x, status: 'draft' }))
    notify('已解冻，可继续修改')
  }

  const patchProject = (fn: (p: Project) => Project) =>
    updateProject(project.id, fn)

  const genActs = async () => {
    if (
      project.acts.length &&
      !window.confirm(
        project.acts.some((a) => a.status === 'approved')
          ? '已有冻结的幕，重新生成会覆盖并解除冻结。继续？'
          : '已有幕结构，重新生成会覆盖现有内容。继续？',
      )
    )
      return
    setBusy('acts')
    try {
      let acts: Act[]
      if (settings.provider === 'demo') {
        await sleep(900)
        acts = demoActs(project)
      } else {
        const raw = await runWithAiRatio(actsRatio, () =>
          chatCompletion(settings, [
            {
              role: 'system',
              content: '你是长篇小说的结构编辑。只输出合法的 JSON 数组，不要解释。',
            },
            {
              role: 'user',
              content: `## 已有资料\n${buildProjectBrief(project)}\n\n## 任务\n为《${project.title}》设计 ${project.targetChapters} 章中的第 ${project.existingCount + 1}—${project.targetChapters} 章的四幕结构。每幕一个对象：{"name":"第一幕 · 标题","theme":"主题","startCh":7,"endCh":12,"conflict":"核心冲突","climaxCh":10,"closeCh":12,"changes":[{"character":"人物","from":"幕初","to":"幕末"}]}。共 4 幕，覆盖全部章节。总体方向：${project.bible.direction.ending}；核心问题：${project.bible.direction.core}；不要：${project.bible.direction.avoid}。人物必须来自已有资料，不要引入新的人物或作品。`,
            },
          ]),
        )
        const data = extractJson(raw) as Act[]
        acts = data.map((a) => ({ ...a, id: uid(), status: 'draft' as const }))
      }
      patchProject((p) => ({ ...p, acts }))
      notify('幕结构已生成，请逐幕确认')
    } catch (e) {
      notify(`生成失败：${(e as Error).message}`, 'error')
    } finally {
      setBusy(null)
    }
  }

  const genBatch = async (from: number, to: number) => {
    setBusy(`outline-${from}`)
    try {
      let outlines: Outline[]
      if (settings.provider === 'demo') {
        await sleep(900)
        outlines = demoOutlines(project, from, to - from + 1)
      } else {
        const raw = await runWithAiRatio(outlinesRatio, () =>
          chatCompletion(settings, [
            {
              role: 'system',
              content: '你是长篇小说的细纲编辑。只输出合法的 JSON 数组，不要解释。',
            },
            {
              role: 'user',
              content: `## 已有资料\n${buildProjectBrief(project)}\n\n## 任务\n为《${project.title}》写第 ${from}—${to} 章的细纲，每章一个对象：{"chapter":7,"event":"核心事件一句话","characters":["人物"],"emotionFrom":"情绪起点","emotionTo":"情绪终点","payoffs":["伏笔id"],"setups":["伏笔id"],"hook":"结尾钩子"}。可用角色：${project.bible.characters.map((c) => c.name).join('、')}。伏笔清单：${project.bible.foreshadows.map((f) => `${f.id}：${f.content}（计划第${f.plannedCh}章回收）`).join('；')}。幕结构：${project.acts.map((a) => `${a.name}（${a.startCh}-${a.endCh}）：${a.conflict}`).join('；')}。只使用已有资料中出现的人物与设定，不要引入新作品。`,
            },
          ]),
        )
        const data = extractJson(raw) as Outline[]
        outlines = data.map((o) => ({ ...o, status: 'draft' as const }))
      }
      patchProject((p) => ({
        ...p,
        outlines: [
          ...p.outlines.filter((o) => o.chapter < from || o.chapter > to),
          ...outlines,
        ].sort((a, b) => a.chapter - b.chapter),
      }))
      notify(`第 ${from}—${to} 章细纲已生成，逐章确认后冻结`)
    } catch (e) {
      notify(`生成失败：${(e as Error).message}`, 'error')
    } finally {
      setBusy(null)
    }
  }

  const unfreeze = (chapter: number) => {
    const written = project.chapters.find(
      (c) => c.chapter === chapter && (c.final || c.draft || '').trim(),
    )
    const msg = written
      ? `第 ${chapter} 章已有正文。解冻细纲后，正文生成会以新版本为准，但已经写好的正文不会自动改；需要你回头核对或重写。继续？`
      : '解冻后该章细纲可以重新修改，正文生成会以新版本为准。继续？'
    if (!window.confirm(msg)) return
    patchProject((p) => ({
      ...p,
      outlines: p.outlines.map((o) =>
        o.chapter === chapter ? { ...o, status: 'draft' as const } : o,
      ),
    }))
    notify('已解冻，修改后记得重新冻结')
  }

  const approve = (chapter: number) => {
    const o = project.outlines.find((x) => x.chapter === chapter)
    if (!o) return
    const missing = [
      !o.event.trim() ? '核心事件' : '',
      !o.hook.trim() ? '结尾钩子' : '',
      !o.characters.length ? '涉及角色' : '',
      !o.emotionFrom.trim() ? '情绪起点' : '',
      !o.emotionTo.trim() ? '情绪终点' : '',
    ].filter(Boolean)
    if (missing.length) {
      notify(`第 ${chapter} 章细纲还缺：${missing.join('、')}；补全后再冻结`, 'warn')
      return
    }
    const act = project.acts.find(
      (a) =>
        a.status === 'approved' &&
        chapter >= a.startCh &&
        chapter <= a.endCh,
    )
    if (!act) {
      notify(
        `第 ${chapter} 章不在任何已冻结幕的范围内；先去幕结构确认它属于哪一幕`,
        'warn',
      )
      return
    }
    const known = new Set(project.bible.characters.map((c) => c.name))
    const unknown = o.characters.filter((n) => n && !known.has(n))
    if (unknown.length) {
      notify(
        `提醒：${unknown.join('、')} 还没有角色卡。建议先补卡，避免生成时人物走样`,
        'warn',
      )
    }
    patchProject((p) => ({
      ...p,
      outlines: p.outlines.map((o) =>
        o.chapter === chapter ? { ...o, status: 'approved' as const } : o,
      ),
    }))
    notify(`第 ${chapter} 章细纲已冻结；正文生成会严格按它来`)
  }

  const startWriting = () => {
    // 不要求一次性冻结全部细纲：已经冻结的章节可以先写，后面的边写边确认。
    if (!project.outlines.length) {
      notify('至少先生成一批细纲，或手动添加一章细纲', 'warn')
      return
    }
    patchProject((p) => ({ ...p, stage: Math.max(p.stage, 3) as Project['stage'] }))
    navigate(`/p/${project.id}/chapters`)
  }

  const batches: { from: number; to: number }[] = []
  for (let s = project.existingCount + 1; s <= project.targetChapters; s += 5) {
    batches.push({
      from: s,
      to: Math.min(s + 4, project.targetChapters),
    })
  }

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <p className="eyebrow">第二阶段 · 预计 3—5 天</p>
          <h1 className="page-title">幕与细纲</h1>
          <p className="page-sub">
            不要直接让 AI 写正文。先把目标章数拆成幕，再每批五章出细纲，确认后冻结。
          </p>
        </div>
        <div className="page-actions">
          <Tag tone={approved === total ? 'green' : 'gold'}>
            {approved}/{total} 章已冻结
          </Tag>
          <button
            className={`btn ${approved === total ? 'btn-primary' : 'btn-outline'}`}
            onClick={startWriting}
          >
            <Icon name="pen" size={16} />
            进入逐章生产
          </button>
        </div>
      </div>

      {/* 幕结构 */}
      <section className="card card-pad">
        <div className="card-head">
          <div>
            <h3>幕结构</h3>
            <p className="muted small">
              3—5 幕，每幕有自己的小高潮和收束。
            </p>
          </div>
          <div className="row-gap">
            {project.acts.length > 0 && (
              <span className="muted small">
                {actApproved}/{project.acts.length} 已冻结
              </span>
            )}
            <button className="btn btn-outline btn-sm" onClick={addAct}>
              <Icon name="plus" size={15} />
              手动添加一幕
            </button>
            <button
              className="btn btn-outline btn-sm"
              onClick={genActs}
              disabled={busy === 'acts' || !aiReady}
              title={!aiReady ? '请先在「设置」填写并保存 API Key' : undefined}
            >
              <Icon name={project.acts.length ? 'refresh' : 'sparkles'} size={15} />
              {busy === 'acts' ? '生成中…' : project.acts.length ? '重新生成' : '生成幕结构'}
            </button>
            <div className="ai-action-ratio">
              <span>幕比例</span>
              <AiRatioControl compact value={actsRatio} onChange={setActsRatio} />
            </div>
          </div>
        </div>

        {project.acts.length === 0 ? (
          <Empty
            icon="layers"
            title="还没有幕结构"
            desc="把续写圣经交给它，先出 4 幕骨架，你确认后再出逐章细纲。"
            action={
              <div className="row-gap">
                <button className="btn btn-outline" onClick={addAct}>
                  <Icon name="plus" size={16} />
                  手动添加一幕
                </button>
                <button
                  className="btn btn-primary"
                  onClick={genActs}
                  disabled={busy === 'acts' || !aiReady}
                  title={!aiReady ? '请先在「设置」填写并保存 API Key' : undefined}
                >
                  <Icon name="sparkles" size={16} />
                  生成幕结构
                </button>
              </div>
            }
          />
        ) : (
          <div className="act-grid">
            {project.acts.map((a, i) => {
              const frozen = a.status === 'approved'
              return (
                <div key={a.id} className={`act-card ${frozen ? 'frozen' : ''}`}>
                  <div className="act-top">
                    <span className="act-no">ACT {i + 1}</span>
                    <span className="act-range">
                      第 {a.startCh}—{a.endCh} 章
                    </span>
                    <Tag tone={frozen ? 'green' : 'gold'}>
                      {frozen ? '已冻结' : '草稿'}
                    </Tag>
                  </div>
                  <fieldset className="act-fieldset" disabled={frozen}>
                    <input
                      className="input act-name-input"
                      value={a.name}
                      placeholder="幕名，如 第一幕 · 旧音与新弦"
                      onChange={(e) =>
                        patchAct(a.id, (x) => ({ ...x, name: e.target.value }))
                      }
                    />
                    <textarea
                      className="input textarea"
                      rows={2}
                      value={a.theme}
                      placeholder="这一幕的主题"
                      onChange={(e) =>
                        patchAct(a.id, (x) => ({ ...x, theme: e.target.value }))
                      }
                    />
                    <textarea
                      className="input textarea"
                      rows={2}
                      value={a.conflict}
                      placeholder="核心冲突"
                      onChange={(e) =>
                        patchAct(a.id, (x) => ({ ...x, conflict: e.target.value }))
                      }
                    />
                    <div className="act-edit-grid">
                      <label>
                        起始章
                        <input
                          className="input input-sm"
                          type="number"
                          value={a.startCh}
                          onChange={(e) =>
                            patchAct(a.id, (x) => ({
                              ...x,
                              startCh: Number(e.target.value),
                            }))
                          }
                        />
                      </label>
                      <label>
                        结束章
                        <input
                          className="input input-sm"
                          type="number"
                          value={a.endCh}
                          onChange={(e) =>
                            patchAct(a.id, (x) => ({
                              ...x,
                              endCh: Number(e.target.value),
                            }))
                          }
                        />
                      </label>
                      <label>
                        高潮章
                        <input
                          className="input input-sm"
                          type="number"
                          value={a.climaxCh}
                          onChange={(e) =>
                            patchAct(a.id, (x) => ({
                              ...x,
                              climaxCh: Number(e.target.value),
                            }))
                          }
                        />
                      </label>
                      <label>
                        收束章
                        <input
                          className="input input-sm"
                          type="number"
                          value={a.closeCh}
                          onChange={(e) =>
                            patchAct(a.id, (x) => ({
                              ...x,
                              closeCh: Number(e.target.value),
                            }))
                          }
                        />
                      </label>
                    </div>
                    <div className="act-changes-edit">
                      <span className="mini-label">人物状态变化</span>
                      {a.changes.map((c, idx) => (
                        <div className="act-change-row" key={idx}>
                          <input
                            className="input input-sm"
                            value={c.character}
                            placeholder="人物"
                            onChange={(e) =>
                              patchAct(a.id, (x) => ({
                                ...x,
                                changes: x.changes.map((it, j) =>
                                  j === idx
                                    ? { ...it, character: e.target.value }
                                    : it,
                                ),
                              }))
                            }
                          />
                          <input
                            className="input input-sm"
                            value={c.from}
                            placeholder="幕初"
                            onChange={(e) =>
                              patchAct(a.id, (x) => ({
                                ...x,
                                changes: x.changes.map((it, j) =>
                                  j === idx ? { ...it, from: e.target.value } : it,
                                ),
                              }))
                            }
                          />
                          <input
                            className="input input-sm"
                            value={c.to}
                            placeholder="幕末"
                            onChange={(e) =>
                              patchAct(a.id, (x) => ({
                                ...x,
                                changes: x.changes.map((it, j) =>
                                  j === idx ? { ...it, to: e.target.value } : it,
                                ),
                              }))
                            }
                          />
                          <button
                            className="icon-btn"
                            onClick={() =>
                              patchAct(a.id, (x) => ({
                                ...x,
                                changes: x.changes.filter((_, j) => j !== idx),
                              }))
                            }
                          >
                            <Icon name="trash" size={14} />
                          </button>
                        </div>
                      ))}
                      <button
                        className="btn btn-quiet btn-sm"
                        onClick={() =>
                          patchAct(a.id, (x) => ({
                            ...x,
                            changes: [
                              ...x.changes,
                              { character: '', from: '', to: '' },
                            ],
                          }))
                        }
                      >
                        <Icon name="plus" size={13} />
                        添加人物
                      </button>
                    </div>
                  </fieldset>
                  <div className="act-foot">
                    {frozen ? (
                      <button
                        className="btn btn-quiet btn-sm"
                        onClick={() => unfreezeAct(a.id)}
                      >
                        解冻
                      </button>
                    ) : (
                      <button
                        className="btn btn-primary btn-sm"
                        onClick={() => freezeAct(a.id)}
                      >
                        <Icon name="check" size={14} />
                        通过并冻结
                      </button>
                    )}
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </section>

      {/* 细纲 */}
      <section className="card card-pad">
        <div className="card-head">
          <div>
            <h3>逐章细纲</h3>
            <p className="muted small">
              每批五章。连续两章都在铺垫、或情绪曲线连续三章一样，就是要改的信号。
            </p>
          </div>
          <div className="row-gap">
            <div className="ai-action-ratio">
              <span>细纲比例</span>
              <AiRatioControl
                compact
                value={outlinesRatio}
                onChange={setOutlinesRatio}
              />
            </div>
            <span className="muted small">
              {approved}/{total} 已冻结
            </span>
          </div>
        </div>
        <Progress value={total ? (approved / total) * 100 : 0} />

        <div className="batch-list">
          {batches.map((b, idx) => {
            const list = project.outlines
              .filter((o) => o.chapter >= b.from && o.chapter <= b.to)
              .sort((a, b2) => a.chapter - b2.chapter)
            const allApproved =
              list.length === b.to - b.from + 1 &&
              list.every((o) => o.status === 'approved')
            const prev = batches[idx - 1]
            const prevApproved =
              !prev ||
              project.outlines
                .filter((o) => o.chapter >= prev.from && o.chapter <= prev.to)
                .every((o) => o.status === 'approved')
            const canGenerate = prevApproved || list.length > 0

            return (
              <div key={b.from} className="batch">
                <div className="batch-head">
                  <div className="batch-title">
                    <span className="batch-no">批次 {idx + 1}</span>
                    <b>
                      第 {b.from}—{b.to} 章
                    </b>
                    {allApproved && <Tag tone="green">已冻结</Tag>}
                  </div>
                  {list.length === 0 ? (
                    <button
                      className="btn btn-outline btn-sm"
                      disabled={!canGenerate || !aiReady || busy === `outline-${b.from}`}
                      title={!aiReady ? '请先在「设置」填写并保存 API Key' : undefined}
                      onClick={() => genBatch(b.from, b.to)}
                    >
                      <Icon name="sparkles" size={15} />
                      {busy === `outline-${b.from}` ? '生成中…' : '生成本批细纲'}
                    </button>
                  ) : (
                    <span className="muted small">
                      已通过 {list.filter((o) => o.status === 'approved').length}/{list.length}
                    </span>
                  )}
                </div>

                {list.length > 0 && (
                  <div className="outline-list">
                    {list.map((o) => (
                      <div
                        key={o.chapter}
                        className={`outline-card ${
                          o.status === 'approved' ? 'approved' : ''
                        }`}
                      >
                        <div className="outline-top">
                          <span className="outline-no">
                            第 {o.chapter} 章
                          </span>
                          <div className="outline-chars">
                            {o.characters.map((c) => (
                              <span key={c} className="chip">
                                {c}
                              </span>
                            ))}
                          </div>
                          <div className="outline-actions">
                            <AiButton
                              ratioKey={`skeleton:outline:${o.chapter}:event`}
                              title="依据幕结构、前情与角色生成本章核心事件"
                              onGenerate={async () => {
                                try {
                                  const prevOutline = project.outlines.find(
                                    (it) => it.chapter === o.chapter - 1,
                                  )
                                  const v = await aiGenerate({
                                    settings: user!.settings,
                                    project,
                                    task: 'outlineEvent',
                                    label: `第 ${o.chapter} 章核心事件`,
                                    current: o.event,
                                    extra: {
                                      章节: `第 ${o.chapter} 章`,
                                      所属幕:
                                        project.acts.find(
                                          (a) =>
                                            o.chapter >= a.startCh &&
                                            o.chapter <= a.endCh,
                                        )?.name || '',
                                      上一章事件: prevOutline?.event || '',
                                    },
                                  })
                                  if (v)
                                    patchProject((p) => ({
                                      ...p,
                                      outlines: p.outlines.map((it) =>
                                        it.chapter === o.chapter
                                          ? { ...it, event: v }
                                          : it,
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
                                    task: 'outlineEvent',
                                    label: `第 ${o.chapter} 章核心事件`,
                                    current: o.event,
                                    extra: { 章节: `第 ${o.chapter} 章` },
                                  })
                                  if (v)
                                    patchProject((p) => ({
                                      ...p,
                                      outlines: p.outlines.map((it) =>
                                        it.chapter === o.chapter
                                          ? { ...it, event: v }
                                          : it,
                                      ),
                                    }))
                                } catch (e) {
                                  notify((e as Error).message, 'error')
                                }
                              }}
                              polishDisabled={!o.event.trim()}
                            />
                            {o.status === 'approved' ? (
                              <div className="outline-frozen">
                                <Tag tone="green">
                                  <Icon name="check" size={11} /> 已冻结
                                </Tag>
                                <button
                                  className="btn btn-quiet btn-sm"
                                  onClick={() => unfreeze(o.chapter)}
                                >
                                  解冻
                                </button>
                              </div>
                            ) : (
                              <button
                                className="btn btn-outline btn-sm"
                                onClick={() => approve(o.chapter)}
                              >
                                通过并冻结
                              </button>
                            )}
                          </div>
                        </div>
                        <EditableText
                          value={o.event}
                          rows={2}
                          className="outline-event"
                          placeholder="核心事件：这一章发生了什么（一句话）"
                          onChange={(v) =>
                            patchProject((p) => ({
                              ...p,
                              outlines: p.outlines.map((it) =>
                                it.chapter === o.chapter
                                  ? { ...it, event: v }
                                  : it,
                              ),
                            }))
                          }
                        />
                        <div className="outline-grid">
                          <div>
                            <span className="mini-label">情绪曲线</span>
                            <p>
                              {o.emotionFrom} <Icon name="arrowRight" size={12} />{' '}
                              {o.emotionTo}
                            </p>
                          </div>
                          <div>
                            <span className="mini-label">伏笔</span>
                            <p>
                              {o.payoffs.length ? `回收 ${o.payoffs.join('、')}` : '不回收'}
                              {' · '}
                              {o.setups.length ? `埋设 ${o.setups.join('、')}` : '不埋设'}
                            </p>
                          </div>
                        </div>
                        <div className="outline-hook">
                          <span className="mini-label">
                            结尾钩子
                            <AiButton
                              ratioKey={`skeleton:outline:${o.chapter}:hook`}
                              title="依据本章事件生成结尾钩子"
                              onGenerate={async () => {
                                try {
                                  const v = await aiGenerate({
                                    settings: user!.settings,
                                    project,
                                    task: 'outlineHook',
                                    label: `第 ${o.chapter} 章结尾钩子`,
                                    current: o.hook,
                                    extra: {
                                      章节: `第 ${o.chapter} 章`,
                                      本章事件: o.event,
                                      情绪: `${o.emotionFrom} → ${o.emotionTo}`,
                                    },
                                  })
                                  if (v)
                                    patchProject((p) => ({
                                      ...p,
                                      outlines: p.outlines.map((it) =>
                                        it.chapter === o.chapter
                                          ? { ...it, hook: v }
                                          : it,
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
                                    task: 'outlineHook',
                                    label: `第 ${o.chapter} 章结尾钩子`,
                                    current: o.hook,
                                    extra: {
                                      章节: `第 ${o.chapter} 章`,
                                      本章事件: o.event,
                                    },
                                  })
                                  if (v)
                                    patchProject((p) => ({
                                      ...p,
                                      outlines: p.outlines.map((it) =>
                                        it.chapter === o.chapter
                                          ? { ...it, hook: v }
                                          : it,
                                      ),
                                    }))
                                } catch (e) {
                                  notify((e as Error).message, 'error')
                                }
                              }}
                              polishDisabled={!o.hook.trim()}
                            />
                          </span>
                          <EditableText
                            value={o.hook}
                            rows={1}
                            placeholder="读者为什么要翻下一章"
                            onChange={(v) =>
                              patchProject((p) => ({
                                ...p,
                                outlines: p.outlines.map((it) =>
                                  it.chapter === o.chapter
                                    ? { ...it, hook: v }
                                    : it,
                                ),
                              }))
                            }
                          />
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                {list.length === 0 && !canGenerate && (
                  <p className="muted small batch-lock">
                    <Icon name="lock" size={13} /> 先冻结上一批细纲
                  </p>
                )}
              </div>
            )
          })}
        </div>

        {approved === total && total > 0 && (
          <div className="banner banner-ok">
            <Icon name="checkCircle" size={17} />
            全部细纲已冻结。接下来只按施工图写作，不再改动幕结构。
            <button className="btn btn-primary btn-sm" onClick={startWriting}>
              开始逐章生产
            </button>
          </div>
        )}
      </section>

      {buildSchedule(project.plan, project.existingCount + 1, project.targetChapters).length > 0 && (
        <p className="muted small page-foot-note">
          按当前更新计划，细纲冻结后约需{' '}
          {Math.ceil(total / Math.max(project.plan.weekdays.length * project.plan.perSession, 1))}{' '}
          周完成初稿。
        </p>
      )}
    </div>
  )
}

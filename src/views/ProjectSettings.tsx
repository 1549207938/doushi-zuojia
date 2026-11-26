import { useState } from 'react'
import { Field, Icon, Tag, useToast } from '../components'
import { AiField } from '../ai-field'
import { aiGenerate, aiPolish } from '../ai-assist'
import { projectStats } from '../lib'
import { saveExportFile } from '../export'
import type { Project } from '../types'
import { useStore } from '../store'
import { navigate } from '../router'

export default function ProjectSettings({ project }: { project: Project }) {
  const { user, updateProject, deleteProject } = useStore()
  const { notify } = useToast()
  const stats = projectStats(project)

  const [title, setTitle] = useState(project.title)
  const [author, setAuthor] = useState(project.author)
  const [genre, setGenre] = useState(project.genre)
  const [premise, setPremise] = useState(project.premise)
  const [target, setTarget] = useState(project.targetChapters)
  const [perChapter, setPerChapter] = useState(project.wordsPerChapter)
  const [busy, setBusy] = useState(false)

  // AI 使用当前输入框里的最新作品信息，而不是上次保存到项目的旧值。
  const aiProject: Project = {
    ...project,
    title: title.trim() || project.title,
    author: author.trim(),
    genre: genre.trim(),
    premise: premise.trim(),
  }

  const save = () => {
    if (!title.trim()) {
      notify('作品名不能为空', 'warn')
      return
    }
    if (target <= project.existingCount) {
      notify('目标章数必须大于已有章数', 'warn')
      return
    }
    updateProject(project.id, (p) => ({
      ...p,
      title: title.trim(),
      author: author.trim(),
      genre: genre.trim(),
      premise: premise.trim(),
      targetChapters: Math.max(target, p.existingCount + 1),
      wordsPerChapter: Math.max(500, perChapter),
    }))
    notify('作品信息已保存')
  }

  const exportBackup = async () => {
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

  const remove = async () => {
    if (
      !window.confirm(
        `会删除《${project.title}》及其全部章节、档案与版本，且无法恢复。确定？`,
      )
    )
      return
    setBusy(true)
    const err = await deleteProject(project.id)
    setBusy(false)
    if (err) {
      notify(err, 'error')
      return
    }
    notify('作品已删除')
    navigate('/projects')
  }

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <p className="eyebrow">项目</p>
          <h1 className="page-title">项目设置</h1>
          <p className="page-sub">
            修改作品信息与体量；危险操作只在这里提供。
          </p>
        </div>
        <div className="page-actions">
          {project.preset === 'real' && <Tag tone="blue">真实稿</Tag>}
          {project.demo && <Tag tone="sakura">示例项目</Tag>}
          <Tag>
            {stats.written}/{stats.total} 章有稿 · {stats.totalWords.toLocaleString()} 字
          </Tag>
        </div>
      </div>

      <section className="card card-pad">
        <div className="card-head">
          <h3>作品信息</h3>
        </div>
        <div className="form-grid">
          <div className="grid-3">
            <AiField
              ratioKey="settings:title"
              label="作品名"
              required
              value={title}
              onChange={setTitle}
              onError={(e) => notify(e.message, 'error')}
              onGenerate={() =>
                aiGenerate({
                  settings: user!.settings,
                  project: aiProject,
                  task: 'projectTitle',
                  skipContext: ['title'],
                  label: '作品名',
                  current: title,
                  extra: { 类型: genre, 前提: premise },
                })
              }
              onPolish={() =>
                aiPolish({
                  settings: user!.settings,
                  project: aiProject,
                  task: 'projectTitle',
                  skipContext: ['title'],
                  label: '作品名',
                  current: title,
                })
              }
            />
            <Field label="作者署名">
              <input
                className="input"
                value={author}
                onChange={(e) => setAuthor(e.target.value)}
              />
            </Field>
            <Field label="类型 / 题材">
              <input
                className="input"
                value={genre}
                onChange={(e) => setGenre(e.target.value)}
              />
            </Field>
          </div>
          <AiField
            ratioKey="settings:premise"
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
          <div className="grid-3">
            <Field label="已有章节数" hint="由导入内容决定，不可直接修改">
              <div className="input readonly">{project.existingCount}</div>
            </Field>
            <Field label="目标总章数">
              <input
                className="input"
                type="number"
                min={project.existingCount + 1}
                value={target}
                onChange={(e) => setTarget(Number(e.target.value))}
              />
            </Field>
            <Field label="单章目标字数">
              <input
                className="input"
                type="number"
                min={500}
                step={100}
                value={perChapter}
                onChange={(e) => setPerChapter(Number(e.target.value))}
              />
            </Field>
          </div>
        </div>
        <div className="settings-actions">
          <button className="btn btn-quiet" onClick={() => navigate(`/p/${project.id}/schedule`)}>
            <Icon name="calendar" size={15} />
            去调整更新计划
          </button>
          <button className="btn btn-primary" onClick={save}>
            保存作品信息
          </button>
        </div>
      </section>

      <section className="card card-pad">
        <div className="card-head">
          <h3>数据</h3>
        </div>
        <p className="muted small">
          作品包含 {project.sourceChapters.length} 章原文、{project.chapters.filter((c) => c.words > 0).length} 章续写、
          {project.bible.foreshadows.length} 条伏笔、{stats.approved} 章冻结细纲。
        </p>
        <div className="settings-actions left">
          <button className="btn btn-outline" onClick={exportBackup}>
            <Icon name="download" size={15} />
            导出项目备份
          </button>
          <button
            className="btn btn-outline"
            onClick={() => navigate(`/p/${project.id}/compile`)}
          >
            <Icon name="download" size={15} />
            去统稿页导出全文
          </button>
        </div>
      </section>

      <section className="card card-pad danger-zone">
        <div className="card-head">
          <h3>危险操作</h3>
        </div>
        <p className="muted small">
          删除作品会同时删除它的章节、版本、档案与排期，且无法恢复。建议先导出备份。
        </p>
        <div className="settings-actions left">
          <button className="btn btn-danger" onClick={remove} disabled={busy}>
            <Icon name="trash" size={15} />
            {busy ? '删除中…' : '删除这部作品'}
          </button>
        </div>
      </section>
    </div>
  )
}

import { useEffect, useMemo, useState } from 'react'
import { Icon, useToast } from '../components'
import { useStore } from '../store'
import { navigate } from '../router'

interface ReadChapter {
  chapter: number
  title: string
  text: string
}

export default function Reader({ kind, id }: { kind?: string; id?: string }) {
  const { projects, library } = useStore()
  const { notify } = useToast()
  const project = kind === 'project' ? projects.find((p) => p.id === id) : undefined
  const book = kind === 'book' ? library.find((b) => b.id === id) : undefined

  const chapters: ReadChapter[] = useMemo(() => {
    if (kind === 'project' && project) {
      return project.chapters
        .filter((c) => c.published && (c.final || c.draft).trim())
        .map((c) => ({
          chapter: c.chapter,
          title: c.title || `第 ${c.chapter} 章`,
          text: (c.final || c.draft).trim(),
        }))
    }
    if (kind === 'book' && book) {
      return book.chapters
        .filter((c) => (c.published ?? true) && c.text.trim())
        .map((c) => ({
          chapter: c.chapter,
          title: c.title || `第 ${c.chapter} 章`,
          text: c.text,
        }))
    }
    return []
  }, [kind, project, book])

  const storageKey = `read-pos:${kind}:${id}`
  const [index, setIndex] = useState(() => {
    try {
      return Math.max(0, Number(localStorage.getItem(storageKey)) || 0)
    } catch {
      return 0
    }
  })
  const [font, setFont] = useState(19)
  const [dark, setDark] = useState(() => {
    try {
      return localStorage.getItem('read-theme') === 'dark'
    } catch {
      return false
    }
  })
  const current = chapters[Math.min(index, Math.max(0, chapters.length - 1))]
  const title = project?.title || book?.title || '阅读'
  const author = project?.author || book?.author || ''

  useEffect(() => {
    setIndex((i) => Math.min(i, Math.max(0, chapters.length - 1)))
  }, [chapters.length])

  useEffect(() => {
    try {
      localStorage.setItem(storageKey, String(index))
    } catch {
      /* ignore */
    }
  }, [index, storageKey])

  useEffect(() => {
    try {
      localStorage.setItem('read-theme', dark ? 'dark' : 'light')
    } catch {
      /* ignore */
    }
  }, [dark])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'ArrowLeft' && index > 0) setIndex((i) => i - 1)
      if (e.key === 'ArrowRight' && index < chapters.length - 1) setIndex((i) => i + 1)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [index, chapters.length])

  if (!project && !book) {
    return (
      <div className="reader">
        <div className="reader-empty card card-pad">
          <p>没有找到这本书。</p>
          <button className="btn btn-primary" onClick={() => navigate('/favorites')}>
            返回我的收藏
          </button>
        </div>
      </div>
    )
  }

  if (!chapters.length) {
    return (
      <div className={`reader ${dark ? 'dark' : ''}`}>
        <header className="reader-head">
          <button className="reader-back" onClick={() => navigate('/favorites')}>
            <Icon name="arrowLeft" size={17} /> 返回收藏
          </button>
          <b>{title}</b>
          <span />
        </header>
        <div className="reader-empty card card-pad">
          <Icon name="book" size={28} />
          <h3>还没有可读的章节</h3>
          <p className="muted">
            {kind === 'project'
              ? '在写作台点「确认发布」后，已发布章节会实时出现在这里。'
              : '这本书还没有章节。可以在收藏页上传文件或补充网址。'}
          </p>
          <button
            className="btn btn-primary"
            onClick={() =>
              kind === 'project' && project
                ? navigate(`/p/${project.id}/chapters`)
                : navigate('/favorites')
            }
          >
            {kind === 'project' ? '去写作台' : '去补充章节'}
          </button>
        </div>
      </div>
    )
  }

  return (
    <div className={`reader ${dark ? 'dark' : ''}`}>
      <header className="reader-head">
        <button className="reader-back" onClick={() => navigate('/favorites')}>
          <Icon name="arrowLeft" size={17} /> 返回收藏
        </button>
        <div className="reader-title">
          <b>{title}</b>
          <span>{author}</span>
        </div>
        <div className="reader-tools">
          <button onClick={() => setFont((f) => Math.max(15, f - 1))} title="缩小字号">
            A-
          </button>
          <button onClick={() => setFont((f) => Math.min(28, f + 1))} title="放大字号">
            A+
          </button>
          <button onClick={() => setDark((d) => !d)} title="切换背景">
            <Icon name={dark ? 'sun' : 'moon'} size={16} />
          </button>
        </div>
      </header>

      <div className="reader-progress">
        <span>
          第 {current.chapter} 章 / 共 {chapters.length} 章
        </span>
        <select
          className="input input-sm"
          value={index}
          onChange={(e) => setIndex(Number(e.target.value))}
        >
          {chapters.map((c, i) => (
            <option key={c.chapter} value={i}>
              第 {c.chapter} 章 {c.title}
            </option>
          ))}
        </select>
      </div>

      <article className="reader-page" style={{ fontSize: font }} key={current.chapter}>
        <h1>{current.title}</h1>
        {current.text.split(/\n+/).map((p, i) => (
          <p key={i}>{p}</p>
        ))}
      </article>

      <div className="reader-foot">
        <button
          className="btn btn-outline"
          disabled={index <= 0}
          onClick={() => setIndex((i) => Math.max(0, i - 1))}
        >
          <Icon name="arrowLeft" size={15} /> 上一章
        </button>
        <span className="muted small">
          {index + 1} / {chapters.length}
        </span>
        <button
          className="btn btn-primary"
          disabled={index >= chapters.length - 1}
          onClick={() => {
            if (index >= chapters.length - 1) {
              notify('已经是最后一章')
              return
            }
            setIndex((i) => i + 1)
          }}
        >
          下一章 <Icon name="arrowRight" size={15} />
        </button>
      </div>
    </div>
  )
}

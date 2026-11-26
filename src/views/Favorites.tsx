import { useEffect, useRef, useState } from 'react'
import { Field, Icon, Modal, Tag, useToast } from '../components'
import { useStore } from '../store'
import { api } from '../api'
import { parseChapters } from '../import'
import { collectFromUrl } from '../origin'
import { uid, countWords } from '../lib'
import type { LibraryBook } from '../types'
import { navigate } from '../router'
import { clearDraft, loadDraft, saveDraft } from '../draft'
import Shell from './Shell'

type Draft = LibraryBook & { note?: string }

export default function Favorites() {
  const { user, projects, library, saveLibrary, updateProject } = useStore()
  const { notify } = useToast()
  const fileRef = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState('')
  const [progress, setProgress] = useState('')
  const [collectOpen, setCollectOpen] = useState(false)
  const [urlOpen, setUrlOpen] = useState(false)
  const [form, setForm] = useState({ title: '', author: '', url: '' })
  const [draft, setDraft] = useState<Draft | null>(null)
  const [pendingDelete, setPendingDelete] = useState<LibraryBook | null>(null)
  const [appendBook, setAppendBook] = useState<LibraryBook | null>(null)
  const draftKey = user ? `favorites-draft:${user.id}` : ''
  const [draftHydrated, setDraftHydrated] = useState(false)

  if (!user) return null
  const favoriteProjects = projects.filter((p) => p.favorite)

  useEffect(() => {
    if (!user || !draftKey) return
    let alive = true
    void loadDraft<Draft>(draftKey).then((d) => {
      if (!alive) return
      if (d?.data) {
        setDraft(d.data)
        notify('已恢复上次未确认的收录草稿', 'ok')
      }
      setDraftHydrated(true)
    })
    return () => {
      alive = false
    }
  }, [draftKey, user, notify])

  useEffect(() => {
    if (!draftKey || !draftHydrated) return
    if (draft) void saveDraft(draftKey, draft)
    else void clearDraft(draftKey)
  }, [draft, draftKey, draftHydrated])

  const addOrUpdate = (book: LibraryBook) => {
    const exists = library.some((b) => b.id === book.id)
    const next = exists
      ? library.map((b) => (b.id === book.id ? book : b))
      : [book, ...library]
    saveLibrary(next)
  }

  const onFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    setBusy('parse')
    try {
      const r = await api.importFile(file)
      const chapters = parseChapters(r.text)
      if (!chapters.length) throw new Error('没有从文件里识别到章节')
      setDraft({
        id: uid(),
        title: file.name.replace(/\.[^.]+$/, '').slice(0, 60) || '未命名作品',
        author: user.name,
        sourceLabel: '本地上传',
        intro: '',
        chapters: chapters.map((c) => ({
          chapter: c.chapter,
          title: c.title,
          text: c.text,
          published: true,
        })),
        createdAt: Date.now(),
        updatedAt: Date.now(),
      })
      notify(`已解析 ${chapters.length} 章 · ${r.chars.toLocaleString()} 字`)
    } catch (err) {
      notify((err as Error).message, 'error')
    } finally {
      setBusy('')
    }
  }

  const collect = async (mode: 'name' | 'url') => {
    if (mode === 'url' && !form.url.trim()) {
      notify('请填写作品网址', 'warn')
      return
    }
    if (mode === 'name' && (!form.title.trim() || !form.author.trim())) {
      notify('请填写作品名和作者', 'warn')
      return
    }
    setBusy('collect')
    setProgress('正在查询作品资料…')
    try {
      let meta: { title: string; author: string; intro: string; sourceUrl?: string; sourceLabel?: string } = {
        title: form.title.trim(),
        author: form.author.trim(),
        intro: '',
      }
      if (mode === 'name') {
        const r = await api.originInfo(form.title.trim(), form.author.trim())
        meta = {
          title: r.matchedTitle || form.title.trim(),
          author: r.sourceAuthor || form.author.trim(),
          intro: r.entries
            .map((e) => `【${e.category}】${e.title}：${e.content}`)
            .join('\n'),
          sourceUrl: r.sourceUrl,
          sourceLabel: r.sourceLabel,
        }
      }
      let chapters: { chapter: number; title: string; text: string; published: boolean }[] = []
      let chapterError = ''
      const url = form.url.trim() || meta.sourceUrl || ''
      if (url) {
        try {
          setProgress('正在收集章节目录与正文…')
          const collected = await collectFromUrl(url, (done, total) => {
            setProgress(`已收集 ${done}/${total} 章…`)
          })
          chapters = collected.chapters.map((c) => ({
            chapter: c.chapter,
            title: c.title,
            text: c.text,
            published: true,
          }))
        } catch (err) {
          chapterError = (err as Error).message
        }
      }
      if (appendBook) {
        addOrUpdate({
          ...appendBook,
          sourceUrl: url || appendBook.sourceUrl,
          chapters,
          updatedAt: Date.now(),
        })
        setAppendBook(null)
        setCollectOpen(false)
        setUrlOpen(false)
        notify(chapters.length ? `已补 ${chapters.length} 章` : '没有抓到章节')
        return
      }
      setDraft({
        id: uid(),
        title: meta.title,
        author: meta.author,
        intro: meta.intro,
        sourceLabel: meta.sourceLabel || (url ? '网址收集' : '公开资料'),
        sourceUrl: url,
        chapters,
        createdAt: Date.now(),
        updatedAt: Date.now(),
        note: chapters.length
          ? ''
          : chapterError
            ? `章节没抓到：${chapterError}。可以先收录资料，之后上传文件或换一个网址补全。`
            : '没有收集到章节：可以先收录资料，之后上传文件或提供章节网址补全。',
      })
      setCollectOpen(false)
      setUrlOpen(false)
      notify(
        chapters.length
          ? `已收集 ${chapters.length} 章`
          : chapterError
            ? '已收录资料，章节稍后补'
            : '已收录作品资料',
      )
    } catch (err) {
      notify(`收录失败：${(err as Error).message}`, 'error')
    } finally {
      setBusy('')
      setProgress('')
    }
  }

  const confirmDraft = () => {
    if (!draft) return
    const book: LibraryBook = {
      ...draft,
      updatedAt: Date.now(),
      chapters: draft.chapters.map((c) => ({
        chapter: c.chapter,
        title: c.title,
        text: c.text,
        published: c.published !== false,
      })),
    }
    addOrUpdate(book)
    setDraft(null)
    notify('已加入我的收藏')
    if (book.chapters.length) navigate(`/read/book/${book.id}`)
  }

  return (
    <Shell active="favorites">
      <main className="page page-wide">
        <div className="page-head">
          <div>
            <p className="eyebrow">书架</p>
            <h1 className="page-title">我的收藏</h1>
            <p className="page-sub">
              上传电子书、从网址收集，或把正在写的作品收录进来。已确认发布的作品会实时出现在这里。
            </p>
          </div>
          <div className="page-actions">
            <button
              className="btn btn-outline"
              onClick={() => fileRef.current?.click()}
              disabled={!!busy}
            >
              <Icon name="upload" size={16} />
              上传电子书 / 文件
            </button>
            <button className="btn btn-primary" onClick={() => setCollectOpen(true)}>
              <Icon name="search" size={16} />
              按名称 + 作者收录
            </button>
            <button className="btn btn-outline" onClick={() => setUrlOpen(true)}>
              <Icon name="download" size={16} />
              按网址收录
            </button>
            <input
              ref={fileRef}
              type="file"
              accept=".txt,.md,.markdown,.doc,.docx,.epub"
              hidden
              onChange={onFile}
            />
          </div>
        </div>

        {favoriteProjects.length > 0 && (
          <section className="fav-section">
            <div className="fav-section-head">
              <h3>正在写的作品</h3>
              <span className="muted small">只展示已确认发布的章节</span>
            </div>
            <div className="fav-grid">
              {favoriteProjects.map((p) => {
                const published = p.chapters.filter(
                  (c) => c.published && (c.final || c.draft).trim(),
                ).length
                return (
                  <div className="fav-card" key={p.id}>
                    <div className="fav-thumb project">
                      <span>{p.genre}</span>
                      <b>{p.title.slice(0, 2)}</b>
                    </div>
                    <div className="fav-info">
                      <h4>{p.title}</h4>
                      <p className="muted small">{p.author}</p>
                      <span className="muted small">
                        {published} 章已发布 · 共 {p.targetChapters} 章
                      </span>
                      <div className="fav-actions">
                        <button
                          className="btn btn-primary btn-sm"
                          onClick={() => navigate(`/read/project/${p.id}`)}
                        >
                          阅读
                        </button>
                        <button
                          className="btn btn-quiet btn-sm"
                          onClick={() =>
                            updateProject(p.id, (x) => ({ ...x, favorite: false }))
                          }
                        >
                          取消收录
                        </button>
                      </div>
                    </div>
                  </div>
                )
              })}
            </div>
          </section>
        )}

        <section className="fav-section">
          <div className="fav-section-head">
            <h3>收录的书</h3>
            <span className="muted small">{library.length} 本</span>
          </div>
          {library.length === 0 ? (
            <div className="card card-pad empty-inline">
              <p className="muted">
                还没有收藏。可以上传一本电子书，或按名称 / 网址收录；在首页作品卡上点「收录收藏」也能把正在写的作品放进来。
              </p>
            </div>
          ) : (
            <div className="fav-grid">
              {library.map((b) => (
                <div className="fav-card" key={b.id}>
                  <div className="fav-thumb book">
                    <span>{b.sourceLabel || '收藏'}</span>
                    <b>{b.title.slice(0, 2)}</b>
                  </div>
                  <div className="fav-info">
                    <h4>{b.title}</h4>
                    <p className="muted small">{b.author || '佚名'}</p>
                    <span className="muted small">
                      {b.chapters.length} 章 ·{' '}
                      {b.chapters
                        .reduce((n, c) => n + countWords(c.text), 0)
                        .toLocaleString()}{' '}
                      字
                    </span>
                    <div className="fav-actions">
                      <button
                        className="btn btn-primary btn-sm"
                        onClick={() => navigate(`/read/book/${b.id}`)}
                        disabled={!b.chapters.length}
                      >
                        阅读
                      </button>
                      {b.chapters.length === 0 && (
                        <button
                          className="btn btn-outline btn-sm"
                          onClick={() => {
                            setAppendBook(b)
                            setForm((f) => ({ ...f, url: b.sourceUrl || '' }))
                            setUrlOpen(true)
                          }}
                        >
                          补章节
                        </button>
                      )}
                      <button
                        className="btn btn-quiet btn-sm"
                        onClick={() => setPendingDelete(b)}
                      >
                        删除
                      </button>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      </main>

      <Modal
        open={collectOpen || urlOpen}
        title={appendBook ? `给《${appendBook.title}》补章节` : urlOpen ? '按网址收录' : '按名称 + 作者收录'}
        desc={
          urlOpen
            ? '支持书籍详情页 / 目录页 / 任意章节页；收集完成后确认收录。'
            : '先查公开资料；如果查到来源网址会顺便收集章节，查不到也可以稍后上传文件补全。'
        }
        onClose={() => {
          if (busy) return
          setCollectOpen(false)
          setUrlOpen(false)
          setAppendBook(null)
        }}
        footer={
          <>
            <button
              className="btn btn-quiet"
              onClick={() => {
                setCollectOpen(false)
                setUrlOpen(false)
                setAppendBook(null)
              }}
              disabled={!!busy}
            >
              取消
            </button>
            <button
              className="btn btn-primary"
              onClick={() => collect(urlOpen ? 'url' : 'name')}
              disabled={!!busy}
            >
              {busy ? progress || '收集中…' : '开始收录'}
            </button>
          </>
        }
      >
        {urlOpen ? (
          <Field label="作品网址">
            <input
              className="input"
              value={form.url}
              onChange={(e) => setForm((f) => ({ ...f, url: e.target.value }))}
              placeholder="https://… 书籍页、目录页或章节页"
            />
          </Field>
        ) : (
          <div className="form-grid">
            <div className="grid-2">
              <Field label="作品名" required>
                <input
                  className="input"
                  value={form.title}
                  onChange={(e) => setForm((f) => ({ ...f, title: e.target.value }))}
                  placeholder="例如：缚爱"
                />
              </Field>
              <Field label="作者" required>
                <input
                  className="input"
                  value={form.author}
                  onChange={(e) => setForm((f) => ({ ...f, author: e.target.value }))}
                  placeholder="例如：冰言"
                />
              </Field>
            </div>
            <Field label="章节网址（可选）" hint="填了就直接收集章节；不填只收录资料">
              <input
                className="input"
                value={form.url}
                onChange={(e) => setForm((f) => ({ ...f, url: e.target.value }))}
                placeholder="https://…"
              />
            </Field>
          </div>
        )}
        {progress && <p className="hint">{progress}</p>}
      </Modal>

      <Modal
        open={!!draft}
        title="确认收录"
        desc="确认后这本书会出现在「我的收藏」，可以像电子书一样逐章阅读。"
        onClose={() => setDraft(null)}
        footer={
          <>
            <button className="btn btn-quiet" onClick={() => setDraft(null)}>
              取消
            </button>
            <button className="btn btn-primary" onClick={confirmDraft}>
              确认收录
            </button>
          </>
        }
      >
        {draft && (
          <div className="form-grid">
            <div className="grid-2">
              <Field label="书名">
                <input
                  className="input"
                  value={draft.title}
                  onChange={(e) => setDraft({ ...draft, title: e.target.value })}
                />
              </Field>
              <Field label="作者">
                <input
                  className="input"
                  value={draft.author}
                  onChange={(e) => setDraft({ ...draft, author: e.target.value })}
                />
              </Field>
            </div>
            <Field label="简介 / 资料（可编辑）">
              <textarea
                className="input textarea"
                rows={5}
                value={draft.intro || ''}
                onChange={(e) => setDraft({ ...draft, intro: e.target.value })}
              />
            </Field>
            <p className="muted small">
              {draft.chapters.length
                ? `已收集 ${draft.chapters.length} 章 · ${draft.chapters.reduce((n, c) => n + countWords(c.text), 0).toLocaleString()} 字`
                : draft.note || '没有章节，可以先收录资料。'}
            </p>
          </div>
        )}
      </Modal>

      <Modal
        open={!!pendingDelete}
        title="删除收藏"
        desc="只从「我的收藏」移除，不影响写作项目。"
        onClose={() => setPendingDelete(null)}
        footer={
          <>
            <button className="btn btn-quiet" onClick={() => setPendingDelete(null)}>
              取消
            </button>
            <button
              className="btn btn-danger"
              onClick={() => {
                if (!pendingDelete) return
                saveLibrary(library.filter((b) => b.id !== pendingDelete.id))
                setPendingDelete(null)
                notify('已从收藏删除')
              }}
            >
              删除
            </button>
          </>
        }
      >
        <p>确定删除《{pendingDelete?.title}》？</p>
      </Modal>
    </Shell>
  )
}

import type { Project } from './types'
import { downloadFile, exportMarkdown, countWords } from './lib'

export type ExportFormat = 'md' | 'txt' | 'html'

export const EXPORT_FORMATS: { id: ExportFormat; label: string; ext: string; mime: string }[] = [
  { id: 'md', label: 'Markdown（.md）', ext: 'md', mime: 'text/markdown;charset=utf-8' },
  { id: 'txt', label: '纯文本（.txt）', ext: 'txt', mime: 'text/plain;charset=utf-8' },
  { id: 'html', label: '网页（.html）', ext: 'html', mime: 'text/html;charset=utf-8' },
]

const PREFS_KEY = 'doushizuojia:export-prefs'

export interface ExportPrefs {
  format: ExportFormat
  dirName: string
}

export function getExportPrefs(): ExportPrefs {
  try {
    const raw = localStorage.getItem(PREFS_KEY)
    if (raw) {
      const d = JSON.parse(raw) as Partial<ExportPrefs>
      return {
        format: d.format === 'txt' || d.format === 'html' ? d.format : 'md',
        dirName: typeof d.dirName === 'string' ? d.dirName : '',
      }
    }
  } catch {
    /* ignore */
  }
  return { format: 'md', dirName: '' }
}

export function setExportPrefs(patch: Partial<ExportPrefs>) {
  const next = { ...getExportPrefs(), ...patch }
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify(next))
  } catch {
    /* ignore */
  }
  return next
}

/* ---------------- 本地文件保存（File System Access API） ---------------- */

type AnyHandle = any

function idbOpen(): Promise<IDBDatabase | null> {
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open('doushizuojia-files', 1)
      req.onupgradeneeded = () => {
        if (!req.result.objectStoreNames.contains('handles')) {
          req.result.createObjectStore('handles')
        }
      }
      req.onsuccess = () => resolve(req.result)
      req.onerror = () => resolve(null)
    } catch {
      resolve(null)
    }
  })
}

async function idbGet<T>(key: string): Promise<T | null> {
  const db = await idbOpen()
  if (!db) return null
  return new Promise((resolve) => {
    try {
      const tx = db.transaction('handles', 'readonly')
      const req = tx.objectStore('handles').get(key)
      req.onsuccess = () => resolve((req.result as T) || null)
      req.onerror = () => resolve(null)
    } catch {
      resolve(null)
    }
  })
}

async function idbSet(key: string, value: unknown): Promise<void> {
  const db = await idbOpen()
  if (!db) return
  return new Promise((resolve) => {
    try {
      const tx = db.transaction('handles', 'readwrite')
      tx.objectStore('handles').put(value, key)
      tx.oncomplete = () => resolve()
      tx.onerror = () => resolve()
    } catch {
      resolve()
    }
  })
}

export function canPickFiles(): boolean {
  return typeof (window as any).showSaveFilePicker === 'function'
}

/** 让用户选择默认导出文件夹，handle 存 IndexedDB，名称存 localStorage。 */
export async function pickExportFolder(): Promise<string | null> {
  const picker = (window as any).showDirectoryPicker
  if (typeof picker !== 'function') {
    throw new Error('当前浏览器不支持选择文件夹，请用 Chrome / Edge')
  }
  const handle = await picker({ mode: 'readwrite' })
  await idbSet('export-dir', handle)
  setExportPrefs({ dirName: handle.name || '' })
  return handle.name || '已选择'
}

export function getExportDirName(): string {
  return getExportPrefs().dirName
}

/**
 * 保存文件：优先弹出系统「另存为」窗口（并打开上次选择的文件夹）；
 * 不支持 File System Access API 的浏览器回退为普通下载。
 */
export async function saveExportFile(
  filename: string,
  content: string,
  mime: string,
): Promise<'picker' | 'download' | 'cancel'> {
  const picker = (window as any).showSaveFilePicker
  if (typeof picker !== 'function') {
    downloadFile(filename, content, mime)
    return 'download'
  }
  const dir = await idbGet<AnyHandle>('export-dir')
  const ext = filename.split('.').pop() || 'txt'
  const options: any = {
    suggestedName: filename,
    types: [
      {
        description: ext.toUpperCase(),
        accept: { [mime.split(';')[0]]: ['.' + ext] },
      },
    ],
  }
  let handle: AnyHandle
  try {
    handle = await picker(dir ? { ...options, startIn: dir } : options)
  } catch (e: any) {
    if (e?.name === 'AbortError') return 'cancel'
    // startIn 失效（文件夹被移动/权限过期）时，不带 startIn 再试一次
    try {
      handle = await picker(options)
    } catch (e2: any) {
      if (e2?.name === 'AbortError') return 'cancel'
      throw e2
    }
  }
  const writable = await handle.createWritable()
  await writable.write(content)
  await writable.close()
  return 'picker'
}

/* ---------------- 内容渲染 ---------------- */

export function chapterMarkdown(project: Project, chapterNo: number): string {
  const c = project.chapters.find((x) => x.chapter === chapterNo)
  if (!c) return ''
  const body = (c.final || c.draft || '').trim()
  const title = c.title || `第 ${c.chapter} 章`
  return `# ${title}\n\n${body}\n`
}

export function renderChapter(
  project: Project,
  chapterNo: number,
  format: ExportFormat,
): string {
  const c = project.chapters.find((x) => x.chapter === chapterNo)
  const title = c?.title || `第 ${chapterNo} 章`
  const body = (c?.final || c?.draft || '').trim()
  if (format === 'html') {
    return `<!doctype html>\n<html lang="zh-CN"><head><meta charset="utf-8"><title>${escapeHtml(title)}</title><style>body{max-width:760px;margin:48px auto;padding:0 24px;font-family:Georgia,"Songti SC",serif;line-height:1.9;color:#2b2925}h1{font-size:26px;margin-bottom:28px}p{margin:0 0 1em}</style></head><body><h1>${escapeHtml(title)}</h1>${body
      .split(/\n+/)
      .map((p) => `<p>${escapeHtml(p)}</p>`)
      .join('')}</body></html>`
  }
  if (format === 'txt') return `${title}\n\n${body}\n`
  return chapterMarkdown(project, chapterNo)
}

export function renderProject(
  project: Project,
  format: ExportFormat,
  options: { chapters?: number[]; includeSource?: boolean } = {},
): string {
  if (format === 'md') return exportMarkdown(project, options)
  if (format === 'txt') {
    const md = exportMarkdown(project, options)
    return md
      .replace(/^# /gm, '')
      .replace(/^> /gm, '')
      .replace(/^## /gm, '')
  }
  const md = exportMarkdown(project, options)
  return `<!doctype html>\n<html lang="zh-CN"><head><meta charset="utf-8"><title>${escapeHtml(project.title)}</title><style>body{max-width:780px;margin:48px auto;padding:0 24px;font-family:Georgia,"Songti SC",serif;line-height:1.95;color:#2b2925}h1{font-size:30px}h2{font-size:22px;margin-top:2em}p{margin:0 0 1em}</style></head><body>${md
    .split('\n')
    .map((line) => {
      if (line.startsWith('# ')) return `<h1>${escapeHtml(line.slice(2))}</h1>`
      if (line.startsWith('## ')) return `<h2>${escapeHtml(line.slice(3))}</h2>`
      if (line.startsWith('> ')) return `<blockquote>${escapeHtml(line.slice(2))}</blockquote>`
      if (!line.trim()) return ''
      return `<p>${escapeHtml(line)}</p>`
    })
    .join('\n')}</body></html>`
}

export function exportFilename(project: Project, part: string, format: ExportFormat) {
  const ext = EXPORT_FORMATS.find((f) => f.id === format)?.ext || 'md'
  const safe = project.title.replace(/[\\/:*?"<>|]/g, '_').slice(0, 60)
  return `${safe}-${part}.${ext}`
}

export function mimeOf(format: ExportFormat) {
  return EXPORT_FORMATS.find((f) => f.id === format)?.mime || 'text/plain;charset=utf-8'
}

export function wordsOf(project: Project, chapters: number[]) {
  return chapters.reduce((n, no) => {
    const c = project.chapters.find((x) => x.chapter === no)
    return n + (c ? countWords(c.final || c.draft) : 0)
  }, 0)
}

function escapeHtml(s: string) {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

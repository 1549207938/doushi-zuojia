/**
 * 「DZS 阅读器」类站点适配（biquge.mom 等使用同一套前端协议的镜像站）。
 *
 * 这类站点的 HTML 只是一个阅读器外壳，正文由前端向 apibi 接口取：
 *   GET https://apibi.cc/api/booklist?token=…   → { list: ["第1章 …", …] }
 *   GET https://apibi.cc/api/chapter?token=…    → { txt, chaptername, cs, title, author }
 * token = base64(AES-128-CBC(JSON.stringify({ id, chapterid })))，
 * key/iv 由前端公开常量 md5('book@token.html') 的前后 16 位得到（不是私钥）。
 *
 * 只读取公开可访问的章节，不绕过登录/付费墙；结果仅用于个人备份与写作参考。
 */
import { createCipheriv } from 'node:crypto'

const DEFAULT_API_HOST = process.env.APIBI_HOST || 'https://apibi.cc'
const FRONT_MD5 = '394c2c3202da6270a3dc22cf70418a51'
const BOOKLIST_TTL_MS = 10 * 60 * 1000
const CHAPTER_TTL_MS = 3 * 60 * 1000
const bookListCache = new Map()
const chapterCache = new Map()

function tokenFor(params) {
  const key = Buffer.from(FRONT_MD5.slice(16, 32))
  const iv = Buffer.from(FRONT_MD5.slice(0, 16))
  const cipher = createCipheriv('aes-128-cbc', key, iv)
  const body = Buffer.concat([
    cipher.update(JSON.stringify(params)),
    cipher.final(),
  ])
  return body.toString('base64')
}

async function apibiGet(path, params, timeoutMs = 20_000) {
  const token = tokenFor(params)
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const res = await fetch(
      `${DEFAULT_API_HOST}/api/${path}?token=${encodeURIComponent(token)}`,
      {
        signal: controller.signal,
        headers: {
          Accept: 'application/json',
          'User-Agent':
            'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36',
        },
      },
    )
    if (!res.ok) throw new Error(`接口返回 HTTP ${res.status}`)
    return await res.json()
  } finally {
    clearTimeout(timer)
  }
}

/** 只在 URL 是 /reader?novelId=…&chapter=… 且页面确实引用了 apibi 时命中。 */
export function matchReaderPage(pageUrl, html) {
  let u
  try {
    u = new URL(pageUrl)
  } catch {
    return null
  }
  if (!/\/reader\/?$/i.test(u.pathname)) return null
  const novelId = Number(
    u.searchParams.get('novelId') || u.searchParams.get('novelid') || 0,
  )
  if (!(novelId > 0)) return null
  if (!/apibi|data\.js/i.test(String(html))) return null
  const chapter = Number(u.searchParams.get('chapter') || 1)
  return { novelId, chapter: chapter > 0 ? chapter : 1, origin: u.origin }
}

async function getBookList(novelId) {
  const hit = bookListCache.get(novelId)
  if (hit && Date.now() - hit.at < BOOKLIST_TTL_MS) return hit.list
  const data = await apibiGet('booklist', { id: novelId }, 20_000)
  const list = Array.isArray(data?.list)
    ? data.list.map((s) => String(s ?? '').trim()).filter(Boolean)
    : []
  if (!list.length) throw new Error('没有取到章节目录')
  bookListCache.set(novelId, { at: Date.now(), list })
  if (bookListCache.size > 20) {
    const oldest = [...bookListCache.entries()].sort(
      (a, b) => a[1].at - b[1].at,
    )[0]
    if (oldest) bookListCache.delete(oldest[0])
  }
  return list
}

async function getChapter(novelId, chapterId) {
  const key = `${novelId}:${chapterId}`
  const hit = chapterCache.get(key)
  if (hit && Date.now() - hit.at < CHAPTER_TTL_MS) return hit.data
  const data = await apibiGet('chapter', { id: novelId, chapterid: chapterId })
  if (!data || typeof data.txt !== 'string' || data.txt.trim().length < 20) {
    throw new Error('这一章没有正文')
  }
  if (/字数太少|暂不显示|章节不存在|已经完本/.test(data.txt)) {
    throw new Error('这一章没有正文')
  }
  chapterCache.set(key, { at: Date.now(), data })
  if (chapterCache.size > 200) {
    const oldest = [...chapterCache.entries()].sort(
      (a, b) => a[1].at - b[1].at,
    )[0]
    if (oldest) chapterCache.delete(oldest[0])
  }
  return data
}

function normalizeText(raw, bookTitle = '') {
  const lines = String(raw)
    .replace(/\r\n?/g, '\n')
    .replace(/\u00a0/g, ' ')
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)

  // 站点会在每章开头重复书名（如「缚爱（GL）！」），去掉
  if (bookTitle && lines.length > 1) {
    const norm = (s) => s.replace(/[\s！!。.,，、·:：]/g, '')
    const title = norm(bookTitle)
    if (title && norm(lines[0]).startsWith(title)) lines.shift()
  }

  return lines.join('\n').replace(/\n{3,}/g, '\n\n').trim()
}

function isChapterName(text) {
  return /第\s*[零一二三四五六七八九十百千万两\d]+\s*[章节回]/.test(text)
}

/**
 * 读取阅读器页面：返回当前章正文 + 全部章节链接，前端按链接逐章抓。
 * @returns {Promise<{url:string,title:string,text:string,links:{text:string,href:string}[],tocUrl:null}>}
 */
export async function collectReaderNovel(reader, pageUrl) {
  const [listResult, current] = await Promise.allSettled([
    getBookList(reader.novelId),
    getChapter(reader.novelId, reader.chapter),
  ])
  if (current.status !== 'fulfilled') throw current.reason
  const chapter = current.value
  const count = Math.max(0, Number(chapter.cs) || 0)
  const list =
    listResult.status === 'fulfilled' && listResult.value.length
      ? listResult.value
      : Array.from({ length: count }, (_, i) => `第${i + 1}章`)

  const base = new URL(pageUrl)
  const links = list.map((name, i) => {
    const href = new URL(base.href)
    href.searchParams.set('novelId', String(reader.novelId))
    href.searchParams.set('chapter', String(i + 1))
    // 站点章节名带内部计数前缀（如「2第1章」），去掉后只留「第1章」
    const cleanName = name.replace(/^\d+(?=第)/, '')
    const title = isChapterName(cleanName)
      ? cleanName
      : `第${i + 1}章 ${cleanName}`
    return { text: title, href: href.href }
  })

  return {
    url: pageUrl,
    title: String(chapter.title || '').trim(),
    text: normalizeText(chapter.txt, chapter.title),
    links,
    tocUrl: null,
  }
}

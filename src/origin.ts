import type { Canon, SourceChapter, UserSettings } from './types'
import { api } from './api'
import { chatCompletion } from './lib'
import { parseChapters, stripDocArtifacts } from './import'
import { uid } from './lib'

export interface CollectedOrigin {
  chapters: SourceChapter[]
  title: string
  /** 网页原始标题（含「百度百科」等后缀），用于原始资料标题。 */
  pageTitle?: string
  url: string
  /** 百科 / 维基等资料页：只有一页正文，不是小说章节。 */
  singlePage?: boolean
}

export interface OriginMeta {
  title: string
  author: string
  genre: string
  premise: string
}

function parseJson(raw: string): Record<string, unknown> {
  let text = String(raw).trim()
  const fence = text.match(/```(?:json)?\s*([\s\S]*?)```/)
  if (fence) text = fence[1].trim()
  const start = text.indexOf('{')
  const end = text.lastIndexOf('}')
  if (start === -1 || end === -1) throw new Error('模型没有返回 JSON')
  return JSON.parse(text.slice(start, end + 1)) as Record<string, unknown>
}

const str = (v: unknown) => (typeof v === 'string' ? v : '')

/** 上传文件后，根据正文识别书名/作者/类型/前提 */
export async function recognizeManuscript(
  text: string,
  settings: UserSettings,
): Promise<OriginMeta> {
  if (settings.provider === 'demo') {
    return { title: '', author: '', genre: '同人 · 青春', premise: '' }
  }
  const raw = await chatCompletion(settings, [
    {
      role: 'system',
      content: '你是中文小说编辑。只输出合法 JSON，不要解释。',
    },
    {
      role: 'user',
      content: `下面是作者上传的小说正文开头。请识别并输出：
{"title":"书名","author":"作者署名（识别不到就留空）","genre":"类型，如 同人 · 青春","premise":"一句话前提（30—60字）"}
不要编造识别不到的信息。\n\n正文：\n${text.slice(0, 8000)}`,
    },
  ])
  const d = parseJson(raw)
  return {
    title: str(d.title),
    author: str(d.author),
    genre: str(d.genre),
    premise: str(d.premise),
  }
}

const CN_NUM: Record<string, number> = {
  零: 0,
  一: 1,
  二: 2,
  两: 2,
  三: 3,
  四: 4,
  五: 5,
  六: 6,
  七: 7,
  八: 8,
  九: 9,
}

const CN_UNITS: Record<string, number> = { 十: 10, 百: 100, 千: 1000 }

/** 中文数字 → 阿拉伯数字（支持到千万，如 第一千六百一十四章）。 */
function cnNumber(raw: string): number | null {
  const s = raw.trim()
  if (/^\d+$/.test(s)) return Number(s)
  if (!s || !/^[零一二三四五六七八九十百千万两]+$/.test(s)) return null
  let total = 0
  let section = 0
  let num = 0
  for (const ch of s) {
    if (ch in CN_NUM) {
      num = CN_NUM[ch]
    } else if (ch === '万') {
      section = (section + num) * 10000
      total += section
      section = 0
      num = 0
    } else {
      const unit = CN_UNITS[ch]
      if (!unit) return null
      section += (num || 1) * unit
      num = 0
    }
  }
  return total + section + num
}

function chapterNumber(text: string): number | null {
  const m = text.match(/第\s*([零一二三四五六七八九十百千万两\d]+)\s*[章节回]/)
  return m ? cnNumber(m[1]) : null
}

function isChapterText(text: string) {
  return /第\s*[零一二三四五六七八九十百千万两\d]+\s*[章节回]/.test(text)
}

function cleanBookTitle(title: string) {
  let t = String(title || '')
    .replace(/最新章节列表|最新章节目录|章节目录|全文免费阅读|无弹窗|笔趣阁/gi, '')
    .replace(/[_|—\-]\s*(百度百科|维基百科|萌娘百科|搜狗百科).*$/i, '')
    .replace(/\s*[_|—\-]\s*百度百科.*$/i, '')
    .replace(/\s*[_|—\-]\s*维基百科.*$/i, '')
    .replace(/\s*[_|—\-]\s*萌娘百科.*$/i, '')
    .replace(/\s*[_|—\-]\s*搜狗百科.*$/i, '')
    .trim()
  // 百科标题常带「（A-1 Pictures改编的电视动画作品）」这类后缀
  t = t
    .replace(
      /[（(][^）)]{0,60}(?:改编|动画|漫画|电影|电视剧|网络剧|作品)[^）)]{0,30}[）)]\s*$/,
      '',
    )
    .trim()
  return t
    .split(/[_|—\-]/)[0]
    .replace(/\s+/g, ' ')
    .replace(/(?:小说|最新章节|全文阅读)$/, '')
    .trim()
    .slice(0, 60)
}

function dedupeChapterLinks(
  links: { text: string; href: string }[],
): { text: string; href: string }[] {
  const seen = new Set<string>()
  const out: { text: string; href: string }[] = []
  // 目录页顶部常有「最新章节」预览，和正文目录重复；
  // 保留靠后的那条，避免正文顺序被预览块打乱。
  for (let i = links.length - 1; i >= 0; i--) {
    const l = links[i]
    const text = l.text
      .replace(/^最新章节[:：]?\s*/, '')
      .replace(/\s+/g, ' ')
      .trim()
    if (!isChapterText(text)) continue
    const href = l.href.split('#')[0]
    if (seen.has(href)) continue
    seen.add(href)
    out.push({ text, href })
  }
  return out.reverse()
}

/**
 * 章节顺序：默认相信目录页的排列。
 * 书籍详情页的「最近更新」是最新在前，整体递减时才反转。
 * 不按章号重排：分卷/终篇会重新从第 1 章编号，按数字排会把正文打乱。
 */
function orderChapterLinks(list: { text: string; href: string }[]) {
  const nums = list.map((x) => chapterNumber(x.text))
  if (nums.filter((n) => n !== null).length < list.length * 0.6) return list
  let up = 0
  let down = 0
  for (let i = 1; i < nums.length; i++) {
    const a = nums[i - 1]
    const b = nums[i]
    if (a === null || b === null) continue
    if (b > a) up += 1
    else if (b < a) down += 1
  }
  return down > up && down > 0 ? [...list].reverse() : list
}

function deriveTocCandidates(url: string): string[] {
  const out: string[] = []
  try {
    const u = new URL(url)
    const parts = u.pathname.split('/').filter(Boolean)
    if (parts.length >= 2) {
      const last = parts[parts.length - 1]
      if (/\.html?$/i.test(last) || /^\d+$/.test(last)) {
        for (let cut = 1; cut <= 2; cut++) {
          const p = parts.slice(0, parts.length - cut).join('/')
          if (p) out.push(`${u.origin}/${p}/`)
        }
      }
    }
  } catch {
    /* ignore */
  }
  return out
}

function looksLikeTocText(text: string) {
  return !isChapterText(text) && /目录|章节列表|全部章节|返回目录|章节目录/i.test(text)
}

/** 目录候选：先取服务端识别到的完整目录，再用页面里的目录链接与上级路径兜底。 */
function tocCandidates(
  page: { url?: string; tocUrl?: string; links?: { text: string; href: string }[] },
  originalUrl: string,
): string[] {
  const out: string[] = []
  if (page.tocUrl) out.push(page.tocUrl)
  for (const l of page.links || []) {
    if (looksLikeTocText(l.text)) out.push(l.href)
  }
  out.push(...deriveTocCandidates(page.url || originalUrl))
  return [...new Set(out)].filter(
    (u) => u.startsWith('http') && u !== (page.url || originalUrl),
  )
}

/** 章节正文清理：去掉站点广告、重复标题与尾部翻页，避免污染原作参照。 */
function cleanCollectedText(raw: string, title: string) {
  let text = stripDocArtifacts(String(raw).replace(/\r\n?/g, '\n'))
  const lines = text.split('\n')
  const firstLine = lines.find((l) => l.trim())?.trim() || ''
  if (firstLine && title) {
    const a = firstLine.replace(/\s+/g, '').slice(0, 60)
    const b = title.replace(/\s+/g, '').slice(0, 60)
    if (a === b) text = text.slice(text.indexOf(firstLine) + firstLine.length)
  }
  text = text.replace(
    /\n[^\n]{0,40}(?:上一章|下一章|返回目录|章节目录|加入书签|投推荐票|章节报错)[^\n]{0,40}\s*$/,
    '',
  )
  return text.replace(/\n{3,}/g, '\n\n').trim()
}

/** 百科 / 维基 / 萌娘百科等资料页：应作为「原作资料」而不是小说章节。 */
function isReferencePage(title: string, pageUrl: string) {
  let host = ''
  try {
    host = new URL(pageUrl).hostname
  } catch {
    /* ignore */
  }
  return (
    /(^|\.)(baike\.baidu\.com|wikipedia\.org|baike\.sogou\.com|baike\.so\.com|moegirl\.org|wiki\.|.*\.wiki)$/i.test(
      host,
    ) || /百科|维基|Wiki|萌娘/i.test(String(title || ''))
  )
}

function singlePageResult(first: {
  title?: string
  text?: string
  url?: string
}, fallbackUrl: string): CollectedOrigin | null {
  const text = cleanCollectedText(first.text || '', first.title || '')
  if (text.replace(/\s/g, '').length < 120) return null
  return {
    chapters: [
      {
        chapter: 1,
        title: cleanBookTitle(first.title || '') || '原作资料',
        text,
      },
    ],
    title: cleanBookTitle(first.title || ''),
    pageTitle: first.title || '',
    url: first.url || fallbackUrl,
    singlePage: true,
  }
}

/** 按网址抓取：自动从章节页/详情页找到完整目录，抓取全部章节；失败则按正文切分 */
export async function collectFromUrl(
  url: string,
  onProgress?: (done: number, total: number) => void,
): Promise<CollectedOrigin> {
  const first = await api.collectUrl(url)
  // 百科 / 维基等资料页先直接收成单页资料，避免把「词条目录」误当小说目录。
  if (isReferencePage(first.title || '', first.url || url)) {
    const single = singlePageResult(first, url)
    if (single) return single
  }
  let tocPage = first
  let links = dedupeChapterLinks(first.links || [])
  const tried = new Set<string>()

  // 抓一个候选目录；只有章节更多时才替换，避免把完整目录换成“最近更新”。
  const tryToc = async (candidate?: string) => {
    if (!candidate || tried.has(candidate)) return
    tried.add(candidate)
    const current = tocPage.url || url
    if (candidate === current) return
    try {
      const page = await api.collectUrl(candidate, current)
      const found = dedupeChapterLinks(page.links || [])
      if (found.length > links.length) {
        tocPage = page
        links = found
      }
    } catch {
      /* 试下一个候选 */
    }
  }

  // 1) 书籍详情页往往只列最近十几章，服务端会给出「全部章节 / 完整目录」入口。
  await tryToc(first.tocUrl)

  // 2) 仍然没有目录：用页面里的「目录」链接、上级路径继续找。
  if (links.length < 2) {
    for (const candidate of tocCandidates(first, url)) {
      await tryToc(candidate)
      if (links.length >= 2) break
    }
  }

  if (!links.length) {
    if (isReferencePage(first.title || '', first.url || url)) {
      const single = singlePageResult(first, url)
      if (single) return single
    }
    const fallback = parseChapters(first.text || '')
    if (!fallback.length) {
      const single = singlePageResult(first, url)
      if (single) return single
      throw new Error(
        '这个网址没有识别到章节或正文。可以直接粘贴书籍详情页、目录页或任意章节页（含「全部章节 / 目录」）；如果页面正文由 JavaScript 动态加载，请换一个镜像站点，或下载成 EPUB/TXT 后上传。',
      )
    }
    return {
      chapters: fallback.map((c, i) => ({ ...c, chapter: i + 1 })),
      title: cleanBookTitle(first.title || ''),
      pageTitle: first.title || '',
      url: first.url || url,
      singlePage: false,
    }
  }

  const sorted = orderChapterLinks(links).slice(0, 1200)
  const results: (SourceChapter | null)[] = new Array(sorted.length).fill(null)
  let done = 0
  const concurrency = 4
  const worker = async (offset: number) => {
    for (let i = offset; i < sorted.length; i += concurrency) {
      const item = sorted[i]
      let sub: { text: string } | null = null
      for (let attempt = 0; attempt < 2 && !sub; attempt++) {
        try {
          sub = await api.collectUrl(item.href, tocPage.url || url)
        } catch {
          if (attempt === 0) await new Promise((r) => setTimeout(r, 400))
        }
      }
      if (sub) {
        const text = cleanCollectedText(sub.text || '', item.text)
        if (text.replace(/\s/g, '').length >= 80) {
          results[i] = {
            chapter: i + 1,
            title: item.text.slice(0, 60) || `第 ${i + 1} 章`,
            text,
          }
        }
      }
      done += 1
      onProgress?.(done, sorted.length)
    }
  }
  await Promise.all(
    Array.from({ length: concurrency }, (_, i) => worker(i)),
  )

  const chapters = results
    .filter((c): c is SourceChapter => Boolean(c))
    .map((c, i) => ({ ...c, chapter: i + 1 }))
  if (chapters.length < 1) {
    const single = singlePageResult(first, url)
    if (single) return single
    throw new Error(
      '目录识别到了，但正文抓取失败：可能被防盗链/浏览器验证拦截，或正文由 JavaScript 动态加载。请换一个能直接看到正文的镜像站点，或下载成 EPUB/TXT 后上传。',
    )
  }
  return {
    chapters,
    title: cleanBookTitle(tocPage.title || first.title || ''),
    pageTitle: tocPage.title || first.title || '',
    url: tocPage.url || first.url || url,
    singlePage: false,
  }
}

/** 依据「原作名 + 原作者」让 AI 整理原作档案（非原文，模型知识） */
export async function collectOriginByAI(
  title: string,
  author: string,
  settings: UserSettings,
): Promise<{ synopsis: string; entries: Canon['entries'] }> {
  if (settings.provider === 'demo') {
    throw new Error('当前是演示模式，请先在设置接入 API Key')
  }
  const raw = await chatCompletion(settings, [
    {
      role: 'system',
      content:
        '你是中文作品资料编辑。只依据你确知的公开信息整理，不确定的不要写。只输出合法 JSON。',
    },
    {
      role: 'user',
      content: `请整理《${title}》（作者：${author}）的原作资料，供同人续写核对。只输出 JSON：
{"synopsis":"200—300字故事梗概（只写你确知的）","entries":[{"title":"条目","category":"角色|剧情|时间线|音乐|主题|差异","content":"80—150字，事实前置","source":"模型知识，请核对"}]}
entries 6—8 条，覆盖主要角色、关键剧情节点、结局、主题。不要编造。如果无法确认这部作品，synopsis 写「无法确认该作品」，entries 返回空数组。`,
    },
  ])
  const d = parseJson(raw)
  const arr = Array.isArray(d.entries) ? d.entries : []
  const entries = arr
    .map((x) => x as Record<string, unknown>)
    .map((x) => ({
      id: uid(),
      title: str(x.title),
      category: str(x.category) || '设定',
      content: str(x.content),
      source: str(x.source) || '模型知识，请核对',
    }))
    .filter((x) => x.title && x.content)
    .slice(0, 10)
  return { synopsis: str(d.synopsis), entries }
}

/** 从抓取到的原作正文里提取档案条目（避免把整本原文塞进上下文） */
export async function collectOriginFromText(
  text: string,
  title: string,
  author: string,
  settings: UserSettings,
): Promise<Canon['entries']> {
  if (settings.provider === 'demo') return []
  const raw = await chatCompletion(settings, [
    {
      role: 'system',
      content: '你是中文作品资料编辑。只依据给定原文提取，不编造。只输出合法 JSON。',
    },
    {
      role: 'user',
      content: `下面抓到的是《${title}》（作者：${author}）的原文片段。请提取 6—8 条「原作参照」条目，供同人续写核对。只输出 JSON：
[{"title":"条目","category":"角色|剧情|时间线|音乐|主题|差异","content":"80—150字，事实前置","source":"原文整理"}]
只写原文里出现的内容。\n\n原文：\n${text.slice(0, 30000)}`,
    },
  ])
  const d = parseJson(raw)
  const arr = Array.isArray(d.entries) ? d.entries : Array.isArray(d) ? d : []
  return (arr as Record<string, unknown>[])
    .map((x) => ({
      id: uid(),
      title: str(x.title),
      category: str(x.category) || '设定',
      content: str(x.content),
      source: str(x.source) || '原文整理',
    }))
    .filter((x) => x.title && x.content)
    .slice(0, 10)
}

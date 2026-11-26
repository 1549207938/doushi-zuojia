/**
 * 通用网页正文抽取（不依赖 DOM 库）。
 *
 * 目标：从各小说站（笔趣阁系、各类镜像站）的章节页里取出正文，
 * 而不是把导航、广告、推荐列表一起塞进原文。
 *
 * 做法：
 * 1. 去掉脚本/样式/隐藏节点；
 * 2. 找 id/class 命中正文关键词的块，按标签层级配对（支持嵌套 div）；
 * 3. 按中文字数、噪声词、链接密度挑最像正文的块；
 * 4. 清理站点固定文案（“一秒记住…”“最新网址…”“上一章 下一章”等）。
 *
 * 只做通用 HTML 解析，不针对某个域名硬编码，也不绕过登录/付费墙。
 */

const NAMED_ENTITIES = {
  nbsp: ' ',
  ensp: '\u2002',
  emsp: '\u2003',
  thinsp: '\u2009',
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  ldquo: '\u201c',
  rdquo: '\u201d',
  lsquo: '\u2018',
  rsquo: '\u2019',
  hellip: '\u2026',
  mdash: '\u2014',
  ndash: '\u2013',
  middot: '\u00b7',
  bull: '\u00b7',
  copy: '\u00a9',
  reg: '\u00ae',
  times: '\u00d7',
  divide: '\u00f7',
  deg: '\u00b0',
  plusmn: '\u00b1',
  frac12: '\u00bd',
  le: '\u2264',
  ge: '\u2265',
  ne: '\u2260',
  rarr: '\u2192',
  larr: '\u2190',
  uarr: '\u2191',
  darr: '\u2193',
  laquo: '\u00ab',
  raquo: '\u00bb',
  zwnj: '',
  zwj: '',
  shy: '',
}

export function decodeEntities(input) {
  return String(input).replace(/&(#x?[0-9a-f]+|[a-z][a-z0-9]*);/gi, (all, name) => {
    if (name[0] === '#') {
      const hex = name[1] === 'x' || name[1] === 'X'
      const code = Number.parseInt(hex ? name.slice(2) : name.slice(1), hex ? 16 : 10)
      if (Number.isFinite(code) && code > 0 && code <= 0x10ffff) {
        try {
          return String.fromCodePoint(code)
        } catch {
          return all
        }
      }
      return all
    }
    const v = NAMED_ENTITIES[name.toLowerCase()]
    return v === undefined ? all : v
  })
}

/** HTML → 纯文本：块级标签换行，行内标签变空格，实体解码。 */
export function htmlToText(html) {
  const text = String(html)
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|h[1-6]|tr|section|article|blockquote|pre|figcaption)>/gi, '\n')
    .replace(/<(p|div|li|h[1-6]|tr|section|article|blockquote|pre)\b[^>]*>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
  return decodeEntities(text)
}

const CHROME_TOKENS =
  /首页|登录|注册|书架|排行榜|分类|全部小说|最新章节|推荐|投票|月票|打赏|作者专区|手机版|客户端|返回顶部/

const NOISE_LINE_RES = [
  /^一?秒记住.*$/,
  /^记住本站.*$/,
  /^最新网址\s*[:：].*$/i,
  /^最新域名\s*[:：].*$/i,
  /^本站(?:域名|网址|地址)\s*[:：].*$/,
  /^手机用户请.*$/,
  /^请记住本站.*$/,
  /^笔趣阁[^\n]{0,40}$/,
  /^[^，。！？；]{0,40}笔趣阁[^，。！？；]{0,24}$/,
  /^(?:https?:\/\/)?(?:www\.)?[a-z0-9-]+(?:\.[a-z0-9-]+){1,3}(?:\/\S*)?$/i,
  /^(?:上一章|下一章|目录|返回目录|章节目录|加入书签|投推荐票|推荐票|月票|打赏|章节报错|章节内容举报|返回列表|关灯|护眼|字体|字号|背景色?|阅读设置|返回顶部)$/,
  /^上一章\s*[:：]?\s*下一章.*$/,
  /^(?:上一章|下一章|目录|返回目录|加入书签|投推荐票|章节报错|关灯|字号)(?:[\s|·/、]+(?:上一章|下一章|目录|返回目录|加入书签|投推荐票|章节报错|关灯|字号))+$/,
  /^温馨提示\s*[:：].*$/,
]

const TAIL_CHROME_RE =
  /^(?:上一章|下一章|目录|返回目录|章节目录|加入书签|投推荐票|章节报错|猜你喜欢|相关推荐|热门推荐|推荐阅读|本书推荐|更多推荐|最新网址|最新域名|手机用户请|笔趣阁)[:：\s]/

function isNoiseLine(line) {
  // 长句几乎都是正文，避免误删正文里提到站点名的句子
  if (line.length > 120) return false
  return NOISE_LINE_RES.some((re) => re.test(line))
}

/** 清理章节文本：去站点固定文案、压空行、去首尾推荐/翻页尾巴。 */
export function cleanChapterText(raw, title = '') {
  const lines = String(raw)
    .replace(/\r\n?/g, '\n')
    .replace(/\u00a0|\u3000/g, ' ')
    .split('\n')
    .map((line) => line.replace(/[ \t]+/g, ' ').trim())

  const out = []
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    if (!line) {
      if (out.length && out[out.length - 1] !== '') out.push('')
      continue
    }
    if (isNoiseLine(line)) continue
    // 正文里第一次出现翻页/推荐尾巴时截断，保留前面的正文
    if (out.length >= 4 && line.length <= 60 && TAIL_CHROME_RE.test(line)) break
    out.push(line)
  }

  while (out.length && out[0] === '') out.shift()
  while (out.length && out[out.length - 1] === '') out.pop()

  // 有些站点会在正文开头重复一遍标题
  const t = String(title || '').trim()
  if (t && out.length > 1 && out[0].replace(/\s+/g, '') === t.replace(/\s+/g, '')) {
    out.shift()
  }

  return out.join('\n').replace(/\n{3,}/g, '\n\n').trim()
}

export function countCjk(text) {
  const m = String(text).match(/[\u3400-\u9fff]/g)
  return m ? m.length : 0
}

function stripHidden(html) {
  return String(html)
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
    .replace(/<(?:nav|aside|footer|form|iframe|svg|canvas|template)\b[^>]*>[\s\S]*?<\/(?:nav|aside|footer|form|iframe|svg|canvas|template)>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
}

/** 从 from 位置开始，找到与已打开标签同名的闭合标签，返回其起始下标（找不到返回 -1）。 */
function findCloseTag(html, from, tagName) {
  const re = new RegExp(`<(/?)${tagName}\\b[^>]*>`, 'gi')
  re.lastIndex = from
  let depth = 1
  let m
  while ((m = re.exec(html))) {
    if (m[1]) {
      depth -= 1
      if (depth === 0) return m.index
    } else if (!/\/\s*>$/.test(m[0])) {
      depth += 1
    }
  }
  return -1
}

const STRONG_BOX_RE =
  /(?:id|class)\s*=\s*(['"])[^'"]*(?:chaptercontent|chapter-content|chapter_content|read-content|read_content|article-content|article_content|booktext|booktxt|zhengwen|neirong|content|chapter|read|txt)[^'"]*\1/i

function looksLikeContentBox(attrs) {
  return STRONG_BOX_RE.test(attrs)
}

function cjkInLinks(html) {
  let n = 0
  const re = /<a\b[^>]*>([\s\S]*?)<\/a>/gi
  let m
  while ((m = re.exec(html))) n += countCjk(htmlToText(m[1]))
  return n
}

function chromeHits(text) {
  const hits = String(text).match(new RegExp(CHROME_TOKENS.source, 'g'))
  return hits ? hits.length : 0
}

export function extractHeadline(html) {
  const h1 = String(html).match(/<h1\b[^>]*>([\s\S]*?)<\/h1>/i)
  if (h1) {
    const text = htmlToText(h1[1]).replace(/\s+/g, ' ').trim()
    if (text && text.length <= 100) return text
  }
  const title = String(html).match(/<title\b[^>]*>([\s\S]*?)<\/title>/i)
  if (title) {
    const text = htmlToText(title[1]).replace(/\s+/g, ' ').trim()
    if (text && text.length <= 160) return text
  }
  return ''
}

/**
 * 抽取正文。
 * @returns {{ title: string, text: string, score: number } | null}
 */
export function extractArticle(html) {
  const source = stripHidden(html)
  const title = extractHeadline(source)

  const candidates = []
  const openRe = /<(div|article|section|main)\b([^>]*)>/gi
  let m
  while ((m = openRe.exec(source))) {
    if (candidates.length > 120) break
    const attrs = m[2] || ''
    if (!looksLikeContentBox(attrs)) continue
    const innerStart = openRe.lastIndex
    const end = findCloseTag(source, innerStart, m[1])
    if (end <= innerStart) continue
    const inner = source.slice(innerStart, end)
    if (inner.length > 900_000) continue
    const text = cleanChapterText(htmlToText(inner), '')
    const cjk = countCjk(text)
    if (cjk < 120) continue
    const linkCjk = cjkInLinks(inner)
    const density = linkCjk / Math.max(cjk, 1)
    const strong =
      /chaptercontent|chapter-content|read-content|article-content|booktext|booktxt|zhengwen|neirong/i.test(attrs)
    candidates.push({
      text,
      cjk,
      score:
        cjk -
        chromeHits(text) * 40 -
        density * cjk * 2 +
        (strong ? 400 : 0),
    })
  }

  if (!candidates.length) return null

  candidates.sort((a, b) => b.score - a.score)
  const best = candidates[0]
  const maxCjk = Math.max(...candidates.map((c) => c.cjk))
  // 正文通常不短于同页最大候选块的 60%；过短的块多是侧边栏/摘要
  if (best.cjk < Math.min(400, maxCjk * 0.6)) return null
  return { title, text: best.text, score: best.score }
}

function sameSite(a, b) {
  const strip = (h) => String(h).toLowerCase().replace(/^(?:www|m|wap)\./, '')
  const ha = strip(a)
  const hb = strip(b)
  return ha === hb || ha.endsWith('.' + hb) || hb.endsWith('.' + ha)
}

const TOC_TEXT_RE = /目录|章节列表|全部章|完整章|所有章|查看全部章/
const TOC_STRONG_RE = /全部章节|全部章节目录|完整目录|完整章节|所有章节|查看全部章节|查看完整章节/
// 章节正文链接长得像 /chapter/12/34.html、/book/12/34.html；不能当目录入口
const CHAPTER_LINK_RE = /\/chapter\/|\/read\/|\/book\/\d+\/\d+\.html?$/i

/**
 * 找“全部章节 / 完整目录”入口。
 * 只在同站链接里找，避免把首页的“全部小说”或广告当成目录。
 */
export function findTocUrl(html, baseUrl) {
  let base
  try {
    base = new URL(baseUrl)
  } catch {
    return null
  }
  const source = String(html)
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
  const re = /<a\b[^>]*href\s*=\s*["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi
  let fallback = null
  let m
  while ((m = re.exec(source))) {
    const text = htmlToText(m[2]).replace(/\s+/g, ' ').trim()
    if (!text || text.length > 18) continue
    if (!TOC_TEXT_RE.test(text)) continue
    // 目录标签是短词组；带标点的多是章节标题/公告
    if (/[，。！？、；：,!?]/.test(text)) continue
    if (/上一章|下一章|首页|书架|排行/.test(text)) continue
    let href
    try {
      href = new URL(m[1], base)
    } catch {
      continue
    }
    if (!/^https?:$/.test(href.protocol)) continue
    if (!sameSite(href.hostname, base.hostname)) continue
    if (CHAPTER_LINK_RE.test(href.pathname)) continue
    if (href.href.split('#')[0] === base.href.split('#')[0]) continue
    if (TOC_STRONG_RE.test(text)) return href.href
    if (!fallback) fallback = href.href
  }
  return fallback
}

const CHAPTER_TEXT_RE = /第\s*[一二三四五六七八九十百零\d]+\s*[章节回]|章节|Chapter|目录/i

/**
 * 从页面里提取章节链接。
 * 同一个 href 在目录页可能出现在「最新章节」预览和正文目录两处，
 * 保留靠后的那条，否则正文会从最新一章/大结局开始。
 */
export function extractChapterLinks(html, baseUrl, limit = 4000) {
  let base
  try {
    base = new URL(baseUrl)
  } catch {
    return []
  }
  const source = String(html)
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
  const re = /<a\b[^>]*href\s*=\s*["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi
  const candidates = []
  let m
  while ((m = re.exec(source)) && candidates.length < limit) {
    const text = htmlToText(m[2]).replace(/\s+/g, ' ').trim()
    if (!text || text.length > 60) continue
    if (!CHAPTER_TEXT_RE.test(text)) continue
    let href
    try {
      href = new URL(m[1], base)
    } catch {
      continue
    }
    if (!/^https?:$/.test(href.protocol)) continue
    if (!sameSite(href.hostname, base.hostname)) continue
    candidates.push({ text, href: href.href })
  }
  const links = []
  const seen = new Set()
  for (let i = candidates.length - 1; i >= 0; i--) {
    const item = candidates[i]
    const href = item.href.split('#')[0]
    if (seen.has(href)) continue
    seen.add(href)
    links.push({ text: item.text, href })
  }
  return links.reverse()
}

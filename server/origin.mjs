/**
 * 原作公开资料收集（免 API Key）。
 *
 * 免 Key 数据源（按顺序尝试，命中即返回）：
 * 1. 晋江文学城：中文网文 / 小说（GBK 页面）
 * 2. 豆瓣：电影 / 剧集 / 图书（中文简介、演职员、出版信息）
 * 3. AniList：动画 / 漫画（兜底；英文简介会标注）
 *
 * 生成可核对的「角色 / 剧情 / 设定 / 时间线 / 主题」条目；
 * 不需要用户配置模型 Key，也不会把请求发到第三方模型。
 * 付费/VIP 章节不绕过，需用户使用自己的备份或授权文件。
 */

import iconv from 'iconv-lite'

const DEFAULT_ENDPOINT = 'https://graphql.anilist.co'
const CACHE_TTL_MS = 10 * 60 * 1000
const cache = new Map()

const MEDIA_FIELDS = `
  id
  title { romaji native english }
  synonyms
  description(asHtml: false)
  format
  status
  startDate { year month day }
  endDate { year month day }
  episodes
  chapters
  volumes
  genres
  tags { name rank isMediaSpoiler }
  averageScore
  siteUrl
  studios(isMain: true) { nodes { name } }
  staff(perPage: 25, sort: [RELEVANCE]) {
    edges { role node { name { full native } } }
  }
  characters(perPage: 10, sort: [ROLE, RELEVANCE]) {
    edges { role node { name { full native alternative } } }
  }
`

function mediaQuery(type) {
  return `query ($search: String) { Media(search: $search, type: ${type}) { ${MEDIA_FIELDS} } }`
}

const FORMAT_CN = {
  TV: '电视动画',
  TV_SHORT: '短篇电视动画',
  MOVIE: '剧场版动画',
  SPECIAL: '特别篇',
  OVA: 'OVA',
  ONA: '网络动画',
  MUSIC: '音乐短片',
  MANGA: '漫画',
  NOVEL: '小说',
  ONE_SHOT: '单篇漫画',
}

const STATUS_CN = {
  FINISHED: '已完结',
  RELEASING: '连载中',
  NOT_YET_RELEASED: '未开播',
  CANCELLED: '已取消',
  HIATUS: '休载',
}

const GENRE_CN = {
  Action: '动作',
  Adventure: '冒险',
  Comedy: '喜剧',
  Drama: '剧情',
  Ecchi: '擦边',
  Fantasy: '奇幻',
  Horror: '恐怖',
  'Mahou Shoujo': '魔法少女',
  Mecha: '机甲',
  Music: '音乐',
  Mystery: '悬疑',
  Psychological: '心理',
  Romance: '恋爱',
  'Sci-Fi': '科幻',
  'Slice of Life': '日常',
  Sports: '运动',
  Supernatural: '超自然',
  Thriller: '惊悚',
}

const TAG_CN = {
  'Classical Music': '古典音乐',
  Tragedy: '悲剧',
  'Coming of Age': '成长',
  Disability: '残障',
  Rehabilitation: '康复',
  'Love Triangle': '三角恋',
  'Female Protagonist': '女性主角',
  'Male Protagonist': '男性主角',
  'Primarily Teen Cast': '青少年群像',
  School: '校园',
  Shounen: '少年向',
  'Time Skip': '时间跳跃',
  'Unrequited Love': '单恋',
  'Band': '乐队',
  'Musical Theater': '音乐剧',
  'Primarily Adult Cast': '成人群像',
  'Memory Manipulation': '记忆操纵',
}

function httpError(message, status = 502) {
  const err = new Error(message)
  err.status = status
  return err
}

function pad(n) {
  return String(n).padStart(2, '0')
}

function fmtDate(d) {
  if (!d || !d.year) return ''
  if (!d.month) return String(d.year)
  if (!d.day) return `${d.year}-${pad(d.month)}`
  return `${d.year}-${pad(d.month)}-${pad(d.day)}`
}

function cleanText(raw) {
  return String(raw || '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/\(Source:[^)]*\)/gi, '')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

function personLabel(name) {
  if (!name) return ''
  const native = String(name.native || '').trim()
  const full = String(name.full || '').trim()
  if (native && full && native !== full) return `${native}（${full}）`
  return native || full
}

function pickStaff(staff, pattern) {
  const edges = staff?.edges || []
  const hit = edges.find((e) => pattern.test(String(e.role || '')))
  return hit ? personLabel(hit.node?.name) : ''
}

function displayTitle(media, keyword) {
  const title = media?.title || {}
  const synonyms = Array.isArray(media?.synonyms) ? media.synonyms : []
  const hasKana = (s) => /[\u3040-\u30ff]/.test(s)
  const isChinese = (s) => /[\u4e00-\u9fff]/.test(s) && !hasKana(s)
  const cn = synonyms.find((s) => typeof s === 'string' && isChinese(s))
  if (cn) return cn
  if (isChinese(keyword)) return keyword
  return title.native || title.romaji || title.english || keyword
}

function buildEntries(media, kind, keyword = '') {
  const title = media.title || {}
  const display = displayTitle(media, keyword)
  const creator = pickStaff(
    media.staff,
    /^original creator$|^original story$|^story & art$|^story$|^author$/i,
  )
  const director = pickStaff(media.staff, /^director$/i)
  const series = pickStaff(media.staff, /series composition|^script$/i)
  const music = pickStaff(media.staff, /^music$/i)
  const studio = (media.studios?.nodes || [])
    .map((n) => n?.name)
    .filter(Boolean)
    .join('、')

  const start = fmtDate(media.startDate)
  const end = fmtDate(media.endDate)
  const format = FORMAT_CN[media.format] || media.format || ''
  const status = STATUS_CN[media.status] || media.status || ''
  const episodes = Number.isFinite(media.episodes) ? `${media.episodes} 集` : ''
  const chapters = Number.isFinite(media.chapters) ? `${media.chapters} 话` : ''

  const bits = []
  if (format) bits.push(format)
  if (start) bits.push(`${start}${end ? ` — ${end}` : ''}`)
  if (episodes) bits.push(`全 ${episodes}`)
  else if (chapters) bits.push(`全 ${chapters}`)
  if (status) bits.push(status)

  const summary = `《${display}》${bits.length ? bits.join('，') : ''}。${
    creator ? `原作：${creator}。` : ''
  }${studio ? `制作：${studio}。` : ''}`

  const entries = []
  const desc = cleanText(media.description)
  entries.push({
    title: '作品概要与剧情',
    category: '剧情',
    content: `${summary}${desc ? `\n\nAniList 英文简介：${desc.slice(0, 900)}` : ''}`,
    source: 'AniList 公开资料（免 Key）',
  })

  const characters = (media.characters?.edges || []).slice(0, 8)
  if (characters.length) {
    const lines = characters.map((edge) => {
      const n = edge.node?.name || {}
      const native = String(n.native || '').trim()
      const full = String(n.full || '').trim()
      const name = native || full
      const alt = full && full !== name ? ` / ${full}` : ''
      const role = edge.role === 'MAIN' ? '主角' : edge.role === 'SUPPORTING' ? '配角' : '其他'
      return `· ${name}${alt}（${role}）`
    })
    entries.push({
      title: '主要角色',
      category: '角色',
      content: lines.join('\n'),
      source: 'AniList 公开资料（免 Key）',
    })
  }

  const staffLines = []
  if (creator) staffLines.push(`原作：${creator}`)
  if (director) staffLines.push(`导演：${director}`)
  if (series) staffLines.push(`系列构成：${series}`)
  if (music) staffLines.push(`音乐：${music}`)
  if (studio) staffLines.push(`动画制作：${studio}`)
  if (staffLines.length) {
    entries.push({
      title: '制作与作者',
      category: '设定',
      content: `${staffLines.join('；')}。`,
      source: 'AniList 公开资料（免 Key）',
    })
  }

  const timeline = []
  if (start) timeline.push(`开始：${start}`)
  if (end) timeline.push(`结束：${end}`)
  if (episodes) timeline.push(`集数：${episodes}`)
  if (chapters) timeline.push(`话数：${chapters}`)
  if (Number.isFinite(media.volumes)) timeline.push(`卷数：${media.volumes} 卷`)
  if (status) timeline.push(`状态：${status}`)
  if (timeline.length) {
    entries.push({
      title: '时间线与体量',
      category: '时间线',
      content: timeline.join('；') + '。',
      source: 'AniList 公开资料（免 Key）',
    })
  }

  const genres = (media.genres || []).map((g) => GENRE_CN[g] || g)
  const tags = (media.tags || [])
    .slice()
    .sort((a, b) => (b.rank || 0) - (a.rank || 0))
    .slice(0, 8)
    .map((t) => TAG_CN[t.name] || t.name)
  const themeBits = []
  if (genres.length) themeBits.push(`类型：${genres.join('、')}`)
  if (tags.length) themeBits.push(`主题标签：${tags.join('、')}`)
  if (themeBits.length) {
    entries.push({
      title: '类型与主题',
      category: '主题',
      content: themeBits.join('。') + '。',
      source: 'AniList 公开资料（免 Key）',
    })
  }

  return {
    entries,
    creator,
    summary,
    display,
    title,
    kind,
  }
}

async function fetchMedia(keyword) {
  const endpoint = process.env.ANILIST_URL || DEFAULT_ENDPOINT
  for (const type of ['ANIME', 'MANGA']) {
    let res
    try {
      res = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          'User-Agent': 'april-writing/0.2 (origin-info; local)',
        },
        body: JSON.stringify({
          query: mediaQuery(type),
          variables: { search: keyword },
        }),
        signal: AbortSignal.timeout(12_000),
      })
    } catch (err) {
      const timeout = err?.name === 'TimeoutError' || err?.name === 'AbortError'
      throw httpError(
        timeout
          ? '连接 AniList 超时。可以改用「提供网址收集原文」或上传文件。'
          : '无法连接 AniList（网络/代理限制）。可以改用「提供网址收集原文」或上传文件。',
      )
    }
    if (!res.ok) {
      throw httpError(`公开资料库返回 HTTP ${res.status}，请稍后重试。`)
    }
    let json
    try {
      json = await res.json()
    } catch {
      throw httpError('公开资料库返回了无法解析的内容。')
    }
    if (Array.isArray(json?.errors) && json.errors.length) {
      throw httpError(`公开资料库查询失败：${json.errors[0]?.message || '未知错误'}`)
    }
    const media = json?.data?.Media
    if (media) return { media, kind: type === 'ANIME' ? 'anime' : 'manga' }
  }
  return null
}

const UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36'

function normalizeTitle(value) {
  return String(value || '')
    .replace(/[《》]/g, '')
    .replace(/[（(][^）)]*[）)]/g, '')
    .replace(/[\s·:：\-—_，,。.!！?？'"“”‘’]/g, '')
    .toLowerCase()
}

function titleMatches(candidate, target) {
  const a = normalizeTitle(candidate)
  const b = normalizeTitle(target)
  if (!a || !b) return false
  return a === b || a.startsWith(b) || b.startsWith(a) || a.includes(b) || b.includes(a)
}

function authorMatches(candidate, target) {
  const a = normalizeTitle(candidate)
  const b = normalizeTitle(target)
  if (!a || !b) return false
  return a.includes(b) || b.includes(a)
}

function gbkPercent(value) {
  return [...iconv.encode(String(value), 'gbk')]
    .map((b) => `%${b.toString(16).padStart(2, '0')}`)
    .join('')
}

/* ------------------------------------------------------------------ */
/* 晋江文学城：中文网文 / 小说                                          */
/* ------------------------------------------------------------------ */

async function fetchJinjiangHtml(url) {
  let res
  try {
    res = await fetch(url, {
      headers: {
        'User-Agent': UA,
        Accept: 'text/html,application/xhtml+xml',
        Referer: 'https://www.jjwxc.net/',
      },
      redirect: 'follow',
      signal: AbortSignal.timeout(10_000),
    })
  } catch (err) {
    const timeout = err?.name === 'TimeoutError' || err?.name === 'AbortError'
    throw httpError(timeout ? '连接晋江超时' : '无法连接晋江')
  }
  if (!res.ok) throw httpError(`晋江返回 HTTP ${res.status}`)
  const buf = Buffer.from(await res.arrayBuffer())
  return iconv.decode(buf, 'gb18030')
}

function parseJinjiangResults(html) {
  const out = []
  const seen = new Set()
  const re =
    /<a[^>]+href="(?:https?:)?\/\/www\.jjwxc\.net\/onebook\.php\?novelid=(\d+)"[^>]*>([\s\S]*?)<\/a>/gi
  let m
  while ((m = re.exec(html))) {
    const id = m[1]
    if (seen.has(id)) continue
    seen.add(id)
    const tail = html.slice(m.index, m.index + 3000)
    const am = tail.match(/oneauthor\.php\?authorid=\d+"[^>]*>([\s\S]*?)<\/a>/i)
    out.push({
      id,
      title: cleanText(m[2]),
      author: am ? cleanText(am[1]) : '',
    })
  }
  return out
}

function pickJinjiang(list, title, author) {
  const scored = []
  for (const item of list) {
    if (!titleMatches(item.title, title)) continue
    let score = normalizeTitle(item.title) === normalizeTitle(title) ? 10 : 5
    if (author && item.author) {
      score += authorMatches(item.author, author) ? 8 : -4
    }
    scored.push({ ...item, score })
  }
  scored.sort((a, b) => b.score - a.score)
  return scored[0] || null
}

async function searchJinjiang(keyword, type) {
  const html = await fetchJinjiangHtml(
    `https://www.jjwxc.net/search.php?kw=${gbkPercent(keyword)}&t=${type}`,
  )
  return parseJinjiangResults(html)
}

function parseJinjiangBook(html, id, keyword) {
  const titleM = html.match(/<title>《([^》]+)》([^_<]+)_晋江文学城/i)
  const metaDesc =
    (html.match(/<meta[^>]+name="Description"[^>]+content="([^"]*)"/i) || [])[1] || ''
  const title = titleM ? cleanText(titleM[1]) : keyword
  const author = titleM ? cleanText(titleM[2]) : ''
  const introM = html.match(/<div[^>]+id="novelintro"[^>]*>([\s\S]*?)<\/div>/i)
  const intro = introM ? cleanText(introM[1]) : ''
  const text = cleanText(html)

  const field = (label, max = 80) => {
    const m = text.match(new RegExp(`${label}[：:]\\s*([^\\s]{1,${max}})`))
    return m ? m[1].trim() : ''
  }
  // 晋江把主角/配角放在 meta Description 里，正文里不一定有这行
  const castText = metaDesc || text
  const mainCast =
    (castText.match(/主角：\s*([^┃|]+)/) || [])[1]?.trim() || ''
  const supportCast =
    (castText.match(/配角：\s*([^┃|]+)/) || [])[1]?.trim() || ''
  const others = (castText.match(/其它：\s*([^┃|]+)/) || [])[1]?.trim() || ''
  const latest =
    (metaDesc.match(/最新更新[:：]\s*([0-9-]+\s+[0-9:]+)/) || [])[1] || ''
  const score = (metaDesc.match(/作品积分[:：]\s*([0-9]+)/) || [])[1] || ''

  const tags = []
  const tagIndex = html.indexOf('内容标签')
  if (tagIndex >= 0) {
    const section = html.slice(tagIndex, tagIndex + 2200)
    for (const m of section.matchAll(/<a[^>]*>([\s\S]*?)<\/a>/gi)) {
      const t = cleanText(m[1])
      if (t && !tags.includes(t)) tags.push(t)
    }
  }

  const type = field('文章类型')
  const viewpoint = field('作品视角')
  const series = field('所属系列', 120)
  const progress = field('文章进度')
  const words = field('全文字数')
  const sign = field('签约状态')

  const entries = []
  entries.push({
    title: '文案与剧情',
    category: '剧情',
    content:
      intro ||
      metaDesc ||
      '晋江页面没有提供完整文案，可以打开作品页或使用「提供网址收集原文」抓取章节。',
    source: '晋江文学城（免 Key）',
  })
  if (mainCast || supportCast) {
    entries.push({
      title: '主要角色',
      category: '角色',
      content: [
        mainCast ? `主角：${mainCast}` : '',
        supportCast ? `配角：${supportCast}` : '',
        others ? `其它：${others}` : '',
      ]
        .filter(Boolean)
        .join('\n'),
      source: '晋江文学城（免 Key）',
    })
  }
  const settings = []
  if (type) settings.push(`文章类型：${type}`)
  if (viewpoint) settings.push(`作品视角：${viewpoint}`)
  if (series) settings.push(`所属系列：${series}`)
  if (tags.length) settings.push(`内容标签：${tags.join('、')}`)
  if (settings.length) {
    entries.push({
      title: '作品设定',
      category: '设定',
      content: settings.join('；') + '。',
      source: '晋江文学城（免 Key）',
    })
  }
  const timeline = []
  if (progress) timeline.push(`进度：${progress}`)
  if (words) timeline.push(`字数：${words}`)
  if (latest) timeline.push(`最新更新：${latest}`)
  if (sign) timeline.push(`签约：${sign}`)
  if (score) timeline.push(`积分：${score}`)
  if (timeline.length) {
    entries.push({
      title: '连载与字数',
      category: '时间线',
      content: timeline.join('；') + '。',
      source: '晋江文学城（免 Key）',
    })
  }
  if (tags.length) {
    entries.push({
      title: '主题标签',
      category: '主题',
      content: `晋江内容标签：${tags.join('、')}。`,
      source: '晋江文学城（免 Key）',
    })
  }
  if (metaDesc && metaDesc !== intro) {
    entries.push({
      title: '晋江页面摘要',
      category: '设定',
      content: metaDesc,
      source: '晋江文学城（免 Key）',
    })
  }

  return {
    source: 'jinjiang',
    sourceLabel: '晋江文学城',
    sourceUrl: `https://www.jjwxc.net/onebook.php?novelid=${id}`,
    matchedTitle: title,
    nativeTitle: '',
    sourceAuthor: author || '',
    synopsis: intro || metaDesc.slice(0, 200),
    medium: 'novel',
    entries,
  }
}

export async function collectJinjiang(keyword, author) {
  let best = null
  if (author) {
    const byAuthor = await searchJinjiang(author, 2).catch(() => [])
    best = pickJinjiang(byAuthor, keyword, author)
  }
  if (!best) {
    const byTitle = await searchJinjiang(keyword, 1)
    best = pickJinjiang(byTitle, keyword, author)
  }
  if (!best) return null

  const html = await fetchJinjiangHtml(
    `https://www.jjwxc.net/onebook.php?novelid=${best.id}`,
  )
  const book = parseJinjiangBook(html, best.id, keyword)
  if (author && book.sourceAuthor && !authorMatches(book.sourceAuthor, author)) {
    return null
  }
  return book
}

/* ------------------------------------------------------------------ */
/* 豆瓣：电影 / 剧集 / 图书                                            */
/* ------------------------------------------------------------------ */

async function fetchDoubanJson(url) {
  let res
  try {
    res = await fetch(url, {
      headers: {
        'User-Agent': UA,
        Accept: 'application/json, text/plain, */*',
        Referer: 'https://m.douban.com/',
      },
      signal: AbortSignal.timeout(10_000),
    })
  } catch (err) {
    const timeout = err?.name === 'TimeoutError' || err?.name === 'AbortError'
    throw httpError(timeout ? '连接豆瓣超时' : '无法连接豆瓣')
  }
  if (!res.ok) throw httpError(`豆瓣返回 HTTP ${res.status}`)
  return res.json()
}

async function doubanSuggest(kind, query) {
  const base =
    kind === 'movie'
      ? 'https://movie.douban.com/j/subject_suggest'
      : 'https://book.douban.com/j/subject_suggest'
  const data = await fetchDoubanJson(`${base}?q=${encodeURIComponent(query)}`)
  return Array.isArray(data) ? data : []
}

function peopleNames(list) {
  return (Array.isArray(list) ? list : [])
    .map((x) => (typeof x === 'string' ? x : x?.name))
    .filter(Boolean)
}

function buildDoubanMovie(detail, credits, keyword) {
  const title = detail.title || keyword
  const intro = cleanText(detail.intro)
  const year = detail.year || ''
  const isTv = Boolean(detail.is_tv)
  const directors = peopleNames(detail.directors)
  const actors = peopleNames(detail.actors)
  const genres = Array.isArray(detail.genres) ? detail.genres : []
  const countries = Array.isArray(detail.countries) ? detail.countries : []
  const languages = Array.isArray(detail.languages) ? detail.languages : []
  const durations = Array.isArray(detail.durations) ? detail.durations : []
  const aka = Array.isArray(detail.aka) ? detail.aka : []
  const rating = detail.rating?.value ? `${detail.rating.value} / 10` : ''

  const characters = []
  for (const item of credits?.items || []) {
    const role = String(item.character || '')
    const m = role.match(/饰\s*([^)）]+)/)
    if (m && item.name) characters.push(`${item.name} 饰 ${m[1].trim()}`)
  }
  if (!characters.length) {
    for (const a of actors.slice(0, 12)) characters.push(a)
  }

  const entries = []
  entries.push({
    title: isTv ? '剧情简介' : '剧情简介',
    category: '剧情',
    content: intro || `${title}（${year}）暂无剧情简介。`,
    source: '豆瓣电影（免 Key）',
  })
  if (characters.length) {
    entries.push({
      title: isTv ? '主要角色与演员' : '主要角色与演员',
      category: '角色',
      content: characters.slice(0, 16).join('\n'),
      source: '豆瓣电影（免 Key）',
    })
  }
  const staff = []
  if (directors.length) staff.push(`导演：${directors.join('、')}`)
  const writers = []
  for (const item of credits?.items || []) {
    if (/编剧/.test(String(item.character || '')) && item.name) {
      writers.push(item.name)
    }
  }
  if (writers.length) staff.push(`编剧：${writers.slice(0, 6).join('、')}`)
  if (countries.length) staff.push(`国家/地区：${countries.join('、')}`)
  if (languages.length) staff.push(`语言：${languages.join('、')}`)
  if (durations.length) staff.push(`片长：${durations.join('、')}`)
  if (year) staff.push(`年份：${year}`)
  if (isTv && detail.episodes_count) staff.push(`集数：${detail.episodes_count}`)
  if (staff.length) {
    entries.push({
      title: '制作与播出',
      category: '设定',
      content: staff.join('；') + '。',
      source: '豆瓣电影（免 Key）',
    })
  }
  if (genres.length) {
    entries.push({
      title: '类型与别名',
      category: '主题',
      content: `${isTv ? '剧集' : '电影'}类型：${genres.join('、')}${aka.length ? `；别名：${aka.slice(0, 6).join('、')}` : ''}${rating ? `；豆瓣评分：${rating}` : ''}。`,
      source: '豆瓣电影（免 Key）',
    })
  }
  entries.push({
    title: '上映与体量',
    category: '时间线',
    content: `${year ? `年份：${year}；` : ''}${isTv ? '剧集' : '电影'}${detail.episodes_count ? `；集数：${detail.episodes_count}` : ''}${durations.length ? `；片长：${durations[0]}` : ''}。`,
    source: '豆瓣电影（免 Key）',
  })

  return {
    source: 'douban-movie',
    sourceLabel: '豆瓣电影',
    sourceUrl: detail.url || '',
    matchedTitle: title,
    nativeTitle: detail.original_title || '',
    sourceAuthor: directors[0] || '',
    synopsis: intro.slice(0, 200),
    medium: isTv ? 'tv' : 'film',
    entries,
  }
}

function buildDoubanBook(detail, keyword) {
  const title = detail.title || keyword
  const authors = peopleNames(detail.author)
  const intro = cleanText(detail.intro)
  const authorIntro = cleanText(detail.author_intro)
  const press = peopleNames(detail.press)
  const pubdate = peopleNames(detail.pubdate)
  const pages = peopleNames(detail.pages)
  const price = peopleNames(detail.price)
  const translators = peopleNames(detail.translator)
  const subtitle = peopleNames(detail.subtitle)
  const catalog = String(detail.catalog || '')
    .split('\n')
    .map((x) => x.trim())
    .filter(Boolean)
    .slice(0, 40)
    .join('\n')

  const entries = []
  entries.push({
    title: '内容简介',
    category: '剧情',
    content: intro || '豆瓣读书暂无简介。',
    source: '豆瓣读书（免 Key）',
  })
  if (authors.length) {
    entries.push({
      title: '作者',
      category: '角色',
      content: `作者：${authors.join('、')}${authorIntro ? `\n\n${authorIntro.slice(0, 800)}` : ''}`,
      source: '豆瓣读书（免 Key）',
    })
  }
  if (catalog) {
    entries.push({
      title: '目录 / 章节',
      category: '时间线',
      content: catalog,
      source: '豆瓣读书（免 Key）',
    })
  }
  const info = []
  if (press.length) info.push(`出版社：${press.join('、')}`)
  if (pubdate.length) info.push(`出版年：${pubdate.join('、')}`)
  if (pages.length) info.push(`页数：${pages.join('、')}`)
  if (price.length) info.push(`定价：${price.join('、')}`)
  if (translators.length) info.push(`译者：${translators.join('、')}`)
  if (subtitle.length) info.push(`副标题：${subtitle.join('、')}`)
  if (detail.book_series?.title) info.push(`丛书：${detail.book_series.title}`)
  if (info.length) {
    entries.push({
      title: '出版信息',
      category: '设定',
      content: info.join('；') + '。',
      source: '豆瓣读书（免 Key）',
    })
  }
  if (detail.rating?.value) {
    entries.push({
      title: '评分与主题',
      category: '主题',
      content: `豆瓣评分：${detail.rating.value} / 10（${detail.rating.count || 0} 人评价）。`,
      source: '豆瓣读书（免 Key）',
    })
  }

  return {
    source: 'douban-book',
    sourceLabel: '豆瓣读书',
    sourceUrl: detail.url || '',
    matchedTitle: title,
    nativeTitle: '',
    sourceAuthor: authors.join('、'),
    synopsis: intro.slice(0, 200),
    medium: 'book',
    entries,
  }
}

export async function collectDouban(keyword, author) {
  const [movieRes, bookRes] = await Promise.allSettled([
    doubanSuggest('movie', keyword),
    doubanSuggest('book', keyword),
  ])
  const movies = movieRes.status === 'fulfilled' ? movieRes.value : []
  const books = bookRes.status === 'fulfilled' ? bookRes.value : []

  if (author) {
    const bookHit = books.find(
      (x) =>
        titleMatches(x.title, keyword) &&
        x.author_name &&
        authorMatches(x.author_name, author),
    )
    if (bookHit) {
      try {
        const detail = await fetchDoubanJson(
          `https://m.douban.com/rexxar/api/v2/book/${bookHit.id}`,
        )
        return buildDoubanBook(detail, keyword)
      } catch {
        /* try movie */
      }
    }
  }

  const movieHit = movies.find((x) => titleMatches(x.title, keyword))
  if (movieHit) {
    try {
      const [detail, credits] = await Promise.all([
        fetchDoubanJson(`https://m.douban.com/rexxar/api/v2/movie/${movieHit.id}`),
        fetchDoubanJson(
          `https://m.douban.com/rexxar/api/v2/movie/${movieHit.id}/credits`,
        ).catch(() => null),
      ])
      return buildDoubanMovie(detail, credits, keyword)
    } catch {
      /* try book */
    }
  }

  if (!author) {
    const bookAny = books.find((x) => titleMatches(x.title, keyword))
    if (bookAny) {
      try {
        const detail = await fetchDoubanJson(
          `https://m.douban.com/rexxar/api/v2/book/${bookAny.id}`,
        )
        return buildDoubanBook(detail, keyword)
      } catch {
        /* give up */
      }
    }
  }
  return null
}

/* ------------------------------------------------------------------ */
/* AniList：动画 / 漫画                                                 */
/* ------------------------------------------------------------------ */

export async function collectAniList(keyword, author) {
  const found = await fetchMedia(keyword)
  if (!found) return null
  const { media, kind } = found
  const built = buildEntries(media, kind, keyword)
  return {
    source: 'anilist',
    sourceLabel: 'AniList',
    sourceUrl: media.siteUrl || '',
    matchedTitle: built.display,
    nativeTitle: built.title.native || '',
    sourceAuthor: built.creator || author || '',
    synopsis: built.summary,
    medium: kind,
    entries: built.entries,
  }
}

/* ------------------------------------------------------------------ */
/* 统一入口：晋江 → 豆瓣 → AniList                                       */
/* ------------------------------------------------------------------ */

/**
 * @param {{ title: string, author?: string }} input
 */
export async function collectOriginInfo(input) {
  const keyword = String(input?.title || '').trim().slice(0, 120)
  if (!keyword) throw httpError('请填写原作名称', 400)
  const author = String(input?.author || '').trim().slice(0, 120)

  const cacheKey = `${keyword.toLowerCase()}|${author.toLowerCase()}`
  const hit = cache.get(cacheKey)
  if (hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.value

  const providers = [
    ['jinjiang', collectJinjiang],
    ['douban', collectDouban],
    ['anilist', collectAniList],
  ]
  const errors = []
  for (const [id, provider] of providers) {
    try {
      const result = await provider(keyword, author)
      if (result) {
        result.provider = id
        cache.set(cacheKey, { at: Date.now(), value: result })
        return result
      }
    } catch (err) {
      errors.push(err?.message || String(err))
    }
  }

  const detail = errors.length ? `（${errors[0].slice(0, 100)}）` : ''
  throw httpError(
    `没有找到《${keyword}》。已尝试晋江、豆瓣、AniList；可以改用「提供网址收集原文」或上传文件，也可以配置 API Key 用 AI 整理。${detail}`,
    404,
  )
}

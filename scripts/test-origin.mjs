/**
 * 原作公开资料收集的单元测试（不访问外网，mock 掉 fetch）。
 * 运行：node scripts/test-origin.mjs
 */
import iconv from 'iconv-lite'
import {
  collectAniList,
  collectDouban,
  collectJinjiang,
  collectOriginInfo,
} from '../server/origin.mjs'

const results = []
function check(name, ok, extra = '') {
  results.push({ name, ok: Boolean(ok) })
  console.log(`${ok ? '✓' : '✗'} ${name}${extra ? `（${extra}）` : ''}`)
}
const json = (value) =>
  new Response(JSON.stringify(value), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  })

/* ---------------- 晋江 ---------------- */

const jjSearch = `<html><body>
<a href="http://www.jjwxc.net/onebook.php?novelid=2306259">缚爱（Gl）</a>
<div>作者：<a href="http://www.jjwxc.net/oneauthor.php?authorid=143462">默冰言</a></div>
</body></html>`

const jjBook = `<html><head>
<title>《缚爱（Gl）》默冰言_晋江文学城_【原创小说|百合小说】</title>
<meta name="Description" content="《缚爱（Gl）》,默冰言,虐文 破镜重圆 正剧,主角：紫瞳，欧念雪，安暮歌 ┃ 配角：凌聆，林沐遥 ┃ 其它：百合，GL|最新更新:2014-11-25 21:50:46|作品积分:651380">
</head><body>
<div id="novelintro">一念成佛，一念成魔</div>
内容标签：<a>虐文</a> <a>破镜重圆</a> <a>正剧</a>
<div>文章类型： 原创-百合-近代现代-爱情</div>
<div>作品视角： 主受</div>
<div>所属系列： 无所属系列</div>
<div>文章进度： 连载</div>
<div>全文字数： 3872字</div>
<div>签约状态： 未签约</div>
</body></html>`

/* ---------------- 豆瓣 ---------------- */

const doubanMovie = {
  title: '霸王别姬',
  original_title: 'Farewell My Concubine',
  year: 1993,
  is_tv: false,
  episodes_count: 0,
  intro: '段小楼与程蝶衣是一对打小一起长大的师兄弟。',
  genres: ['剧情', '爱情', '同性'],
  countries: ['中国大陆', '中国香港'],
  languages: ['汉语普通话'],
  durations: ['171分钟'],
  directors: [{ name: '陈凯歌' }],
  actors: [{ name: '张国荣' }, { name: '张丰毅' }],
  aka: ['再见，我的妾'],
  rating: { value: 9.6, count: 2468047 },
  url: 'https://movie.douban.com/subject/1291546/',
}

const doubanCredits = {
  items: [
    { name: '陈凯歌', character: '导演 Director' },
    { name: '张国荣', character: '演员 Actor (饰 程蝶衣)' },
    { name: '张丰毅', character: '演员 Actor (饰 段小楼)' },
    { name: '芦苇', character: '编剧 Writer' },
  ],
}

/* ---------------- AniList ---------------- */

const aniFixture = {
  data: {
    Media: {
      id: 20665,
      title: {
        romaji: 'Shigatsu wa Kimi no Uso',
        native: '四月は君の嘘',
        english: 'Your lie in April',
      },
      synonyms: ['KimiUso', '四月是你的谎言', 'YLIA'],
      description: 'Kousei Arima is a child prodigy. <br><br>He meets Kaori.',
      format: 'TV',
      status: 'FINISHED',
      startDate: { year: 2014, month: 10, day: 10 },
      endDate: { year: 2015, month: 3, day: 20 },
      episodes: 22,
      chapters: null,
      volumes: null,
      genres: ['Drama', 'Music', 'Romance'],
      tags: [{ name: 'Classical Music', rank: 93, isMediaSpoiler: false }],
      averageScore: 84,
      siteUrl: 'https://anilist.co/anime/20665',
      studios: { nodes: [{ name: 'A-1 Pictures' }] },
      staff: {
        edges: [
          {
            role: 'Original Creator',
            node: { name: { full: 'Naoshi Arakawa', native: '新川直司' } },
          },
          {
            role: 'Music',
            node: { name: { full: 'Masaru Yokoyama', native: '横山克' } },
          },
        ],
      },
      characters: {
        edges: [
          {
            role: 'MAIN',
            node: { name: { full: 'Kaori Miyazono', native: '宮園かをり' } },
          },
        ],
      },
    },
  },
}

globalThis.fetch = async (url) => {
  const u = String(url)
  if (u.includes('jjwxc.net/search.php')) {
    return new Response(iconv.encode(jjSearch, 'gb18030'), { status: 200 })
  }
  if (u.includes('jjwxc.net/onebook.php')) {
    return new Response(iconv.encode(jjBook, 'gb18030'), { status: 200 })
  }
  if (u.includes('subject_suggest') && u.includes('movie.douban.com')) {
    return json([{ title: '霸王别姬', id: '1291546', type: 'movie' }])
  }
  if (u.includes('subject_suggest') && u.includes('book.douban.com')) {
    return json([])
  }
  if (u.includes('rexxar/api/v2/movie/1291546/credits')) {
    return json(doubanCredits)
  }
  if (u.includes('rexxar/api/v2/movie/1291546')) {
    return json(doubanMovie)
  }
  if (u.includes('graphql.anilist.co')) {
    return json(aniFixture)
  }
  return new Response('not found', { status: 404 })
}

/* ---------------- 晋江 ---------------- */
const jj = await collectJinjiang('缚爱', '冰言')
check('晋江：匹配《缚爱》与作者', jj?.sourceLabel === '晋江文学城' && jj?.matchedTitle === '缚爱（Gl）', jj?.matchedTitle)
check('晋江：作者取页面作者', jj?.sourceAuthor === '默冰言', jj?.sourceAuthor)
check('晋江：识别主角/配角', jj?.entries.some((e) => e.category === '角色' && e.content.includes('紫瞳') && e.content.includes('凌聆')))
check('晋江：识别百合与标签', jj?.entries.some((e) => e.content.includes('原创-百合')), '')
check('晋江：识别字数与连载状态', jj?.entries.some((e) => e.content.includes('3872字') && e.content.includes('连载')))

/* ---------------- 豆瓣 ---------------- */
const db = await collectDouban('霸王别姬', '陈凯歌')
check('豆瓣：识别电影', db?.sourceLabel === '豆瓣电影' && db?.medium === 'film', db?.sourceLabel)
check('豆瓣：演员与角色名', db?.entries.some((e) => e.category === '角色' && e.content.includes('程蝶衣')))
check('豆瓣：导演与编剧', db?.entries.some((e) => e.content.includes('导演：陈凯歌') && e.content.includes('编剧：芦苇')))
check('豆瓣：中文剧情与类型', db?.entries.some((e) => e.content.includes('师兄弟')) && db?.entries.some((e) => e.content.includes('同性')))

/* ---------------- AniList ---------------- */
const ani = await collectAniList('四月是你的谎言', '新川直司')
check('AniList：中文标题与原作者', ani?.matchedTitle === '四月是你的谎言' && ani?.sourceAuthor.includes('新川直司'))
check('AniList：生成 5 类条目', ani?.entries.length === 5, ani?.entries.map((e) => e.category).join(','))
check('AniList：英文简介标注', ani?.entries[0].content.includes('AniList 英文简介'))

/* ---------------- 统一入口 ---------------- */
const auto = await collectOriginInfo({ title: '缚爱', author: '冰言' })
check('自动路由：中文小说走晋江', auto?.provider === 'jinjiang' && auto?.sourceAuthor === '默冰言', auto?.provider)

const passed = results.filter((x) => x.ok).length
console.log(`\nPASS ${passed}/${results.length}`)
process.exitCode = passed === results.length ? 0 : 1

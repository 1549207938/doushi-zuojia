/**
 * 阅读器类站点适配的离线测试（mock fetch，不访问外网）。
 * 运行：node scripts/test-reader-spa.mjs
 */
import { matchReaderPage, collectReaderNovel } from '../server/reader-spa.mjs'

const results = []
function check(name, ok, extra = '') {
  results.push({ name, ok: Boolean(ok) })
  console.log(`${ok ? '✓' : '✗'} ${name}${extra ? `（${extra}）` : ''}`)
}

const shell = `<!doctype html><html><head><title>在线阅读 | 笔趣阁</title></head>
<body><div id="app"></div>
<script src="/assets/data.js"></script>
<link rel="preconnect" href="https://apibi.cc"></body></html>`

check('识别阅读器页面', Boolean(matchReaderPage('https://www.biquge.mom/reader?novelId=125660&chapter=1', shell)))
check('非阅读器路径不识别', matchReaderPage('https://www.biquge.mom/book/1/', shell) === null)
check('普通页面不识别', matchReaderPage('https://www.biquge.mom/reader?novelId=1', '<html>普通网页</html>') === null)
check('缺少 novelId 不识别', matchReaderPage('https://www.biquge.mom/reader', shell) === null)

let calls = []
globalThis.fetch = async (url) => {
  calls.push(String(url))
  if (String(url).includes('/api/booklist')) {
    return new Response(
      JSON.stringify({ list: ['2第1章', '3第2章', '75第74章'] }),
      { status: 200, headers: { 'content-type': 'application/json' } },
    )
  }
  if (String(url).includes('/api/chapter')) {
    return new Response(
      JSON.stringify({
        title: '缚爱（GL）',
        chaptername: '2第1章',
        cs: 3,
        txt: '缚爱（GL）！\n凌晨两点左右，三号码头集装箱附近。\n风从巷口灌进来，吹得窗纸发响。',
      }),
      { status: 200, headers: { 'content-type': 'application/json' } },
    )
  }
  throw new Error('unexpected url ' + url)
}

const reader = matchReaderPage(
  'https://www.biquge.mom/reader?novelId=999001&chapter=1',
  shell,
)
const data = await collectReaderNovel(
  reader,
  'https://www.biquge.mom/reader?novelId=999001&chapter=1',
)
check('返回全部章节', data.links.length === 3, String(data.links.length))
check('章节名去掉站点计数前缀', data.links[0].text === '第1章', data.links[0]?.text)
check('章节链接回到阅读器', data.links[2].href.includes('chapter=3'), data.links[2]?.href)
check('书名来自接口', data.title === '缚爱（GL）', data.title)
check('去掉正文开头重复书名', data.text.startsWith('凌晨两点'), data.text.slice(0, 12))
check('带 token 请求接口', calls.every((u) => u.includes('token=')), calls[0])

const failed = results.filter((r) => !r.ok)
console.log(`\n${results.length - failed.length}/${results.length} 通过`)
if (failed.length) process.exitCode = 1

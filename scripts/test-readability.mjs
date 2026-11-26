/**
 * 通用正文抽取的单元测试（离线，使用仿真的站点头部/尾部结构）。
 * 运行：node scripts/test-readability.mjs
 */
import {
  cleanChapterText,
  extractArticle,
  extractChapterLinks,
  findTocUrl,
  htmlToText,
} from '../server/readability.mjs'

const results = []
function check(name, ok, extra = '') {
  results.push({ name, ok: Boolean(ok) })
  console.log(`${ok ? '✓' : '✗'} ${name}${extra ? `（${extra}）` : ''}`)
}

/* 1. 详情页只列最近章节，完整目录在「全部章节目录」 */
const bookPage = `<!doctype html><html><head><title>临渊行小说_宅猪_新笔趣阁_临渊行最新章节_笔趣阁</title></head>
<body>
<header class="nav"><a href="/">首页</a><a href="/sort/">分类</a><a href="/login">登录</a></header>
<div class="bookinfo"><h1>临渊行</h1><p>作者：宅猪</p></div>
<div class="latest">
  <a href="/chapter/1/1.html">第一章 开端</a>
  <a href="/chapter/1/2.html">第二章 入城</a>
  <a href="/chapter/1/3.html">第三章 夜行</a>
</div>
<a href="/newbook/1/">全部章节目录</a>
<a href="/full/">全部小说</a>
<footer>本站域名 www.example.com</footer>
</body></html>`

/* 2. 章节页：正文容器里混有广告与推荐尾巴 */
const chapterPage = `<!doctype html><html><head><title>测试书_第一章 开端_笔趣阁</title></head>
<body>
<header><a>首页</a><a>书架</a><a>登录</a></header>
<h1>第一章 开端</h1>
<div id="txt" class="txt">
  <p style="font-weight:bold">一秒记住【笔趣阁】example.com，更新快，无弹窗！</p>
  <p>　　夜色落在旧城的屋脊上，风从巷口灌进来，吹得窗纸一阵阵发响。远处的更鼓敲过三下，街上早已没有人影。</p>
  <p>　　沈砚把灯芯挑亮，摊开那封没有署名的信。信封上沾着一点暗红，像是干涸的血，又像是旧年的火漆。</p>
  <div class="inner"><p>　　信上只有一行字：不要回头。字迹很急，最后一笔拖得很长，几乎划破了纸背。</p></div>
  <p>　　他听见门外有人停下脚步，很轻，却停得太久了。院子里的老槐树落下一片叶子，啪地贴在门槛上。</p>
  <p>上一章 目录 下一章</p>
</div>
<div class="footer">www.example.com 手机用户请浏览 m.example.com</div>
</body></html>`

const article = extractArticle(chapterPage)
check('章节页抽到正文', Boolean(article))
check('正文字数合理', (article?.text || '').length > 60, `${article?.text?.length || 0} 字`)
check('去掉站点广告', !/(一秒记住|首页|书架|登录|手机用户请)/.test(article?.text || ''))
check('保留正文', (article?.text || '').includes('不要回头'))
check('嵌套 div 不影响正文边界', (article?.text || '').includes('门外有人停下脚步'))
check('标题取 h1', article?.title === '第一章 开端', article?.title)
check('尾部翻页被清掉', !/(上一章|下一章)/.test(article?.text || ''))

/* 3. 短章节不应被当成正文容器里的侧边栏 */
const shortPage = `<html><body><div class="content">正文只有一句话。</div>
<div class="chaptercontent">${'正文段落。'.repeat(40)}</div></body></html>`
const short = extractArticle(shortPage)
check('优先更长的正文块', short?.text.includes('正文段落'), short?.text.slice(0, 10))

/* 4. 目录识别：只认同站目录，不认「全部小说」 */
const toc = findTocUrl(bookPage, 'https://www.example.com/book/1/')
check('找到全部章节目录', toc === 'https://www.example.com/newbook/1/', toc || 'null')

const chapterNav = `<html><body><a href="/book/1/">目录</a>
<a href="/book/1/2.html">下一章</a></body></html>`
const toc2 = findTocUrl(chapterNav, 'https://www.example.com/book/1/1.html')
check('章节页找到目录', toc2 === 'https://www.example.com/book/1/', toc2 || 'null')

const adPage = `<html><body><a href="https://ads.example.net/all/">全部章节</a>
<a href="https://www.example.com/book/1/">目录</a></body></html>`
const toc3 = findTocUrl(adPage, 'https://www.example.com/book/1/1.html')
check('拒绝站外目录链接', toc3 === 'https://www.example.com/book/1/', toc3 || 'null')

/* 5. 目录页：最新章节预览块 + 正文目录重复时，保留正文位置 */
const tocWithPreview = `<html><body>
<div class="newest">
  <a href="/book/1/99.html">第99章 大结局</a>
  <a href="/book/1/98.html">第98章 回城</a>
</div>
<ul class="list">
  <li><a href="/book/1/1.html">第一章 开始</a></li>
  <li><a href="/book/1/2.html">第二章 继续</a></li>
  <li><a href="/book/1/98.html">第98章 回城</a></li>
  <li><a href="/book/1/99.html">第99章 大结局</a></li>
</ul>
<a href="https://ads.example.net/book/1/3.html">第三章 广告站</a>
</body></html>`
const tocLinks = extractChapterLinks(tocWithPreview, 'https://www.example.com/book/1/')
check('预览块不抢正文顺序', tocLinks[0]?.text === '第一章 开始' && tocLinks.at(-1)?.text === '第99章 大结局', tocLinks.map((l) => l.text).join(' / '))
check('同一 href 只保留一条', tocLinks.length === 4, String(tocLinks.length))
check('站外章节链接被忽略', !tocLinks.some((l) => l.text.includes('广告站')))

/* 6. 文本清理 */
const cleaned = cleanChapterText(
  '第1章 开端\n\n一秒记住【笔趣阁】\n　　正文一。\n\n\n正文二。\n上一章 下一章',
  '第1章 开端',
)
check('清理广告与重复标题', cleaned === '正文一。\n\n正文二。', JSON.stringify(cleaned))
check('实体解码', htmlToText('<p>A&amp;B&nbsp;&#20013;&#x6587;</p>').includes('A&B 中文'))

const failed = results.filter((r) => !r.ok)
console.log(`\n${results.length - failed.length}/${results.length} 通过`)
if (failed.length) process.exitCode = 1

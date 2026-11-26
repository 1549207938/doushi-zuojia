import puppeteer from 'puppeteer-core'

const URL = 'http://127.0.0.1:4173/'
const browser = await puppeteer.launch({
  executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  headless: 'new',
  args: ['--no-sandbox', '--disable-gpu'],
})
const page = await browser.newPage()
await page.setViewport({ width: 1440, height: 900 })
page.on('dialog', (d) => d.accept())

const errors = []
page.on('console', (m) => m.type() === 'error' && errors.push(m.text()))
page.on('pageerror', (e) => errors.push(e.message))

const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const results = []
const check = (n, ok, extra = '') => {
  results.push(ok)
  console.log(ok ? '✓' : '✗', n, extra)
}
const click = async (t, sel = 'button') => {
  const ok = await page.evaluate(
    (x, s) => {
      const el = [...document.querySelectorAll(s)].find((b) =>
        (b.textContent || '').includes(x),
      )
      el?.click()
      return !!el
    },
    t,
    sel,
  )
  await wait(500)
  return ok
}
const waitFor = async (fn, timeout = 180000) => {
  const t0 = Date.now()
  while (Date.now() - t0 < timeout) {
    if (await fn()) return true
    await wait(1000)
  }
  return false
}

await page.goto(URL, { waitUntil: 'domcontentloaded' })
await page.waitForSelector('.auth-card', { timeout: 15000 })
await click('用示例项目体验')
await page.waitForSelector('.proj-card', { timeout: 60000 })
await wait(800)
await page.evaluate(() => {
  const c = [...document.querySelectorAll('.proj-card')].find((x) =>
    (x.textContent || '').includes('真实稿'),
  )
  c?.click()
})
await page.waitForSelector('.stage-grid', { timeout: 10000 })
await click('续写圣经')
await wait(800)

check('真实项目显示提取入口', !!(await page.$('.page-actions')))
await click('从已有章节提取')
await wait(500)
check('弹窗说明可见', !!(await page.$('.extract-intro')))
await click('开始提取')
const ok = await waitFor(async () => !!(await page.$('.extract-counts')), 240000)
check('真实 API 提取完成', ok)
if (ok) {
  const counts = await page.$$eval('.extract-count', (els) =>
    els.map((e) => e.textContent?.replace(/\s+/g, '') || ''),
  )
  console.log('  提取数量:', counts.join(' / '))
  check('提取出文风样本', counts.some((c) => c.startsWith('8')))
  await click('应用到档案')
  await wait(1200)
  check('应用后文风样本存在', (await page.$$eval('.sample-card', (e) => e.length)) >= 6)
  await click('角色卡', '.tab')
  check('应用后角色卡存在', (await page.$$eval('.char-card', (e) => e.length)) >= 6)
}

await page.goto(URL + '#/settings', { waitUntil: 'domcontentloaded' })
await wait(700)
const provider = await page.$$eval('.seg-item', (els) =>
  els.filter((e) => e.classList.contains('on')).map((e) => e.textContent),
)
check('设置已切换真实接口', provider.join('').includes('OpenAI'), provider.join(''))
const model = await page.$eval('input[list="model-list"]', (e) => e.value)
check('模型为 deepseek-chat', model === 'deepseek-chat', model)

console.log('\nERRORS:', errors.length)
for (const e of errors) console.log(' -', e.slice(0, 160))
const pass = results.filter(Boolean).length
console.log(`\nRESULT: ${pass}/${results.length}`)
await browser.close()
process.exit(pass === results.length ? 0 : 1)

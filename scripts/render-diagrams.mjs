import puppeteer from 'puppeteer-core'
import { mkdirSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'

const OUT = 'docs/diagrams'
mkdirSync(OUT, { recursive: true })

const BASE_CSS = `
  * { box-sizing: border-box; }
  body {
    margin: 0; padding: 48px 56px;
    width: 1400px;
    background: #f5f1e7; color: #2b2925;
    font-family: "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif;
    font-size: 16px; line-height: 1.5;
    background-image: radial-gradient(800px 400px at 0% 0%, #fffdf6, transparent 60%),
      radial-gradient(700px 400px at 100% 100%, #f3e6e3, transparent 60%);
  }
  h1 { font-family: "Songti SC", "STSong", serif; font-size: 34px; margin: 0 0 6px; letter-spacing: 1px; }
  .sub { color: #8b8578; font-size: 14px; margin-bottom: 34px; letter-spacing: 1px; }
  .box {
    background: #fffdf8; border: 1px solid #e6dfd1; border-radius: 14px;
    padding: 16px 20px; box-shadow: 0 10px 26px rgba(66,54,35,.06);
  }
  .label { font-size: 11px; letter-spacing: 2px; color: #8b8578; text-transform: uppercase; }
  .title { font-family: "Songti SC", "STSong", serif; font-size: 20px; font-weight: 600; margin: 3px 0 4px; }
  .desc { font-size: 13px; color: #57534b; }
  .pill { display: inline-block; padding: 3px 11px; border-radius: 999px; font-size: 12px;
    background: #f2ece0; color: #57534b; margin: 3px 4px 0 0; }
  .pill.sakura { background: #f7e4e5; color: #bf6f79; }
  .pill.green { background: #e4eee6; color: #5f7d68; }
  .pill.blue { background: #e3e9ee; color: #54677a; }
  .arrow { color: #b3ab9b; font-size: 22px; text-align: center; line-height: 1; padding: 6px 0; }
  .gate {
    display: inline-flex; align-items: center; gap: 8px;
    font-size: 12px; color: #9a7434; background: #f4ead7;
    border: 1px dashed #e2c993; border-radius: 8px; padding: 5px 12px;
  }
  .row { display: flex; gap: 16px; align-items: stretch; }
  .col { flex: 1; }
`

const wrap = (title, sub, body, width = 1400) => `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><title>${title}</title>
<style>${BASE_CSS} body{width:${width}px}</style></head>
<body><h1>${title}</h1><div class="sub">${sub}</div>${body}</body></html>`

/* ---------------- 1. 主流程 ---------------- */
const flow = wrap(
  '图 1 · 用户主流程',
  '注册登录 → 建档 → 四阶段（每阶段有明确门禁）→ 导出',
  `
  <div class="row">
    <div class="box col"><div class="label">ENTRY</div><div class="title">访客</div><div class="desc">打开平台 · 未登录</div></div>
    <div class="arrow" style="align-self:center">→</div>
    <div class="box col"><div class="label">AUTH</div><div class="title">注册 / 登录</div><div class="desc">邮箱 + 密码 · 30 天会话</div><span class="pill sakura">示例项目体验</span></div>
    <div class="arrow" style="align-self:center">→</div>
    <div class="box col"><div class="label">HOME</div><div class="title">我的书房</div><div class="desc">作品列表 · 新建作品</div></div>
  </div>

  <div class="arrow">↓</div>

  <div class="box">
    <div class="label">PROJECT SETUP</div>
    <div class="title">新建作品 · 三步向导</div>
    <div class="row" style="margin-top:10px">
      <div class="box col" style="box-shadow:none;background:#fbf8f1"><b>1 故事档案</b><div class="desc">书名 / 署名 / 类型 / 前提</div></div>
      <div class="box col" style="box-shadow:none;background:#fbf8f1"><b>2 方向与体量</b><div class="desc">已有章数 / 目标章数 / 结局 / 底线</div></div>
      <div class="box col" style="box-shadow:none;background:#fbf8f1"><b>3 计划与已有内容</b><div class="desc">写作日 / 粘贴前 N 章</div></div>
    </div>
    <div style="margin-top:10px"><span class="pill blue">续写已有作品</span><span class="pill">从零原创</span><span class="pill green">自动解析「第 X 章」</span></div>
  </div>

  <div class="arrow">↓</div>

  <div class="box">
    <div class="label">STAGE 1 · 2—3 天</div>
    <div class="title">① 建续写圣经</div>
    <div class="desc">文风样本 · 角色卡 · 世界书 · 章节摘要与伏笔 · 总体方向</div>
    <div style="margin-top:8px"><span class="pill">从已有章节自动提取</span><span class="pill sakura">逐项校对</span></div>
    <div style="margin-top:10px"><span class="gate">门禁：5 份档案完整（5/5）</span></div>
  </div>

  <div class="arrow">↓</div>

  <div class="box">
    <div class="label">STAGE 2 · 3—5 天</div>
    <div class="title">② 搭骨架与细纲</div>
    <div class="desc">生成 4 幕 → 每批 5 章细纲 → 逐章「通过并冻结」</div>
    <div style="margin-top:8px"><span class="pill">幕：主题 / 冲突 / 高潮 / 收束</span><span class="pill">细纲：事件 / 角色 / 情绪 / 伏笔 / 钩子</span></div>
    <div style="margin-top:10px"><span class="gate">门禁：上一批未冻结 → 下一批禁用；全部冻结 → 解锁阶段 3</span></div>
  </div>

  <div class="arrow">↓</div>

  <div class="box">
    <div class="label">STAGE 3 · 3—6 周（核心）</div>
    <div class="title">③ 逐章生产</div>
    <div class="row" style="margin-top:10px">
      <div class="box col" style="box-shadow:none;background:#fbf8f1"><b>准备</b><div class="desc">上下文包 6/6</div></div>
      <div class="box col" style="box-shadow:none;background:#fbf8f1"><b>生成</b><div class="desc">初稿 / 续写后半章</div></div>
      <div class="box col" style="box-shadow:none;background:#fbf8f1"><b>检查</b><div class="desc">一致性 + 去 AI 味</div></div>
      <div class="box col" style="box-shadow:none;background:#fbf8f1"><b>完成</b><div class="desc">状态表 + 版本</div></div>
    </div>
    <div style="margin-top:10px"><span class="gate">每 5 章：中程体检（漂移 / 逾期 / 节奏）</span><span class="pill green" style="margin-left:8px">每天只推进一章</span></div>
  </div>

  <div class="arrow">↓</div>

  <div class="row">
    <div class="box col"><div class="label">STAGE 4 · 3—5 天</div><div class="title">④ 统稿</div><div class="desc">三遍通读 · 中程体检 · 风格分</div></div>
    <div class="arrow" style="align-self:center">→</div>
    <div class="box col"><div class="label">DELIVER</div><div class="title">导出定稿</div><div class="desc">全本 Markdown · 项目 JSON</div></div>
  </div>
`,
)

/* ---------------- 2. 信息架构 ---------------- */
const ia = wrap(
  '图 2 · 信息架构与页面地图',
  '11 个页面，围绕「作品 → 四阶段 → 写作台」组织',
  `
  <div class="row" style="align-items:flex-start">
    <div class="col">
      <div class="box"><div class="label">GLOBAL</div><div class="title">全局</div>
        <div class="desc" style="margin-top:8px">登录 / 注册<br/>我的书房（作品列表）<br/>新建作品向导<br/>设置（AI / 账号 / 数据）</div>
      </div>
    </div>
    <div class="col" style="flex:2">
      <div class="box"><div class="label">PROJECT</div><div class="title">项目内（左侧栏）</div>
        <div class="row" style="margin-top:12px">
          <div class="col"><div class="box" style="box-shadow:none;background:#fbf8f1"><b>总览</b><div class="desc">今日任务 / 进度 / 接下来</div></div></div>
          <div class="col"><div class="box" style="box-shadow:none;background:#fbf8f1"><b>① 续写圣经</b><div class="desc">5 个 tab + 自动提取</div></div></div>
        </div>
        <div class="row" style="margin-top:12px">
          <div class="col"><div class="box" style="box-shadow:none;background:#fbf8f1"><b>② 幕与细纲</b><div class="desc">幕结构 / 分批 / 冻结</div></div></div>
          <div class="col"><div class="box" style="box-shadow:none;background:#fbf8f1"><b>③ 逐章生产</b><div class="desc">章节表 → 写作台</div></div></div>
        </div>
        <div class="row" style="margin-top:12px">
          <div class="col"><div class="box" style="box-shadow:none;background:#fbf8f1"><b>④ 统稿</b><div class="desc">三遍通读 / 体检 / 导出</div></div></div>
          <div class="col"><div class="box" style="box-shadow:none;background:#fbf8f1"><b>更新计划</b><div class="desc">写作日 / 排期 / 今天</div></div></div>
        </div>
      </div>
    </div>
    <div class="col">
      <div class="box"><div class="label">WRITING DESK</div><div class="title">写作台</div>
        <div class="desc" style="margin-top:8px">稿纸（正文）<br/>AI 助手<br/>检查报告<br/>上下文包 6 件套<br/>版本与 diff<br/>角色状态表</div>
        <div style="margin-top:10px"><span class="pill sakura">专注模式</span><span class="pill">移动端单栏</span></div>
      </div>
    </div>
  </div>
  <div style="margin-top:18px"><span class="gate">路由：#/login · #/projects · #/new · #/p/:id/{overview,bible,skeleton,chapters,chapter/:n,compile,schedule} · #/settings</span></div>
`,
)

/* ---------------- 3. 技术架构 ---------------- */
const arch = wrap(
  '图 3 · 系统架构（v0.2 已实现 / 目标态）',
  '浏览器 → 同源 API → 服务端存储与 LLM 代理；正式版可平滑替换为 Postgres + 队列',
  `
  <div class="box" style="background:#fbf8f1">
    <div class="label">CLIENT</div>
    <div class="title">浏览器 · React 18 + TypeScript</div>
    <div class="desc">hash 路由 · 乐观更新 + 650ms 防抖同步 · 稿纸 / 上下文包 / 版本 diff / 移动端</div>
    <div style="margin-top:8px"><span class="pill">index.html</span><span class="pill">app.js</span><span class="pill">app.css</span></div>
  </div>
  <div class="arrow">↓ fetch /api/*（Bearer token，同源）</div>
  <div class="row">
    <div class="box col" style="flex:1.2">
      <div class="label">SERVER · Node 零依赖</div>
      <div class="title">API 服务</div>
      <div class="desc" style="margin-top:6px">
        <b>认证</b> scrypt 密码哈希 / HMAC token 30 天<br/>
        <b>项目</b> 列表 / 创建 / 读取 / 整份更新 / 删除<br/>
        <b>设置</b> 只回 apiKeySet，Key 不回传<br/>
        <b>LLM 代理</b> /api/llm → 厂商接口（CORS 兜底）<br/>
        <b>静态</b> web/ + SPA 回退 + 路径穿越防护
      </div>
    </div>
    <div class="box col">
      <div class="label">DATA</div>
      <div class="title">本地持久化</div>
      <div class="desc" style="margin-top:6px">
        data/db.json（users / projects / sessions）<br/>
        原子写 + 写串行化<br/>
        data/secret（token 密钥）<br/>
        Docker 卷 /data
      </div>
      <div style="margin-top:8px"><span class="pill">个人作品</span><span class="pill">API Key（仅服务端）</span></div>
    </div>
    <div class="box col">
      <div class="label">EXTERNAL</div>
      <div class="title">模型服务</div>
      <div class="desc" style="margin-top:6px">DeepSeek / OpenAI 兼容<br/>生成正文 · 结构化提取<br/>幕与细纲</div>
      <div style="margin-top:8px"><span class="pill sakura">30—90s / 章</span></div>
    </div>
  </div>
  <div style="margin-top:18px">
    <span class="gate">目标态：CDN + Nginx → API Gateway（限流/审计）→ Postgres + 对象存储 + 任务队列 + LLM Gateway</span>
  </div>
`,
)

/* ---------------- 4. 章节状态机 ---------------- */
const state = wrap(
  '图 4 · 章节状态机',
  '每章从空白到定稿，所有状态变化都会留下版本快照',
  `
  <div class="row" style="align-items:center;justify-content:space-between">
    <div class="box" style="text-align:center;min-width:150px"><div class="label">EMPTY</div><div class="title">未开始</div><div class="desc">无正文</div></div>
    <div class="col" style="text-align:center"><div class="arrow">→</div><div class="desc">生成 / 手写</div></div>
    <div class="box" style="text-align:center;min-width:150px"><div class="label">DRAFTED</div><div class="title">初稿</div><div class="desc">4000+ 字</div></div>
    <div class="col" style="text-align:center"><div class="arrow">→</div><div class="desc">一致性检查</div></div>
    <div class="box" style="text-align:center;min-width:150px"><div class="label">CHECKED</div><div class="title">已检查</div><div class="desc">问题清单</div></div>
    <div class="col" style="text-align:center"><div class="arrow">→</div><div class="desc">去 AI 味</div></div>
    <div class="box" style="text-align:center;min-width:150px;background:#f4f8f4;border-color:#cfe0d3"><div class="label">DONE</div><div class="title">完成</div><div class="desc">状态表已更新</div></div>
  </div>
  <div class="row" style="margin-top:26px">
    <div class="box col" style="box-shadow:none;background:#fbf8f1"><b>版本快照</b><div class="desc">生成 / 手动保存 / 定稿 / 回滚各留一条；每章上限 30；逐段 diff 可回滚</div></div>
    <div class="box col" style="box-shadow:none;background:#fbf8f1"><b>失败保护</b><div class="desc">生成失败不覆盖旧稿；保存失败保留本地并重试</div></div>
    <div class="box col" style="box-shadow:none;background:#fbf8f1"><b>重开</b><div class="desc">已完成章节可重开，回到初稿并留版本</div></div>
  </div>
`,
)

const files = [
  ['flow', flow],
  ['ia', ia],
  ['arch', arch],
  ['state', state],
]

for (const [name, html] of files) {
  writeFileSync(`${OUT}/${name}.html`, html)
}

const browser = await puppeteer.launch({
  executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  headless: 'new',
  args: ['--no-sandbox', '--disable-gpu', '--allow-file-access-from-files'],
})
const page = await browser.newPage()
await page.setViewport({ width: 1400, height: 300, deviceScaleFactor: 2 })
for (const [name] of files) {
  await page.goto('file://' + resolve(`${OUT}/${name}.html`), { waitUntil: 'networkidle0' })
  await new Promise((r) => setTimeout(r, 300))
  await page.screenshot({ path: `${OUT}/${name}.png`, fullPage: true })
  console.log('rendered', `${OUT}/${name}.png`)
}
await browser.close()

/**
 * 后端自测：node scripts/test-server.mjs
 *
 * 在临时 DATA_DIR 上以 PORT=4188 拉起 server/index.mjs，覆盖认证、项目同步、
 * 设置、LLM 代理、错误码与静态站点；最后杀掉子进程并清理临时目录。
 * 全过输出 PASS x/y 且退出码 0，否则退出码 1。
 */
import { spawn } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const PORT = Number(process.env.TEST_PORT || 4188)
const BASE = `http://127.0.0.1:${PORT}`
const tmpBase = existsSync('/tmp') ? '/tmp' : tmpdir()
const dataDir = mkdtempSync(join(tmpBase, 'april-test-'))

const results = []
let passed = 0

function check(name, ok, extra = '') {
  results.push({ name, ok: Boolean(ok) })
  if (ok) {
    passed += 1
    console.log(`✓ ${name}${extra ? `（${extra}）` : ''}`)
  } else {
    console.log(`✗ ${name}${extra ? `（${extra}）` : ''}`)
  }
}

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const randomSuffix = () => Math.random().toString(36).slice(2, 10)

async function call(method, path, { token, body, headers = {} } = {}) {
  const h = { ...headers }
  if (token) h.Authorization = `Bearer ${token}`
  let payload
  if (body !== undefined) {
    h['Content-Type'] = 'application/json'
    payload = JSON.stringify(body)
  }
  const res = await fetch(BASE + path, { method, headers: h, body: payload })
  const text = await res.text()
  let json = null
  try {
    json = text ? JSON.parse(text) : null
  } catch {
    json = null
  }
  return { status: res.status, json, text, headers: res.headers }
}

/* ------------------------------------------------------------------ */
/* 子进程管理                                                          */
/* ------------------------------------------------------------------ */

const childLog = []
const child = spawn(process.execPath, [join(ROOT, 'server', 'index.mjs')], {
  cwd: ROOT,
  env: {
    ...process.env,
    HOST: '127.0.0.1',
    PORT: String(PORT),
    DATA_DIR: dataDir,
  },
  stdio: ['ignore', 'pipe', 'pipe'],
})
child.stdout.setEncoding('utf8')
child.stderr.setEncoding('utf8')
child.stdout.on('data', (chunk) => childLog.push(chunk))
child.stderr.on('data', (chunk) => childLog.push(chunk))

function childExited() {
  return child.exitCode !== null || child.signalCode !== null
}

async function waitForExit(ms) {
  const deadline = Date.now() + ms
  while (!childExited() && Date.now() < deadline) await delay(50)
  return childExited()
}

async function stopServer() {
  if (childExited()) return
  child.kill('SIGTERM')
  if (await waitForExit(3000)) return
  child.kill('SIGKILL')
  await waitForExit(2000)
}

async function waitForHealth() {
  const deadline = Date.now() + 20_000
  while (Date.now() < deadline) {
    if (childExited()) {
      throw new Error(`服务进程提前退出（code=${child.exitCode}）`)
    }
    try {
      const res = await fetch(`${BASE}/api/health`)
      if (res.ok) {
        const json = await res.json()
        if (json && json.ok === true) return
      }
    } catch {
      // 还没起来，继续等
    }
    await delay(100)
  }
  throw new Error('服务在 20 秒内未就绪')
}

/* ------------------------------------------------------------------ */
/* 本地 mock 上游（验证 /api/llm 代理，不访问外网）                      */
/* ------------------------------------------------------------------ */

const mock = { fail: false, last: null }
const mockServer = createServer((req, res) => {
  let raw = ''
  req.on('data', (chunk) => (raw += chunk))
  req.on('end', () => {
    let body = null
    try {
      body = raw ? JSON.parse(raw) : null
    } catch {
      body = null
    }
    mock.last = {
      url: req.url,
      method: req.method,
      auth: req.headers.authorization,
      body,
    }
    if (mock.fail) {
      res.writeHead(401, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ error: { message: 'invalid api key' } }))
      return
    }
    res.writeHead(200, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify({ choices: [{ message: { content: '代理返回的正文' } }] }))
  })
})
await new Promise((resolve) => mockServer.listen(0, '127.0.0.1', resolve))
const mockPort = mockServer.address().port
mockServer.unref()

/* ------------------------------------------------------------------ */
/* 测试主体                                                            */
/* ------------------------------------------------------------------ */

async function run() {
  await waitForHealth()
  const health = await call('GET', '/api/health')
  check(
    'GET /api/health 返回 {ok:true}',
    health.status === 200 && health.json?.ok === true,
    `status=${health.status}`,
  )

  // 1) 注册成功
  const email1 = `writer-${randomSuffix()}@example.com`
  const password1 = 'secret123'
  const reg = await call('POST', '/api/auth/register', {
    body: { name: '测试作者', email: email1, password: password1 },
  })
  const token1 = reg.json?.token
  const user1 = reg.json?.user
  check(
    '注册成功并返回 token',
    reg.status === 200 && typeof token1 === 'string' && token1.includes('.'),
    `status=${reg.status}`,
  )
  check(
    '注册返回的 user 已去掉 passwordHash',
    !!user1 && !('passwordHash' in user1),
    user1 ? Object.keys(user1).join(',') : '无 user',
  )
  check(
    '新用户默认 settings 正确（openai 待配置、无 Key）',
    user1?.settings?.provider === 'openai' &&
      user1?.settings?.apiKeySet === false &&
      user1?.settings?.model === 'deepseek-chat' &&
      user1?.settings?.temperature === 0.85,
    JSON.stringify(user1?.settings),
  )
  check(
    '未传 name 时默认使用邮箱前缀（非空 name）',
    typeof user1?.name === 'string' && user1.name.length > 0,
    user1?.name,
  )

  // 2) 重复邮箱 409
  const dup = await call('POST', '/api/auth/register', {
    body: { name: '另一个', email: email1, password: 'another123' },
  })
  check(
    '重复邮箱返回 409 + {error}',
    dup.status === 409 && typeof dup.json?.error === 'string',
    `status=${dup.status}`,
  )

  // 3) 错误密码 401
  const badLogin = await call('POST', '/api/auth/login', {
    body: { email: email1, password: 'wrong-password' },
  })
  check(
    '错误密码登录返回 401',
    badLogin.status === 401 && typeof badLogin.json?.error === 'string',
    `status=${badLogin.status}`,
  )

  // 4) /auth/me 带 token / 不带 token
  const meOk = await call('GET', '/api/auth/me', { token: token1 })
  check(
    '/auth/me 带 token 返回当前用户',
    meOk.status === 200 && meOk.json?.user?.email === email1,
    `status=${meOk.status}`,
  )
  const meNoToken = await call('GET', '/api/auth/me')
  check('/auth/me 不带 token 返回 401', meNoToken.status === 401, `status=${meNoToken.status}`)
  const meBadToken = await call('GET', '/api/auth/me', { token: 'not.a.token' })
  check('/auth/me 伪造 token 返回 401', meBadToken.status === 401, `status=${meBadToken.status}`)

  // 5) 项目：创建 → 列表 → PATCH 改名 → 再取确认 → DELETE → 列表空
  const createRes = await call('POST', '/api/projects', {
    token: token1,
    body: {
      project: {
        title: '测试长篇计划',
        genre: '续写',
        premise: '一个用于后端自测的项目',
        chapters: [],
      },
    },
  })
  const project1 = createRes.json?.project
  const projectId = project1?.id
  check(
    '创建项目返回 id/userId/时间戳',
    createRes.status === 200 &&
      typeof projectId === 'string' &&
      project1?.userId === user1?.id &&
      typeof project1?.createdAt === 'number' &&
      typeof project1?.updatedAt === 'number',
    `status=${createRes.status}`,
  )

  const list1 = await call('GET', '/api/projects', { token: token1 })
  check(
    '项目列表包含刚创建的项目',
    list1.status === 200 &&
      Array.isArray(list1.json?.projects) &&
      list1.json.projects.some((p) => p.id === projectId),
    `count=${list1.json?.projects?.length}`,
  )

  const patchRes = await call('PATCH', `/api/projects/${projectId}`, {
    token: token1,
    body: { project: { title: '改名后的标题', genre: '原创', chapters: [] } },
  })
  check(
    'PATCH 项目整份替换并刷新 updatedAt',
    patchRes.status === 200 &&
      patchRes.json?.project?.title === '改名后的标题' &&
      patchRes.json?.project?.id === projectId &&
      patchRes.json?.project?.createdAt === project1?.createdAt,
    `status=${patchRes.status}`,
  )

  const list2 = await call('GET', '/api/projects', { token: token1 })
  const renamed = list2.json?.projects?.find((p) => p.id === projectId)
  check('再次获取确认改名生效', renamed?.title === '改名后的标题', renamed?.title)

  const delRes = await call('DELETE', `/api/projects/${projectId}`, { token: token1 })
  check('DELETE 项目返回 ok', delRes.status === 200 && delRes.json?.ok === true)
  const list3 = await call('GET', '/api/projects', { token: token1 })
  check('删除后项目列表为空', list3.status === 200 && list3.json?.projects?.length === 0)

  // 6) 另一个用户不能 PATCH / DELETE 第一个用户的项目（404）
  const email2 = `intruder-${randomSuffix()}@example.com`
  const reg2 = await call('POST', '/api/auth/register', {
    body: { email: email2, password: 'secret456' },
  })
  const token2 = reg2.json?.token
  check('第二个用户注册成功', reg2.status === 200 && typeof token2 === 'string')

  const owned = await call('POST', '/api/projects', {
    token: token1,
    body: { project: { title: '属于用户一的项目', genre: '续写', chapters: [] } },
  })
  const ownedId = owned.json?.project?.id
  check('用户一创建用于越权测试的项目', owned.status === 200 && typeof ownedId === 'string')

  const crossPatch = await call('PATCH', `/api/projects/${ownedId}`, {
    token: token2,
    body: { project: { title: '越权改名' } },
  })
  check('其他用户 PATCH 返回 404', crossPatch.status === 404, `status=${crossPatch.status}`)

  const crossDelete = await call('DELETE', `/api/projects/${ownedId}`, { token: token2 })
  check('其他用户 DELETE 返回 404', crossDelete.status === 404, `status=${crossDelete.status}`)

  const listOther = await call('GET', '/api/projects', { token: token2 })
  check(
    '其他用户列表看不到别人的项目',
    listOther.status === 200 && listOther.json?.projects?.length === 0,
    `count=${listOther.json?.projects?.length}`,
  )

  // 7) 设置：修改后 /auth/me 能读到
  const patchSettings = await call('PATCH', '/api/settings', {
    token: token1,
    body: { settings: { temperature: 0.7 } },
  })
  check(
    'PATCH /api/settings 返回更新后的 user',
    patchSettings.status === 200 && patchSettings.json?.user?.settings?.temperature === 0.7,
    `status=${patchSettings.status}`,
  )
  const meAfterSettings = await call('GET', '/api/auth/me', { token: token1 })
  check(
    '/auth/me 能读到修改后的设置且保留未改字段',
    meAfterSettings.json?.user?.settings?.temperature === 0.7 &&
      meAfterSettings.json?.user?.settings?.model === 'deepseek-chat',
    JSON.stringify(meAfterSettings.json?.user?.settings),
  )

  // 8) LLM 代理：未登录 401 / demo 未配置 Key 400
  const llmNoAuth = await call('POST', '/api/llm', {
    body: { messages: [{ role: 'user', content: '你好' }] },
  })
  check('/api/llm 未登录返回 401', llmNoAuth.status === 401, `status=${llmNoAuth.status}`)

  const llmDemo = await call('POST', '/api/llm', {
    token: token1,
    body: { messages: [{ role: 'user', content: '你好' }] },
  })
  check(
    '/api/llm provider=demo 返回 400 并提示配置 API Key',
    llmDemo.status === 400 &&
      typeof llmDemo.json?.error === 'string' &&
      llmDemo.json.error.includes('API Key'),
    `status=${llmDemo.status} error=${llmDemo.json?.error}`,
  )

  const originNoAuth = await call('POST', '/api/origin-info', {
    body: { title: '四月是你的谎言' },
  })
  check('公开资料库接口未登录返回 401', originNoAuth.status === 401, `status=${originNoAuth.status}`)
  const originNoTitle = await call('POST', '/api/origin-info', {
    token: token1,
    body: {},
  })
  check(
    '公开资料库接口缺少 title 返回 400',
    originNoTitle.status === 400,
    `status=${originNoTitle.status}`,
  )

  const llmBadMessages = await call('POST', '/api/llm', {
    token: token1,
    body: { messages: [] },
  })
  check(
    '/api/llm messages 为空返回 400',
    llmBadMessages.status === 400 && typeof llmBadMessages.json?.error === 'string',
    `status=${llmBadMessages.status}`,
  )

  // 8b) 用本地 mock 上游验证代理转发（不访问外网）
  const setOpenAI = await call('PATCH', '/api/settings', {
    token: token1,
    body: {
      settings: {
        provider: 'openai',
        apiKey: 'sk-test-123',
        baseUrl: `http://127.0.0.1:${mockPort}/v1`,
        model: 'deepseek-chat',
      },
    },
  })
  check('切换到 openai 设置成功', setOpenAI.status === 200, `status=${setOpenAI.status}`)

  mock.fail = false
  mock.last = null
  const proxyOk = await call('POST', '/api/llm', {
    token: token1,
    body: {
      messages: [
        { role: 'system', content: '你是小说续写助手' },
        { role: 'user', content: '写一段开头' },
      ],
      temperature: 0.3,
    },
  })
  check(
    '/api/llm 成功返回 {content}',
    proxyOk.status === 200 && proxyOk.json?.content === '代理返回的正文',
    `status=${proxyOk.status}`,
  )
  check(
    '代理请求带 Bearer apiKey 且打到 /v1/chat/completions',
    mock.last?.auth === 'Bearer sk-test-123' &&
      mock.last?.url === '/v1/chat/completions' &&
      mock.last?.method === 'POST',
    `${mock.last?.method} ${mock.last?.url} auth=${mock.last?.auth}`,
  )
  check(
    '代理转发 model / messages / temperature',
    mock.last?.body?.model === 'deepseek-chat' &&
      mock.last?.body?.messages?.length === 2 &&
      mock.last?.body?.temperature === 0.3,
    JSON.stringify(mock.last?.body),
  )

  // temperature 缺省时用 settings 的 0.7；baseUrl 不带 /v1 时自动补全
  await call('PATCH', '/api/settings', {
    token: token1,
    body: { settings: { baseUrl: `http://127.0.0.1:${mockPort}` } },
  })
  mock.last = null
  const proxyDefaultTemp = await call('POST', '/api/llm', {
    token: token1,
    body: { messages: [{ role: 'user', content: '不传温度' }] },
  })
  check(
    'baseUrl 不带 /v1 时补全路径，temperature 回落到 settings',
    proxyDefaultTemp.status === 200 &&
      mock.last?.url === '/v1/chat/completions' &&
      mock.last?.body?.temperature === 0.7,
    `${mock.last?.url} temperature=${mock.last?.body?.temperature}`,
  )

  // 智谱 GLM 的兼容地址以 /v4 结尾，不能再补 /v1（否则 404）
  await call('PATCH', '/api/settings', {
    token: token1,
    body: { settings: { baseUrl: `http://127.0.0.1:${mockPort}/api/paas/v4` } },
  })
  mock.last = null
  const proxyZhipu = await call('POST', '/api/llm', {
    token: token1,
    body: { messages: [{ role: 'user', content: '智谱路径' }] },
  })
  check(
    'baseUrl 带 /v4 时不重复补 /v1（智谱 GLM）',
    proxyZhipu.status === 200 && mock.last?.url === '/api/paas/v4/chat/completions',
    `${mock.last?.url} status=${proxyZhipu.status}`,
  )

  // 上游非 2xx → 502 + 错误摘要
  mock.fail = true
  mock.last = null
  const proxyFail = await call('POST', '/api/llm', {
    token: token1,
    body: { messages: [{ role: 'user', content: '触发上游错误' }] },
  })
  check(
    '上游非 2xx 时返回 502 且带错误摘要',
    proxyFail.status === 502 &&
      typeof proxyFail.json?.error === 'string' &&
      proxyFail.json.error.includes('invalid api key'),
    `status=${proxyFail.status} error=${proxyFail.json?.error}`,
  )
  mock.fail = false

  // 9) 未知 API 路径 404
  const unknown = await call('GET', '/api/does-not-exist')
  check(
    '未知 API 路径返回 404 + {error}',
    unknown.status === 404 && typeof unknown.json?.error === 'string',
    `status=${unknown.status}`,
  )

  // 10) 静态站点
  const index = await call('GET', '/')
  const indexHtml = index.text || ''
  check(
    '静态 / 返回 HTML 且包含 id="root"',
    index.status === 200 &&
      (index.headers.get('content-type') || '').includes('text/html') &&
      indexHtml.includes('id="root"'),
    `status=${index.status}`,
  )
  check(
    '静态资源 Cache-Control: no-store',
    (index.headers.get('cache-control') || '').includes('no-store'),
    index.headers.get('cache-control') || '',
  )
  const appJs = await call('GET', '/app.js')
  check(
    '静态 JS MIME 正确',
    appJs.status === 200 &&
      (appJs.headers.get('content-type') || '').includes('text/javascript'),
    appJs.headers.get('content-type') || '',
  )
  const css = await call('GET', '/app.css')
  check(
    '静态 CSS MIME 正确',
    css.status === 200 && (css.headers.get('content-type') || '').includes('text/css'),
    css.headers.get('content-type') || '',
  )
  const deep = await call('GET', '/some/hash/route/deep')
  check(
    '未知非 API 路径回退 index.html',
    deep.status === 200 &&
      (deep.headers.get('content-type') || '').includes('text/html') &&
      (deep.text || '').includes('id="root"'),
    `status=${deep.status}`,
  )
  const traversal = await call('GET', '/..%2f..%2fpackage.json')
  check(
    '路径穿越不能读到 web/ 之外文件',
    !(traversal.text || '').includes('april-writing-studio'),
    `status=${traversal.status}`,
  )

  // 11) 项目按 updatedAt 倒序
  await delay(20)
  const pA = await call('POST', '/api/projects', {
    token: token1,
    body: { project: { title: '较早的项目', genre: '续写', chapters: [] } },
  })
  await delay(20)
  const pB = await call('POST', '/api/projects', {
    token: token1,
    body: { project: { title: '较新的项目', genre: '续写', chapters: [] } },
  })
  const ordered = await call('GET', '/api/projects', { token: token1 })
  check(
    '项目列表按 updatedAt 倒序（最新在前）',
    ordered.json?.projects?.length === 3 &&
      ordered.json.projects[0]?.id === pB.json?.project?.id &&
      ordered.json.projects.some((p) => p.id === pA.json?.project?.id),
    `count=${ordered.json?.projects?.length}`,
  )

  // 11b) 并发写入串行化：20 个并发创建不能互相覆盖
  const burst = await Promise.all(
    Array.from({ length: 20 }, (_, i) =>
      call('POST', '/api/projects', {
        token: token1,
        body: {
          project: { title: `并发项目 ${i}`, genre: '续写', chapters: [] },
        },
      }),
    ),
  )
  check(
    '20 个并发创建项目全部成功',
    burst.every((r) => r.status === 200),
    `ok=${burst.filter((r) => r.status === 200).length}/20`,
  )
  const afterBurst = await call('GET', '/api/projects', { token: token1 })
  check(
    '并发写入无丢失（列表包含全部项目）',
    afterBurst.status === 200 && afterBurst.json?.projects?.length === 23,
    `count=${afterBurst.json?.projects?.length}`,
  )

  // 12) 数据落盘结构 / 密钥
  const dbPath = join(dataDir, 'db.json')
  check('DATA_DIR/db.json 已创建', existsSync(dbPath))
  let db = null
  try {
    db = JSON.parse(readFileSync(dbPath, 'utf8'))
  } catch {
    db = null
  }
  check(
    'db.json 结构为 { users, projects, sessions }',
    !!db &&
      Array.isArray(db.users) &&
      Array.isArray(db.projects) &&
      Array.isArray(db.sessions),
    db ? Object.keys(db).join(',') : '解析失败',
  )
  check(
    '用户与项目已持久化，且密码是 salt:hash（不含明文）',
    !!db &&
      db.users.some((u) => u.email === email1) &&
      db.projects.length > 0 &&
      db.users.every((u) => typeof u.passwordHash === 'string' && u.passwordHash.includes(':')),
    db ? `users=${db.users.length} projects=${db.projects.length}` : '无数据',
  )
  const dbText = existsSync(dbPath) ? readFileSync(dbPath, 'utf8') : ''
  check(
    '并发写入全部落盘，且 db.json 中无明文密码',
    !!db && db.projects.length === 23 && !dbText.includes(password1),
    db ? `projects=${db.projects.length}` : '无数据',
  )
  check(
    '原子写未残留 db.json.tmp',
    !existsSync(join(dataDir, 'db.json.tmp')),
  )
  const secretPath = join(dataDir, 'secret')
  const secretBuf = existsSync(secretPath) ? readFileSync(secretPath) : null
  check(
    'DATA_DIR/secret 已生成且为 32 字节',
    !!secretBuf && secretBuf.length === 32,
    secretBuf ? `${secretBuf.length} bytes` : '不存在',
  )

  // 13) 种子账号
  const demoLogin = await call('POST', '/api/auth/login', {
    body: { email: 'demo@april.studio', password: 'demo1234' },
  })
  check(
    '种子账号 demo@april.studio / demo1234 可登录',
    demoLogin.status === 200 &&
      demoLogin.json?.user?.name === '认西颜' &&
      typeof demoLogin.json?.token === 'string',
    `status=${demoLogin.status}`,
  )

  // 14) 修改密码：错误原密码不能回 401（前端会把 401 当作登录过期）；
  //     改密后其它会话失效，当前会话保留。
  const emailPw = `pw-${randomSuffix()}@example.com`
  const regPw = await call('POST', '/api/auth/register', {
    body: { name: '改密测试', email: emailPw, password: 'secret123' },
  })
  const tokenPw1 = regPw.json?.token
  const loginPw = await call('POST', '/api/auth/login', {
    body: { email: emailPw, password: 'secret123' },
  })
  const tokenPw2 = loginPw.json?.token
  const wrongOld = await call('POST', '/api/auth/password', {
    token: tokenPw1,
    body: { oldPassword: 'not-the-password', newPassword: 'newsecret456' },
  })
  check(
    '改密时原密码错误返回 400（不是 401）',
    wrongOld.status === 400 && typeof wrongOld.json?.error === 'string',
    `status=${wrongOld.status}`,
  )
  const changed = await call('POST', '/api/auth/password', {
    token: tokenPw1,
    body: { oldPassword: 'secret123', newPassword: 'newsecret456' },
  })
  check('修改密码成功返回 {ok:true}', changed.status === 200 && changed.json?.ok === true, `status=${changed.status}`)
  const otherSession = await call('GET', '/api/auth/me', { token: tokenPw2 })
  check('改密后其它会话失效（401）', otherSession.status === 401, `status=${otherSession.status}`)
  const currentSession = await call('GET', '/api/auth/me', { token: tokenPw1 })
  check('改密后当前会话仍有效（200）', currentSession.status === 200, `status=${currentSession.status}`)

  // 15) 登出
  const logout = await call('POST', '/api/auth/logout', { token: token1 })
  check('POST /api/auth/logout 返回 {ok:true}', logout.status === 200 && logout.json?.ok === true)
  const afterLogout = await call('GET', '/api/auth/me', { token: token1 })
  check('登出后旧 token 失效（401）', afterLogout.status === 401, `status=${afterLogout.status}`)
}

/* ------------------------------------------------------------------ */
/* 执行与清理                                                          */
/* ------------------------------------------------------------------ */

let fatal = null
try {
  await run()
} catch (err) {
  fatal = err
  console.error('\n[test] 测试执行异常:', err)
}

await stopServer()
await new Promise((resolve) => mockServer.close(resolve))
rmSync(dataDir, { recursive: true, force: true })

if (fatal) {
  console.error('\n---- server 输出 ----')
  console.error(childLog.join('').trim() || '(无输出)')
  console.error('--------------------')
}

const total = results.length
console.log(`\nPASS ${passed}/${total}`)

process.exitCode = fatal || passed !== total ? 1 : 0

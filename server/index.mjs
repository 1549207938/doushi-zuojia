/**
 * 都是作家 · 零依赖后端
 *
 * - 注册 / 登录（scrypt + HMAC token）
 * - 项目云同步（JSON 文件存储，原子写 + 串行化）
 * - LLM 服务端代理（避开浏览器 CORS）
 * - 静态站点服务（web/）
 *
 * 启动：node server/index.mjs
 * 环境变量：HOST（默认 127.0.0.1）、PORT（默认 4173）、DATA_DIR（默认 <项目根>/data）
 */
import { createServer } from 'node:http'
import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { execFile } from 'node:child_process'
import { lookup } from 'node:dns/promises'
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { isIP } from 'node:net'
import { tmpdir } from 'node:os'
import { extname, join, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { unzipSync, strFromU8 } from 'fflate'

import {
  createToken,
  hashPassword,
  hashToken,
  loadSecret,
  verifyPassword,
  verifyToken,
} from './auth.mjs'
import { JsonStore } from './db.mjs'
import { collectOriginInfo } from './origin.mjs'
import { extractArticle, extractChapterLinks, findTocUrl } from './readability.mjs'
import { collectReaderNovel, matchReaderPage } from './reader-spa.mjs'

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const WEB_ROOT = join(ROOT, 'web')
const DATA_DIR = process.env.DATA_DIR
  ? resolve(process.env.DATA_DIR)
  : join(ROOT, 'data')
const HOST = process.env.HOST || '127.0.0.1'
const PORT = Number(process.env.PORT || 4173)

const MAX_BODY_BYTES = 20 * 1024 * 1024 // 20MB
const LLM_TIMEOUT_MS = 180_000 // 180s

const DEMO_EMAIL = 'demo@april.studio'
const DEMO_PASSWORD = 'demo1234'
const DEMO_NAME = '认西颜'

const EMAIL_RE = /^\S+@\S+\.\S+$/
const PROJECT_ID_RE = /^\/api\/projects\/([^/]+)$/

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.ttf': 'font/ttf',
  '.txt': 'text/plain; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
}

const store = new JsonStore(DATA_DIR)
/** @type {Buffer | null} */
let secret = null

/* ------------------------------------------------------------------ */
/* 通用工具                                                            */
/* ------------------------------------------------------------------ */

class HttpError extends Error {
  constructor(status, message) {
    super(message)
    this.name = 'HttpError'
    this.status = status
  }
}

const isPlainObject = (v) =>
  typeof v === 'object' && v !== null && !Array.isArray(v)

const normEmail = (v) => String(v ?? '').trim().toLowerCase()

const defaultSettings = () => ({
  provider: 'openai',
  baseUrl: 'https://api.deepseek.com',
  apiKey: '',
  model: 'deepseek-chat',
  temperature: 0.85,
})

/** 对外返回的 user：去掉 passwordHash，API Key 只回传是否已配置。 */
function publicUser(user) {
  const { passwordHash, library, ...safe } = user
  const settings = isPlainObject(safe.settings) ? safe.settings : {}
  return {
    ...safe,
    settings: {
      ...settings,
      apiKey: '',
      apiKeySet: Boolean(settings.apiKey),
    },
  }
}

function sendJson(res, status, payload) {
  if (res.writableEnded) return
  const body = Buffer.from(JSON.stringify(payload))
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': body.length,
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  })
  res.end(body)
}

function requireMethod(req, allowed) {
  const method = String(req.method || 'GET').toUpperCase()
  if (!allowed.includes(method)) {
    throw new HttpError(405, `方法不允许，请使用 ${allowed.join(' / ')}`)
  }
  return method
}

/** 读取并解析 JSON 请求体，上限 20MB。 */
function readJsonBody(req) {
  return new Promise((resolvePromise, rejectPromise) => {
    let settled = false
    const fail = (err) => {
      if (settled) return
      settled = true
      rejectPromise(err)
    }
    const done = (value) => {
      if (settled) return
      settled = true
      resolvePromise(value)
    }

    const declared = Number(req.headers['content-length'])
    if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) {
      req.resume()
      fail(new HttpError(413, '请求体超过 20MB 上限'))
      return
    }

    let size = 0
    const chunks = []
    req.on('data', (chunk) => {
      if (settled) return
      size += chunk.length
      if (size > MAX_BODY_BYTES) {
        chunks.length = 0
        req.resume()
        fail(new HttpError(413, '请求体超过 20MB 上限'))
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8').trim()
      if (!raw) {
        done(undefined)
        return
      }
      try {
        done(JSON.parse(raw))
      } catch {
        fail(new HttpError(400, '请求体不是合法 JSON'))
      }
    })
    req.on('error', () => fail(new HttpError(400, '请求体读取失败')))
    req.on('aborted', () => fail(new HttpError(400, '请求已中断')))
  })
}

function getBearerToken(req) {
  const header = req.headers.authorization
  if (typeof header !== 'string') return null
  const match = /^Bearer\s+(.+)$/i.exec(header.trim())
  if (!match) return null
  return match[1].trim() || null
}

/** 认证中间件：成功返回 { user, token }，失败抛 401。
 *  token 签名有效还不够，必须能在 sessions 里找到对应记录：
 *  这样「退出登录」和「改密后踢掉其它会话」才真正生效。
 */
function requireAuth(req) {
  const token = getBearerToken(req)
  if (!token) throw new HttpError(401, '未登录或登录已过期')
  const payload = verifyToken(secret, token)
  if (!payload) throw new HttpError(401, '未登录或登录已过期')
  const digest = hashToken(token)
  const db = store.read()
  const session = db.sessions.find((s) => s.tokenHash === digest)
  if (
    !session ||
    session.uid !== payload.uid ||
    (typeof session.expiresAt === 'number' && session.expiresAt <= Date.now())
  ) {
    throw new HttpError(401, '未登录或登录已过期')
  }
  const user = db.users.find((u) => u.id === payload.uid)
  if (!user) throw new HttpError(401, '用户不存在或登录已过期')
  return { user, token, payload }
}

function pruneSessions(db, now = Date.now()) {
  db.sessions = db.sessions.filter(
    (s) => typeof s.expiresAt !== 'number' || s.expiresAt > now,
  )
}

function newSession(token, uid, now, exp) {
  return {
    id: randomUUID(),
    uid,
    tokenHash: hashToken(token),
    createdAt: now,
    expiresAt: exp,
  }
}

function readString(value, field, { required = false, max = 10000 } = {}) {
  if (value === undefined || value === null) {
    if (required) throw new HttpError(400, `缺少 ${field}`)
    return undefined
  }
  if (typeof value !== 'string') throw new HttpError(400, `${field} 必须是字符串`)
  if (value.length > max) throw new HttpError(400, `${field} 过长`)
  return value
}

/* ------------------------------------------------------------------ */
/* 认证相关 handler                                                    */
/* ------------------------------------------------------------------ */

async function handleRegister(req, res) {
  requireMethod(req, ['POST'])
  const body = await readJsonBody(req)
  if (!isPlainObject(body)) throw new HttpError(400, '请求体必须是 JSON 对象')

  const email = normEmail(readString(body.email, 'email', { required: true, max: 254 }))
  const password = readString(body.password, 'password', { required: true, max: 4096 })
  const rawName = readString(body.name, 'name', { max: 120 }) ?? ''

  if (!EMAIL_RE.test(email)) throw new HttpError(400, '请输入有效的邮箱地址')
  if (password.length < 6) throw new HttpError(400, '密码至少需要 6 位')
  const name = rawName.trim() || email.split('@')[0]

  const now = Date.now()
  const user = {
    id: randomUUID(),
    email,
    name,
    passwordHash: hashPassword(password),
    settings: defaultSettings(),
    createdAt: now,
  }
  const { token, exp } = createToken(secret, user.id, now)

  await store.mutate((db) => {
    if (db.users.some((u) => normEmail(u.email) === email)) {
      throw new HttpError(409, '这个邮箱已经注册过了')
    }
    db.users.push(user)
    pruneSessions(db, now)
    db.sessions.push(newSession(token, user.id, now, exp))
  })

  sendJson(res, 200, { token, user: publicUser(user) })
}

async function handleLogin(req, res) {
  requireMethod(req, ['POST'])
  const body = await readJsonBody(req)
  if (!isPlainObject(body)) throw new HttpError(400, '请求体必须是 JSON 对象')

  const email = normEmail(readString(body.email, 'email', { required: true, max: 254 }))
  const password = readString(body.password, 'password', { required: true, max: 4096 })
  if (!email || !password) throw new HttpError(400, '请输入邮箱和密码')

  const user = store.read().users.find((u) => normEmail(u.email) === email)
  if (!user || !verifyPassword(password, user.passwordHash)) {
    throw new HttpError(401, '邮箱或密码不正确')
  }

  const now = Date.now()
  const { token, exp } = createToken(secret, user.id, now)
  await store.mutate((db) => {
    pruneSessions(db, now)
    db.sessions.push(newSession(token, user.id, now, exp))
  })

  sendJson(res, 200, { token, user: publicUser(user) })
}

async function handleMe(req, res) {
  requireMethod(req, ['GET', 'HEAD'])
  const { user } = requireAuth(req)
  sendJson(res, 200, { user: publicUser(user) })
}

async function handleLogout(req, res) {
  requireMethod(req, ['POST'])
  const { token } = requireAuth(req)
  const digest = hashToken(token)
  await store.mutate((db) => {
    db.sessions = db.sessions.filter((s) => s.tokenHash !== digest)
  })
  sendJson(res, 200, { ok: true })
}


async function handleChangePassword(req, res) {
  requireMethod(req, ['POST'])
  const { user, token } = requireAuth(req)
  const body = await readJsonBody(req)
  if (!isPlainObject(body)) throw new HttpError(400, '请求体必须是 JSON 对象')
  const oldPassword = readString(body.oldPassword, 'oldPassword', { required: true, max: 4096 })
  const newPassword = readString(body.newPassword, 'newPassword', { required: true, max: 4096 })
  if (!oldPassword || !newPassword) throw new HttpError(400, '请填写原密码与新密码')
  if (newPassword.length < 6) throw new HttpError(400, '新密码至少 6 位')

  await store.mutate((db) => {
    const target = db.users.find((u) => u.id === user.id)
    if (!target) throw new HttpError(401, '用户不存在或登录已过期')
    if (!verifyPassword(oldPassword, target.passwordHash)) {
      // 这里不能用 401：前端的 401 处理会清 token 并强制退出登录。
      throw new HttpError(400, '原密码不正确')
    }
    target.passwordHash = hashPassword(newPassword)
    // 改密后让其它会话失效（保留当前 token 对应的会话）
    // 注意：会话记录的用户字段是 uid，不是 userId。
    const digest = hashToken(token)
    db.sessions = db.sessions.filter(
      (x) => x.uid !== user.id || x.tokenHash === digest,
    )
  })

  sendJson(res, 200, { ok: true })
}

/* ------------------------------------------------------------------ */
/* 设置                                                                */
/* ------------------------------------------------------------------ */

const SETTINGS_STRING_KEYS = ['baseUrl', 'apiKey', 'model']

/** 校验设置补丁（只接受 UserSettings 已知字段，未提供的字段保留原值）。 */
function normalizeSettingsPatch(settings) {
  if (!isPlainObject(settings)) {
    throw new HttpError(400, 'settings 必须是 JSON 对象')
  }
  const patch = {}
  for (const key of SETTINGS_STRING_KEYS) {
    if (settings[key] === undefined) continue
    if (typeof settings[key] !== 'string') {
      throw new HttpError(400, `settings.${key} 必须是字符串`)
    }
    // 空字符串表示「不修改已保存的 Key」，避免前端拿不到明文后把它清空
    if (key === 'apiKey' && settings[key] === '') continue
    patch[key] = settings[key]
  }
  if (settings.provider !== undefined) {
    if (typeof settings.provider !== 'string') {
      throw new HttpError(400, 'settings.provider 必须是字符串')
    }
    if (settings.provider !== 'demo' && settings.provider !== 'openai') {
      throw new HttpError(400, "settings.provider 只能是 'demo' 或 'openai'")
    }
    patch.provider = settings.provider
  }
  if (settings.temperature !== undefined) {
    if (typeof settings.temperature !== 'number' || !Number.isFinite(settings.temperature)) {
      throw new HttpError(400, 'settings.temperature 必须是数字')
    }
    patch.temperature = settings.temperature
  }
  return patch
}

async function handlePatchAccount(req, res) {
  requireMethod(req, ['PATCH'])
  const { user } = requireAuth(req)
  const body = await readJsonBody(req)
  if (!isPlainObject(body)) throw new HttpError(400, '请求体必须是 JSON 对象')
  const name = readString(body.name, '昵称', { required: true, max: 40 }).trim()
  if (!name) throw new HttpError(400, '昵称不能为空')
  const updated = await store.mutate((db) => {
    const target = db.users.find((u) => u.id === user.id)
    if (!target) throw new HttpError(401, '用户不存在或登录已过期')
    target.name = name
    return target
  })
  sendJson(res, 200, { user: publicUser(updated) })
}

function normalizeLibraryBooks(raw) {
  if (!Array.isArray(raw)) throw new HttpError(400, 'books 必须是数组')
  if (raw.length > 300) throw new HttpError(400, '收藏书籍过多（上限 300 本）')
  return raw.map((b, i) => {
    if (!isPlainObject(b)) throw new HttpError(400, `books[${i}] 必须是对象`)
    const chapters = Array.isArray(b.chapters) ? b.chapters : []
    if (chapters.length > 3000) throw new HttpError(400, '单本书章节过多（上限 3000 章）')
    return {
      id: String(b.id || randomUUID()),
      title: String(b.title || '未命名').slice(0, 120),
      author: String(b.author || '').slice(0, 80),
      genre: String(b.genre || '').slice(0, 60),
      intro: String(b.intro || '').slice(0, 4000),
      sourceLabel: String(b.sourceLabel || '').slice(0, 80),
      sourceUrl: String(b.sourceUrl || '').slice(0, 1000),
      createdAt: Number(b.createdAt) || Date.now(),
      updatedAt: Number(b.updatedAt) || Date.now(),
      chapters: chapters.map((c, j) => ({
        chapter: Number(c?.chapter) || j + 1,
        title: String(c?.title || '').slice(0, 120),
        text: String(c?.text || ''),
        published: Boolean(c?.published),
      })),
    }
  })
}

async function handleGetLibrary(req, res) {
  requireMethod(req, ['GET', 'HEAD'])
  const { user } = requireAuth(req)
  sendJson(res, 200, { books: Array.isArray(user.library) ? user.library : [] })
}

async function handlePutLibrary(req, res) {
  requireMethod(req, ['PUT'])
  const { user } = requireAuth(req)
  const body = await readJsonBody(req)
  if (!isPlainObject(body)) throw new HttpError(400, '请求体必须是 JSON 对象')
  const books = normalizeLibraryBooks(body.books)
  await store.mutate((db) => {
    const target = db.users.find((u) => u.id === user.id)
    if (!target) throw new HttpError(401, '用户不存在或登录已过期')
    target.library = books
    return target
  })
  sendJson(res, 200, { ok: true, count: books.length })
}

async function handlePatchSettings(req, res) {
  requireMethod(req, ['PATCH'])
  const { user } = requireAuth(req)
  const body = await readJsonBody(req)
  if (!isPlainObject(body)) throw new HttpError(400, '请求体必须是 JSON 对象')
  const patch = normalizeSettingsPatch(body.settings)

  const updated = await store.mutate((db) => {
    const target = db.users.find((u) => u.id === user.id)
    if (!target) throw new HttpError(401, '用户不存在或登录已过期')
    target.settings = { ...target.settings, ...patch }
    return target
  })

  sendJson(res, 200, { user: publicUser(updated) })
}

/* ------------------------------------------------------------------ */
/* 项目                                                                */
/* ------------------------------------------------------------------ */

function sortProjects(projects) {
  return [...projects].sort(
    (a, b) => (Number(b.updatedAt) || 0) - (Number(a.updatedAt) || 0),
  )
}

async function handleListProjects(req, res) {
  requireMethod(req, ['GET', 'HEAD'])
  const { user } = requireAuth(req)
  const projects = sortProjects(
    store.read().projects.filter((p) => p.userId === user.id),
  )
  sendJson(res, 200, { projects })
}

async function handleCreateProject(req, res) {
  requireMethod(req, ['POST'])
  const { user } = requireAuth(req)
  const body = await readJsonBody(req)
  if (!isPlainObject(body)) throw new HttpError(400, '请求体必须是 JSON 对象')
  if (!isPlainObject(body.project)) throw new HttpError(400, 'project 必须是 JSON 对象')

  const input = body.project
  const now = Date.now()
  const requestedId = typeof input.id === 'string' ? input.id.trim() : ''
  const id = requestedId || randomUUID()

  const project = await store.mutate((db) => {
    const existingIndex = db.projects.findIndex((p) => p.id === id)
    if (existingIndex >= 0) {
      const existing = db.projects[existingIndex]
      if (existing.userId !== user.id) {
        throw new HttpError(409, '项目 ID 已存在')
      }
      // 同一用户重复提交同一个 id：按云同步语义覆盖，保留 createdAt
      const next = {
        ...input,
        id,
        userId: user.id,
        createdAt: existing.createdAt,
        updatedAt: now,
      }
      db.projects[existingIndex] = next
      return next
    }
    const next = {
      ...input,
      id,
      userId: user.id,
      createdAt: now,
      updatedAt: now,
    }
    db.projects.push(next)
    return next
  })

  sendJson(res, 200, { project })
}

async function handleGetProject(req, res, id) {
  requireMethod(req, ['GET', 'HEAD'])
  const { user } = requireAuth(req)
  const project = store
    .read()
    .projects.find((p) => p.id === id && p.userId === user.id)
  if (!project) throw new HttpError(404, '项目不存在')
  sendJson(res, 200, { project })
}

async function handleUpdateProject(req, res, id) {
  requireMethod(req, ['PATCH'])
  const { user } = requireAuth(req)
  const body = await readJsonBody(req)
  if (!isPlainObject(body)) throw new HttpError(400, '请求体必须是 JSON 对象')
  if (!isPlainObject(body.project)) throw new HttpError(400, 'project 必须是 JSON 对象')

  const now = Date.now()
  const updated = await store.mutate((db) => {
    const index = db.projects.findIndex(
      (p) => p.id === id && p.userId === user.id,
    )
    if (index < 0) throw new HttpError(404, '项目不存在')
    const prev = db.projects[index]
    // 整份替换：id / userId / createdAt 由服务端强制，updatedAt 刷新
    const next = {
      ...body.project,
      id: prev.id,
      userId: user.id,
      createdAt: prev.createdAt,
      updatedAt: now,
    }
    db.projects[index] = next
    return next
  })

  sendJson(res, 200, { project: updated })
}

async function handleDeleteProject(req, res, id) {
  requireMethod(req, ['DELETE'])
  const { user } = requireAuth(req)
  await store.mutate((db) => {
    const index = db.projects.findIndex(
      (p) => p.id === id && p.userId === user.id,
    )
    if (index < 0) throw new HttpError(404, '项目不存在')
    db.projects.splice(index, 1)
  })
  sendJson(res, 200, { ok: true })
}

/* ------------------------------------------------------------------ */
/* LLM 代理                                                            */
/* ------------------------------------------------------------------ */

/** 拼 OpenAI 兼容的 chat completions 地址。
 *  - baseUrl 已经以 /chat/completions 结尾：原样使用
 *  - baseUrl 已带版本段（/v1、/v4、/v1beta 等）：只补 /chat/completions
 *    （智谱 GLM 的兼容地址就是 /api/paas/v4/chat/completions，不能再加 /v1）
 *  - 其余情况：补 /v1/chat/completions
 */
function llmEndpoint(baseUrl) {
  const base = String(baseUrl ?? '').trim().replace(/\/+$/, '')
  if (!base) return ''
  if (/\/chat\/completions$/i.test(base)) return base
  if (/\/v\d+(?:\.\d+)?(?:beta)?$/i.test(base)) return `${base}/chat/completions`
  return `${base}/v1/chat/completions`
}

function summarizeUpstream(text, status) {
  const raw = String(text ?? '').trim()
  if (!raw) return `HTTP ${status}`
  try {
    const parsed = JSON.parse(raw)
    const msg =
      parsed?.error?.message ??
      parsed?.error ??
      parsed?.message ??
      parsed?.detail
    if (typeof msg === 'string' && msg.trim()) {
      return `HTTP ${status} · ${msg.trim().slice(0, 500)}`
    }
  } catch {
    // 非 JSON，直接用原文摘要
  }
  return `HTTP ${status} · ${raw.replace(/\s+/g, ' ').slice(0, 500)}`
}

async function handleLlm(req, res) {
  requireMethod(req, ['POST'])
  // 认证在代理之前：未登录直接 401，不读取/转发任何上游配置
  const { user } = requireAuth(req)

  const body = await readJsonBody(req)
  if (!isPlainObject(body)) throw new HttpError(400, '请求体必须是 JSON 对象')

  const messages = body.messages
  if (!Array.isArray(messages) || messages.length === 0) {
    throw new HttpError(400, 'messages 必须是非空数组')
  }
  const normalized = messages.map((m) => {
    if (!isPlainObject(m) || typeof m.role !== 'string' || typeof m.content !== 'string') {
      throw new HttpError(400, 'messages 每一项都必须包含字符串 role 与 content')
    }
    return { role: m.role, content: m.content }
  })

  const settings = isPlainObject(user.settings) ? user.settings : {}
  if (settings.provider === 'demo' || !settings.apiKey) {
    throw new HttpError(400, 'AI 服务待配置：请到「设置」填写 API Key（DeepSeek / OpenAI / 通义千问 / Kimi / 智谱等），保存后再试。')
  }
  const endpoint = llmEndpoint(settings.baseUrl)
  if (!endpoint) throw new HttpError(400, '未配置 Base URL')

  const payload = {
    model: settings.model || 'deepseek-chat',
    messages: normalized,
  }
  if (typeof body.temperature === 'number' && Number.isFinite(body.temperature)) {
    payload.temperature = body.temperature
  } else if (typeof settings.temperature === 'number' && Number.isFinite(settings.temperature)) {
    payload.temperature = settings.temperature
  }

  let upstream
  let lastErr
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      upstream = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${settings.apiKey}`,
        },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(LLM_TIMEOUT_MS),
      })
      break
    } catch (err) {
      lastErr = err
      if (attempt < 3) {
        await new Promise((r) => setTimeout(r, 600 * attempt))
        continue
      }
    }
  }
  if (!upstream) {
    const aborted =
      lastErr?.name === 'TimeoutError' || lastErr?.name === 'AbortError'
    throw new HttpError(
      502,
      aborted
        ? '模型服务响应超时（180 秒），请稍后重试；也可以检查 Base URL 或网络代理。'
        : '无法连接模型服务（网络/DNS/代理异常）。请检查设置里的 Base URL，或稍后重试。',
    )
  }

  let text = await upstream.text().catch(() => '')
  if (!upstream.ok && [502, 503, 504].includes(upstream.status)) {
    await new Promise((r) => setTimeout(r, 800))
    try {
      const retry = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${settings.apiKey}`,
        },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(LLM_TIMEOUT_MS),
      })
      if (retry.ok) {
        upstream = retry
        text = await retry.text().catch(() => '')
      }
    } catch {
      /* 保留原错误 */
    }
  }
  if (!upstream.ok) {
    const detail = summarizeUpstream(text, upstream.status)
    if (
      upstream.status === 402 ||
      /Insufficient Balance|insufficient_quota|余额不足/i.test(text)
    ) {
      throw new HttpError(
        402,
        '模型账户余额不足：请到 DeepSeek 控制台充值，或到「设置」更换 API Key；也可以先切换到演示模式继续编辑结构。充值后重试即可。',
      )
    }
    if (upstream.status === 401) {
      // 上游 Key 无效不是本站登录态失效，不能回 401：
      // 前端把任何 401 都当成 token 过期并强制退出登录。
      throw new HttpError(
        502,
        `API Key 无效或已过期：请到「设置」重新填写 Key。(${detail})`,
      )
    }
    if (upstream.status === 429) {
      throw new HttpError(
        429,
        '模型请求过于频繁或额度受限：请稍后重试，或检查账户额度。',
      )
    }
    throw new HttpError(502, `上游接口返回 ${detail}`)
  }

  let data
  try {
    data = JSON.parse(text)
  } catch {
    throw new HttpError(502, '上游返回的不是合法 JSON')
  }
  const content = data?.choices?.[0]?.message?.content
  if (typeof content !== 'string') {
    throw new HttpError(502, '上游响应缺少 choices[0].message.content')
  }
  sendJson(res, 200, { content })
}

/* ------------------------------------------------------------------ */
/* API 路由                                                            */
/* ------------------------------------------------------------------ */

function normalizeApiPath(pathname) {
  let path = pathname
  while (path.length > 1 && path.endsWith('/')) path = path.slice(0, -1)
  return path
}

function decodePathId(encoded) {
  try {
    return decodeURIComponent(encoded)
  } catch {
    throw new HttpError(400, '项目 ID 无效')
  }
}


/* ------------------------------------------------------------------ */
/* 文件导入                                                            */
/* ------------------------------------------------------------------ */

const execFileAsync = promisify(execFile)

function readRawBody(req) {
  return new Promise((resolvePromise, rejectPromise) => {
    let settled = false
    const fail = (err) => {
      if (settled) return
      settled = true
      rejectPromise(err)
    }
    const done = (value) => {
      if (settled) return
      settled = true
      resolvePromise(value)
    }
    const declared = Number(req.headers['content-length'])
    if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) {
      req.resume()
      fail(new HttpError(413, '文件超过 20MB 上限'))
      return
    }
    let size = 0
    const chunks = []
    req.on('data', (chunk) => {
      if (settled) return
      size += chunk.length
      if (size > MAX_BODY_BYTES) {
        chunks.length = 0
        req.resume()
        fail(new HttpError(413, '文件超过 20MB 上限'))
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => done(Buffer.concat(chunks)))
    req.on('error', () => fail(new HttpError(400, '文件读取失败')))
    req.on('aborted', () => fail(new HttpError(400, '上传已中断')))
  })
}

function safeDecodeURIComponent(value) {
  try {
    return decodeURIComponent(value)
  } catch {
    return value
  }
}

function decodeXmlEntities(text) {
  return text
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
}

/** 从 .docx（zip + word/document.xml）提取纯文本，跨平台可用 */

/* EPUB：按 OPF spine 顺序抽取章节文本 */
function extractEpubText(buffer) {
  let zip
  try {
    zip = unzipSync(new Uint8Array(buffer))
  } catch {
    throw new HttpError(400, 'EPUB 文件无法解压')
  }
  const dec = new TextDecoder('utf-8')
  const read = (name) => {
    const f = zip[name]
    return f ? dec.decode(f) : ''
  }

  let opfPath = ''
  const container = read('META-INF/container.xml')
  const cm = container.match(/full-path\s*=\s*["']([^"']+)["']/i)
  if (cm) opfPath = cm[1]

  let order = []
  if (opfPath) {
    const opf = read(opfPath)
    const base = opfPath.includes('/')
      ? opfPath.slice(0, opfPath.lastIndexOf('/') + 1)
      : ''
    const items = new Map()
    const itemRe = /<item\b([^>]*)\/?>/gi
    let m
    while ((m = itemRe.exec(opf))) {
      const attrs = m[1]
      const id = (attrs.match(/\bid\s*=\s*["']([^"']+)["']/i) || [])[1]
      const href = (attrs.match(/\bhref\s*=\s*["']([^"']+)["']/i) || [])[1]
      const type = (attrs.match(/\bmedia-type\s*=\s*["']([^"']+)["']/i) || [])[1]
      if (id && href) items.set(id, { href, type })
    }
    const spineRe = /<itemref\b([^>]*)\/?>/gi
    while ((m = spineRe.exec(opf))) {
      const idref = (m[1].match(/\bidref\s*=\s*["']([^"']+)["']/i) || [])[1]
      const it = items.get(idref)
      if (it) order.push(base + safeDecodeURIComponent(it.href))
    }
    if (!order.length) {
      for (const it of items.values()) {
        if (/html|xhtml/i.test(it.type || '') || /\.x?html?$/i.test(it.href)) {
          order.push(base + safeDecodeURIComponent(it.href))
        }
      }
    }
  }
  if (!order.length) {
    order = Object.keys(zip)
      .filter((n) => /\.x?html?$/i.test(n))
      .sort()
  }

  const parts = []
  order.forEach((name, i) => {
    const html = read(name)
    if (!html) return
    const t =
      (html.match(/<h[12][^>]*>([\s\S]*?)<\/h[12]>/i) || [])[1] ||
      (html.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1] ||
      ''
    const cleanTitle = stripHtml(t).replace(/\s+/g, ' ').trim().slice(0, 80)
    const heading = /^第[一二三四五六七八九十百千万两\d]+\s*[章节回]/.test(
      cleanTitle,
    )
      ? cleanTitle
      : `第 ${i + 1} 章 ${cleanTitle}`.trim()
    let body = stripHtml(html.replace(/<head[\s\S]*?<\/head>/gi, ''))
    while (cleanTitle && body.startsWith(cleanTitle)) {
      body = body.slice(cleanTitle.length).trim()
    }
    parts.push(`${heading}\n${body}`)
  })
  return parts.join('\n\n')
}

function extractDocxText(buffer) {
  let files
  try {
    files = unzipSync(new Uint8Array(buffer))
  } catch {
    throw new HttpError(400, '这个 .docx 文件无法解压，可能已损坏或不是 Word 文档')
  }
  const doc = files['word/document.xml']
  if (!doc) throw new HttpError(400, '这个 .docx 里没有找到正文')
  const xml = strFromU8(doc)
  const paragraphs = []
  for (const rawP of xml.split('</w:p>')) {
    const texts = []
    const re = /<w:t[^>]*>([\s\S]*?)<\/w:t>/g
    let m
    while ((m = re.exec(rawP))) texts.push(decodeXmlEntities(m[1]))
    const line = texts.join('').replace(/\s+$/g, '')
    if (line.trim()) paragraphs.push(line)
  }
  return paragraphs.join('\n\n')
}

/** 旧版 .doc：macOS 用 textutil 转换；其它平台提示转存 .docx */
async function extractDocText(buffer) {
  const dir = await mkdtemp(join(tmpdir(), 'april-doc-'))
  const file = join(dir, 'input.doc')
  try {
    await writeFile(file, buffer)
    const { stdout } = await execFileAsync(
      'textutil',
      ['-convert', 'txt', '-stdout', file],
      { maxBuffer: MAX_BODY_BYTES, timeout: 60_000 },
    )
    return stdout
  } catch (err) {
    if (err && err.code === 'ENOENT') {
      throw new HttpError(
        400,
        '服务器没有 textutil，无法解析旧版 .doc；请用 Word 另存为 .docx 或 .txt 后再导入',
      )
    }
    throw new HttpError(400, '解析 .doc failed：请确认文件没有损坏，或转存为 .docx')
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => {})
  }
}

async function handleImport(req, res) {
  requireMethod(req, ['POST'])
  requireAuth(req)
  const rawName = String(req.headers['x-filename'] || '')
  let filename = 'upload.txt'
  try {
    filename = decodeURIComponent(rawName) || filename
  } catch {
    filename = rawName || filename
  }
  const ext = extname(filename).toLowerCase()
  const buffer = await readRawBody(req)
  if (!buffer.length) throw new HttpError(400, '文件是空的')
  if (buffer.length > MAX_BODY_BYTES) throw new HttpError(413, '文件超过 20MB 上限')

  let text = ''
  if (ext === '.txt' || ext === '.md' || ext === '.markdown') {
    text = buffer.toString('utf8').replace(/^\uFEFF/, '')
  } else if (ext === '.docx') {
    text = extractDocxText(buffer)
  } else if (ext === '.doc') {
    text = await extractDocText(buffer)
  } else if (ext === '.epub') {
    text = extractEpubText(buffer)
  } else {
    throw new HttpError(
      400,
      '暂不支持这个格式，请使用 .epub / .doc / .docx / .txt / .md',
    )
  }

  text = text.replace(/\r\n/g, '\n').replace(/\u00a0/g, ' ').trim()
  if (!text) throw new HttpError(400, '没有从文件里读到正文')
  const chars = text.replace(/\s/g, '').length
  if (chars > 5_000_000) throw new HttpError(400, '文件太长（超过 500 万字），请拆分后导入')

  sendJson(res, 200, { filename, text, chars, ext })
}


/* ------------------------------------------------------------------ */
/* 按网址收集原作                                                        */
/* ------------------------------------------------------------------ */

function isPrivateHost(host) {
  const h = String(host || '').toLowerCase()
  if (!h) return true
  if (h === 'localhost' || h.endsWith('.localhost')) return true
  if (h === '::1' || h === '[::1]') return true
  if (/^127\./.test(h) || /^10\./.test(h) || /^192\.168\./.test(h)) return true
  if (/^172\.(1[6-9]|2\d|3[0-1])\./.test(h)) return true
  if (/^169\.254\./.test(h)) return true
  if (/^0\./.test(h)) return true
  if (/^\[?f[cd][0-9a-f]{2}:/i.test(h)) return true
  return false
}

/** 判断解析后的 IP 是否属于内网/保留地址（防 SSRF）。 */
function isPrivateIp(address) {
  const ip = String(address || '').trim().toLowerCase()
  const kind = isIP(ip)
  if (kind === 4) {
    const [a, b] = ip.split('.').map(Number)
    return (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 198 && (b === 18 || b === 19)) ||
      a >= 224
    )
  }
  if (kind === 6) {
    if (ip === '::' || ip === '::1') return true
    if (ip.startsWith('::ffff:')) return true // IPv4 映射地址，统一拒绝
    if (/^f[cd][0-9a-f]{2}:/.test(ip)) return true // fc00::/7
    if (/^fe[89ab][0-9a-f]:/.test(ip)) return true // fe80::/10
  }
  return false
}

/** 抓取前校验：字面量内网地址 + DNS 解析结果都要是公网地址。 */
async function assertPublicUrl(target) {
  if (isPrivateHost(target.hostname)) {
    throw new HttpError(400, '不支持内网地址')
  }
  const host = String(target.hostname).replace(/^\[/, '').replace(/\]$/, '')
  if (isIP(host)) {
    if (isPrivateIp(host)) throw new HttpError(400, '不支持内网地址')
    return
  }
  let records
  try {
    records = await lookup(host, { all: true, verbatim: true })
  } catch {
    throw new HttpError(502, '域名解析失败，请检查网址')
  }
  if (!records.length) throw new HttpError(502, '域名解析失败，请检查网址')
  if (records.some((r) => isPrivateIp(r.address))) {
    throw new HttpError(400, '不支持内网地址')
  }
}

function looksLikeNavOnly(text) {
  const compact = String(text).replace(/\s/g, '')
  if (compact.length >= 300) return false
  const hits = compact.match(
    /在线阅读|章节目录|目录|收藏|设置|字号|笔趣阁|首页|登录|上一章|下一章/g,
  )
  return (hits ? hits.length : 0) >= 5
}

function stripHtml(html) {
  let s = html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|h[1-6]|tr)>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
  s = s
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
  return s
    .split('\n')
    .map((line) => line.replace(/[ \t\u3000]+/g, ' ').trim())
    .filter((line) => line.length > 0)
    .join('\n')
}

/** 晋江章节页：去掉导航/工具栏，只留正文。 */
function extractJinjiangChapter(html) {
  const titleMatch = html.match(/\^([^^<]{1,40})\^/)
  const start = html.indexOf('class="noveltext')
  if (start < 0) return null
  let seg = html.slice(start)
  for (const end of ['插入书签', '作者有话说', '<div class="chapter']) {
    const i = seg.indexOf(end)
    if (i > 0) seg = seg.slice(0, i)
  }
  seg = seg
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
  let text = stripHtml(seg)
  const head = text.search(
    /(?:^|\n)\s*第\s*[0-9一二三四五六七八九十百千万两]+\s*[章节回]/,
  )
  if (head >= 0) text = text.slice(head)
  text = text
    .replace(/插入书签[\s\S]*$/, '')
    .replace(/作者有话说[\s\S]*$/, '')
    .trim()
  if (text.replace(/\s/g, '').length < 80) return null
  return { title: (titleMatch?.[1] || '').trim(), text }
}

const DESKTOP_UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36'
const MOBILE_UA =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 16_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16.6 Mobile/15E148 Safari/604.1'

function browserHeaders(ua, referer) {
  return {
    'User-Agent': ua,
    Accept:
      'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8',
    'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.6',
    'Cache-Control': 'no-cache',
    Pragma: 'no-cache',
    'Upgrade-Insecure-Requests': '1',
    ...(referer ? { Referer: referer } : {}),
  }
}

function isBaiduBaikeHost(host) {
  return /(^|\.)baike\.baidu\.com$/i.test(String(host || ''))
}

/** 百度百科 PC 页面会返回 403 安全验证；移动版同一个词条可以正常访问。 */
function baiduBaikeMobileUrl(target) {
  if (!isBaiduBaikeHost(target.hostname)) return ''
  if (/^wapbaike\./i.test(target.hostname)) return target.href
  const next = new URL(target.href)
  next.hostname = 'wapbaike.baidu.com'
  return next.href
}

function baiduLemmaKey(target) {
  const parts = String(target.pathname || '')
    .split('/')
    .filter(Boolean)
  const i = parts.indexOf('item')
  if (i < 0 || !parts[i + 1]) return ''
  try {
    return decodeURIComponent(parts[i + 1]).trim()
  } catch {
    return parts[i + 1].trim()
  }
}

function looksBlockedPage(status, html) {
  if ([401, 403, 412, 429, 451, 503].includes(Number(status))) return true
  const head = String(html || '').slice(0, 30000)
  return /百度安全验证|BIOC_OPTIONS|seccaptcha|Access Denied|Just a moment|cf-browser-verification|captcha/i.test(
    head,
  )
}

/** 读取响应体并按响应头 / meta 声明的编码解码，限制 8MB。 */
async function readResponseHtml(resp, signal) {
  const reader = resp.body?.getReader()
  if (!reader) return await resp.text()
  const chunks = []
  let size = 0
  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.length
    if (size > 8 * 1024 * 1024) {
      signal?.throwIfAborted?.()
      throw new HttpError(400, '页面超过 8MB，请改用上传文件')
    }
    chunks.push(Buffer.from(value))
  }
  const buf = Buffer.concat(chunks)
  const ct = String(resp.headers.get('content-type') || '')
  let charset = (ct.match(/charset=([^;\s]+)/i) || [])[1] || ''
  if (!charset) {
    charset =
      (buf
        .slice(0, 4096)
        .toString('latin1')
        .match(/<meta[^>]+charset\s*=\s*["']?([^"'\s>]+)/i) || [])[1] || ''
  }
  charset = String(charset).trim().toLowerCase()
  if (charset && !/^utf-?8$/.test(charset)) {
    try {
      return new TextDecoder(charset).decode(buf)
    } catch {
      /* 未知编码，退回 UTF-8 */
    }
  }
  return buf.toString('utf8')
}

/** 抓一个页面，手动跟重定向并校验每一跳（复用原有 SSRF 防护）。 */
async function fetchOnce(startUrl, headers, signal) {
  let current = new URL(startUrl)
  let resp = null
  for (let hop = 0; hop <= 5; hop++) {
    await assertPublicUrl(current)
    resp = await fetch(current.href, {
      redirect: 'manual',
      signal,
      headers,
    })
    if (![301, 302, 303, 307, 308].includes(resp.status)) break
    const location = resp.headers.get('location')
    if (!location) throw new HttpError(502, '目标页面重定向缺少 Location')
    if (hop === 5) throw new HttpError(400, '页面重定向次数过多')
    let next
    try {
      next = new URL(location, current)
    } catch {
      throw new HttpError(502, '目标页面重定向地址无效')
    }
    if (!/^https?:$/.test(next.protocol)) {
      throw new HttpError(400, '只支持 http / https 网址')
    }
    void resp.body?.cancel().catch(() => {})
    current = next
  }
  if (!resp) throw new HttpError(502, '页面抓取失败')
  const html = await readResponseHtml(resp, signal)
  return {
    status: resp.status,
    ok: resp.ok,
    html,
    finalUrl: resp.url || current.href,
  }
}

/** 百度百科 OpenAPI 兜底：返回摘要 + 信息栏，至少让 AI 有资料可提取。 */
async function fetchBaiduBaikeApi(target, signal) {
  const key = baiduLemmaKey(target)
  if (!key) return null
  const api = new URL('https://baike.baidu.com/api/openapi/BaikeLemmaCardApi')
  api.searchParams.set('scope', '103')
  api.searchParams.set('format', 'json')
  api.searchParams.set('appid', '379020')
  api.searchParams.set('bk_key', key)
  api.searchParams.set('bk_length', '600')
  const resp = await fetch(api.href, {
    signal,
    headers: {
      'User-Agent': DESKTOP_UA,
      Accept: 'application/json,text/plain,*/*',
      Referer: 'https://baike.baidu.com/',
    },
  })
  if (!resp.ok) return null
  const data = await resp.json().catch(() => null)
  if (!data || !data.title) return null
  const clean = (v) => stripHtml(String(v || '')).replace(/\s+/g, ' ').trim()
  const card = Array.isArray(data.card)
    ? data.card
        .map((item) => {
          const value = Array.isArray(item?.value)
            ? item.value.map(clean).filter(Boolean).join('、')
            : clean(item?.value)
          return item?.name && value ? `${item.name}：${value}` : ''
        })
        .filter(Boolean)
    : []
  const catalog = Array.isArray(data.catalog)
    ? data.catalog.map(clean).filter(Boolean)
    : []
  const text = [
    `${clean(data.title)}${data.desc ? `（${clean(data.desc)}）` : ''}`,
    clean(data.abstract),
    ...card,
    catalog.length ? `目录：${catalog.join('、')}` : '',
  ]
    .filter(Boolean)
    .join('\n\n')
  if (text.replace(/\s/g, '').length < 80) return null
  return {
    title: clean(data.title),
    finalUrl: target.href,
    directText: text,
  }
}

let browserPromise = null
let browserIdleTimer = null

function scheduleBrowserIdleClose() {
  if (browserIdleTimer) clearTimeout(browserIdleTimer)
  browserIdleTimer = setTimeout(async () => {
    browserIdleTimer = null
    const pending = browserPromise
    browserPromise = null
    try {
      const browser = await pending
      await browser?.close()
    } catch {
      /* ignore */
    }
  }, 60_000)
  browserIdleTimer.unref?.()
}

function chromeExecutablePath() {
  const env = String(process.env.CHROME_PATH || '').trim()
  if (env && existsSync(env)) return env
  const candidates =
    process.platform === 'darwin'
      ? [
          '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
          '/Applications/Chromium.app/Contents/MacOS/Chromium',
          '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
        ]
      : process.platform === 'win32'
        ? [
            'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
            'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
            'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
          ]
        : [
            '/usr/bin/google-chrome',
            '/usr/bin/google-chrome-stable',
            '/usr/bin/chromium',
            '/usr/bin/chromium-browser',
            '/snap/bin/chromium',
          ]
  return candidates.find((p) => existsSync(p)) || ''
}

/** 可选兜底：本机有 Chrome + puppeteer-core 时，用真实浏览器渲染 JS / 过简单的反爬。 */
async function getCollectBrowser() {
  if (browserIdleTimer) {
    clearTimeout(browserIdleTimer)
    browserIdleTimer = null
  }
  if (!browserPromise) {
    browserPromise = (async () => {
      const executablePath = chromeExecutablePath()
      if (!executablePath) throw new Error('未找到本机 Chrome')
      const mod = await import('puppeteer-core')
      const puppeteer = mod.default || mod
      const browser = await puppeteer.launch({
        executablePath,
        headless: 'new',
        args: [
          '--no-sandbox',
          '--disable-gpu',
          '--disable-dev-shm-usage',
          '--disable-blink-features=AutomationControlled',
          '--lang=zh-CN',
        ],
      })
      browser.on('disconnected', () => {
        browserPromise = null
      })
      return browser
    })().catch((err) => {
      browserPromise = null
      throw err
    })
  }
  return browserPromise
}

async function fetchWithBrowser(target, signal) {
  if (signal?.aborted) return null
  let page = null
  try {
    const browser = await getCollectBrowser()
    page = await browser.newPage()
    await page.setUserAgent(DESKTOP_UA)
    await page.setExtraHTTPHeaders({
      'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.6',
    })
    await page.evaluateOnNewDocument(() => {
      try {
        Object.defineProperty(navigator, 'webdriver', { get: () => undefined })
      } catch {
        /* ignore */
      }
    })
    const approvedHosts = new Set()
    await page.setRequestInterception(true)
    page.on('request', (req) => {
      const requestUrl = req.url()
      if (!/^https?:/i.test(requestUrl)) return req.abort()
      const type = req.resourceType()
      if (type === 'image' || type === 'font' || type === 'media') {
        return req.abort()
      }
      let host = ''
      let parsed = null
      try {
        parsed = new URL(requestUrl)
        host = parsed.hostname
      } catch {
        return req.abort()
      }
      if (!host) return req.abort()
      if (approvedHosts.has(host)) return req.continue()
      assertPublicUrl(parsed)
        .then(() => {
          approvedHosts.add(host)
          req.continue()
        })
        .catch(() => req.abort())
    })
    await page.goto(target.href, {
      waitUntil: 'domcontentloaded',
      timeout: 20_000,
    })
    await new Promise((r) => setTimeout(r, 1600))
    await page
      .evaluate(() => {
        try {
          window.scrollTo(0, Math.min(document.body.scrollHeight, 4000))
        } catch {
          /* ignore */
        }
      })
      .catch(() => {})
    await new Promise((r) => setTimeout(r, 600))
    const finalUrl = page.url()
    try {
      await assertPublicUrl(new URL(finalUrl))
    } catch {
      return null
    }
    const [html, title] = await Promise.all([
      page.content(),
      page.title().catch(() => ''),
    ])
    if (
      looksBlockedPage(200, html) ||
      /百度安全验证|Just a moment|Access Denied/i.test(title)
    ) {
      return null
    }
    return {
      status: 200,
      ok: true,
      html,
      finalUrl,
      strategy: 'browser',
    }
  } catch {
    return null
  } finally {
    if (page) await page.close().catch(() => {})
    scheduleBrowserIdleClose()
  }
}

/** 判断直连 HTML 是否只是空壳 / 导航，决定是否值得启动浏览器。 */
function quickUsableText(html, finalUrl) {
  const article = extractArticle(html)
  const text = article?.text || stripHtml(html)
  if (text.replace(/\s/g, '').length >= 120) return true
  try {
    if (extractChapterLinks(html, finalUrl).length) return true
  } catch {
    /* ignore */
  }
  try {
    if (findTocUrl(html, finalUrl)) return true
  } catch {
    /* ignore */
  }
  return false
}

/**
 * 依次尝试不同 UA / 移动站点，最后用百度百科 API 兜底。
 * 反爬站点至少会得到更明确的错误，而不是笼统的 403。
 */
async function fetchForCollect(target, referer, signal) {
  const isBaike = isBaiduBaikeHost(target.hostname)
  const mobileBaike = baiduBaikeMobileUrl(target)
  const attempts = []
  const push = (url, ua, ref, label) => {
    if (!url) return
    const key = `${url}|${ua}`
    if (attempts.some((x) => x.key === key)) return
    attempts.push({ key, url, headers: browserHeaders(ua, ref), label })
  }
  const baikeRef = 'https://baike.baidu.com/'
  const searchRef = referer || 'https://www.baidu.com/'

  if (mobileBaike) push(mobileBaike, MOBILE_UA, baikeRef, 'baike-mobile')
  push(target.href, DESKTOP_UA, isBaike ? baikeRef : searchRef, 'desktop')
  if (isBaike) {
    push(target.href, MOBILE_UA, baikeRef, 'baike-mobile-direct')
  } else {
    push(target.href, MOBILE_UA, searchRef, 'mobile')
  }

  let last = null
  let weakResult = null
  for (const attempt of attempts) {
    try {
      const result = await fetchOnce(attempt.url, attempt.headers, signal)
      last = result
      if (result.ok && !looksBlockedPage(result.status, result.html)) {
        const usable = quickUsableText(result.html, result.finalUrl)
        if (usable) return { ...result, strategy: attempt.label }
        if (!weakResult) weakResult = { ...result, strategy: attempt.label }
      }
    } catch (err) {
      if (err instanceof HttpError && err.status === 400) throw err
      last = { status: 0, error: err }
    }
  }

  // 直连是空壳 / 被反爬时，用本机 Chrome 渲染一次（可选，没装 Chrome 就跳过）。
  if (!signal?.aborted) {
    const rendered = await fetchWithBrowser(target, signal)
    if (rendered) {
      if (quickUsableText(rendered.html, rendered.finalUrl)) return rendered
      if (!weakResult) weakResult = rendered
    }
  }

  if (isBaike) {
    try {
      const api = await fetchBaiduBaikeApi(target, signal)
      if (api) return { ...api, strategy: 'baike-api' }
    } catch {
      /* 继续用下面的错误提示 */
    }
  }

  if (weakResult) return weakResult

  const status = Number(last?.status) || 0
  if (status) {
    throw new HttpError(
      502,
      `目标站点返回 ${status}，可能启用了反爬 / 安全验证。可以：① 用浏览器打开页面后，把正文粘贴到「粘贴资料」；② 换用移动版或镜像站点；③ 百度百科请直接粘贴百科网址，系统会自动改抓移动版。`,
    )
  }
  throw new HttpError(
    502,
    `页面抓取失败：${String(last?.error?.message || last?.error || '网络异常').slice(0, 120)}。可以改用「粘贴资料」，或换一个能直接打开正文的镜像。`,
  )
}

async function handleCollectUrl(req, res) {
  requireMethod(req, ['POST'])
  requireAuth(req)
  const body = await readJsonBody(req)
  if (!isPlainObject(body)) throw new HttpError(400, '请求体必须是 JSON 对象')
  const raw = String(body.url || '').trim()
  if (!raw) throw new HttpError(400, '请提供网址')
  const referer = String(body.referer || '').trim()
  let target
  try {
    target = new URL(raw)
  } catch {
    throw new HttpError(400, '网址格式不正确')
  }
  if (!/^https?:$/.test(target.protocol)) {
    throw new HttpError(400, '只支持 http / https 网址')
  }
  if (isPrivateHost(target.hostname)) {
    throw new HttpError(400, '不支持内网地址')
  }

  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 35_000)
  let html = ''
  let finalUrl = target.href
  try {
    const fetched = await fetchForCollect(target, referer, controller.signal)
    if (fetched.directText) {
      sendJson(res, 200, {
        url: fetched.finalUrl || target.href,
        title: fetched.title || '',
        text: String(fetched.directText).slice(0, 400_000),
        links: [],
        tocUrl: null,
      })
      return
    }
    html = fetched.html
    finalUrl = fetched.finalUrl || target.href
  } catch (err) {
    if (err instanceof HttpError) throw err
    const aborted =
      err?.name === 'TimeoutError' || err?.name === 'AbortError' || controller.signal.aborted
    throw new HttpError(
      502,
      aborted
        ? '页面抓取超时。可以换一个能直接打开正文的镜像，或把正文粘贴到「粘贴资料」。'
        : '页面抓取失败：' + String(err?.message || err).slice(0, 100),
    )
  } finally {
    clearTimeout(timer)
  }

  // 阅读器类站点（biquge.mom 等）：页面只是外壳，正文走 apibi 接口。
  const reader = matchReaderPage(finalUrl, html)
  if (reader) {
    try {
      const data = await collectReaderNovel(reader, finalUrl)
      sendJson(res, 200, data)
      return
    } catch (err) {
      throw new HttpError(
        502,
        '这个阅读器站点的正文接口抓取失败：' +
          String(err?.message || err).slice(0, 80) +
          '。可以换一个镜像，或下载成 EPUB/TXT 后上传。',
      )
    }
  }

  if (/(^|\.)jjwxc\.net$/i.test(target.hostname) && /[?&]chapterid=/.test(finalUrl)) {
    const chapter = extractJinjiangChapter(html)
    if (chapter) {
      sendJson(res, 200, {
        url: finalUrl,
        title: chapter.title,
        text: chapter.text,
        links: [],
      })
      return
    }
  }

  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)
  const pageTitle = titleMatch ? stripHtml(titleMatch[1]).slice(0, 120) : ''

  // 通用正文抽取：命中小说的正文容器时只返回正文，避免导航/广告混进原文。
  // 非章节页（目录页/详情页）抽不到正文会自动回落到整页文本。
  const article = extractArticle(html)

  // 章节链接（同源、文本像章节）；目录页的「最新章节」预览会被去重到正文位置
  const links = extractChapterLinks(html, finalUrl).slice(0, 3000)

  const bodyText = article?.text || stripHtml(html)
  if (!links.length && looksLikeNavOnly(bodyText)) {
    throw new HttpError(
      502,
      '这个页面只抓到了导航/广告，没有正文：站点可能用 JavaScript 渲染。可以换一个能直接看到正文的镜像，或下载成 EPUB/TXT 后上传。',
    )
  }
  if (!links.length && bodyText.replace(/\s/g, '').length < 100) {
    throw new HttpError(
      502,
      '页面几乎是空的：该站点可能用 JavaScript 加载正文、要求浏览器验证，或网址已经失效。请换一个能直接看到正文的镜像站点，或下载成 EPUB/TXT 后上传。',
    )
  }

  sendJson(res, 200, {
    url: finalUrl,
    title: article?.title || pageTitle,
    text: bodyText.slice(0, 400_000),
    links,
    // “全部章节 / 完整目录”入口：书籍详情页往往只列最近几章，
    // 前端据此先取完整目录，再逐章抓取。
    tocUrl: findTocUrl(html, finalUrl),
  })
}

async function handleOriginInfo(req, res) {
  requireMethod(req, ['POST'])
  requireAuth(req)
  const body = await readJsonBody(req)
  if (!isPlainObject(body)) throw new HttpError(400, '请求体必须是 JSON 对象')
  const title = readString(body.title, 'title', { required: true, max: 200 })
  const author = readString(body.author, 'author', { max: 200 }) ?? ''
  if (!title.trim()) throw new HttpError(400, '请填写原作名称')
  try {
    const data = await collectOriginInfo({ title, author })
    sendJson(res, 200, data)
  } catch (err) {
    if (err instanceof HttpError) throw err
    const status = Number.isInteger(err?.status) ? err.status : 502
    throw new HttpError(status, err?.message || '公开资料收集失败')
  }
}

async function handleApi(req, res, url) {
  const path = normalizeApiPath(url.pathname)
  const method = String(req.method || 'GET').toUpperCase()

  // 健康检查
  if (path === '/api/health') {
    requireMethod(req, ['GET', 'HEAD'])
    sendJson(res, 200, { ok: true })
    return
  }

  // 认证
  if (path === '/api/auth/register') return handleRegister(req, res)
  if (path === '/api/auth/login') return handleLogin(req, res)
  if (path === '/api/auth/me') return handleMe(req, res)
  if (path === '/api/auth/logout') return handleLogout(req, res)
  if (path === '/api/auth/password') return handleChangePassword(req, res)
  if (path === '/api/account') return handlePatchAccount(req, res)
  if (path === '/api/library') {
    if (req.method === 'PUT') return handlePutLibrary(req, res)
    return handleGetLibrary(req, res)
  }

  // 文件导入 / 网址收集
  if (path === '/api/import') return handleImport(req, res)
  if (path === '/api/collect-url') return handleCollectUrl(req, res)
  if (path === '/api/origin-info') return handleOriginInfo(req, res)

  // 设置
  if (path === '/api/settings') return handlePatchSettings(req, res)

  // 项目集合
  if (path === '/api/projects') {
    if (method === 'GET' || method === 'HEAD') return handleListProjects(req, res)
    if (method === 'POST') return handleCreateProject(req, res)
    throw new HttpError(405, '方法不允许，请使用 GET / POST')
  }

  // 单个项目
  const match = PROJECT_ID_RE.exec(path)
  if (match) {
    const id = decodePathId(match[1])
    if (method === 'GET' || method === 'HEAD') return handleGetProject(req, res, id)
    if (method === 'PATCH') return handleUpdateProject(req, res, id)
    if (method === 'DELETE') return handleDeleteProject(req, res, id)
    throw new HttpError(405, '方法不允许，请使用 GET / PATCH / DELETE')
  }

  // LLM 代理
  if (path === '/api/llm') return handleLlm(req, res)

  throw new HttpError(404, '接口不存在')
}

/* ------------------------------------------------------------------ */
/* 静态站点                                                            */
/* ------------------------------------------------------------------ */

async function serveStatic(req, res, url) {
  requireMethod(req, ['GET', 'HEAD'])

  let pathname
  try {
    pathname = decodeURIComponent(url.pathname)
  } catch {
    throw new HttpError(400, '请求路径无效')
  }
  if (pathname.includes('\0')) throw new HttpError(400, '请求路径无效')

  const relative = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '')
  let file = resolve(WEB_ROOT, relative)
  const webRootResolved = resolve(WEB_ROOT)
  if (file !== webRootResolved && !file.startsWith(webRootResolved + sep)) {
    throw new HttpError(403, '禁止访问该路径')
  }

  let info = await stat(file).catch(() => null)
  if (!info || !info.isFile()) {
    // 容错：非 /api/* 的未知路径回退到 index.html（hash 路由）
    file = join(webRootResolved, 'index.html')
    info = await stat(file).catch(() => null)
    if (!info || !info.isFile()) throw new HttpError(404, '页面不存在')
  }

  let body
  try {
    body = await readFile(file)
  } catch (err) {
    if (err.code === 'ENOENT') throw new HttpError(404, '页面不存在')
    throw err
  }

  res.writeHead(200, {
    'Content-Type': MIME[extname(file).toLowerCase()] || 'application/octet-stream',
    'Content-Length': body.length,
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  })
  if (String(req.method).toUpperCase() === 'HEAD') {
    res.end()
    return
  }
  res.end(body)
}

/* ------------------------------------------------------------------ */
/* 请求入口                                                            */
/* ------------------------------------------------------------------ */

async function handle(req, res) {
  let url
  try {
    url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`)
  } catch {
    throw new HttpError(400, '请求地址无效')
  }

  if (url.pathname === '/api' || url.pathname.startsWith('/api/')) {
    await handleApi(req, res, url)
    return
  }
  await serveStatic(req, res, url)
}

function startServer() {
  const server = createServer((req, res) => {
    handle(req, res).catch((err) => {
      if (res.writableEnded) {
        res.destroy()
        return
      }
      if (err instanceof HttpError) {
        sendJson(res, err.status, { error: err.message })
        return
      }
      console.error('[server] 未处理异常:', err)
      sendJson(res, 500, { error: '服务器内部错误' })
    })
  })

  server.on('error', (err) => {
    console.error(`[server] 启动失败：${err.message}`)
    process.exit(1)
  })
  server.on('clientError', (_err, socket) => {
    if (socket.writable) socket.end('HTTP/1.1 400 Bad Request\r\n\r\n')
  })

  server.listen(PORT, HOST, () => {
    console.log(`[server] 都是作家 · http://${HOST}:${PORT}`)
    console.log(`[server] 数据目录：${DATA_DIR}`)
    console.log(`[server] 静态目录：${WEB_ROOT}`)
  })

  const shutdown = () => {
    server.close(() => process.exit(0))
    setTimeout(() => process.exit(0), 500).unref()
  }
  process.on('SIGINT', shutdown)
  process.on('SIGTERM', shutdown)

  return server
}

/* ------------------------------------------------------------------ */
/* 启动：初始化存储 / 密钥 / 演示账号                                    */
/* ------------------------------------------------------------------ */

async function seedDemoUser() {
  const exists = store
    .read()
    .users.some((u) => normEmail(u.email) === DEMO_EMAIL)
  if (exists) return

  const now = Date.now()
  const user = {
    id: randomUUID(),
    email: DEMO_EMAIL,
    name: DEMO_NAME,
    passwordHash: hashPassword(DEMO_PASSWORD),
    settings: { ...defaultSettings(), provider: 'demo' },
    createdAt: now,
  }

  await store.mutate((db) => {
    if (db.users.some((u) => normEmail(u.email) === DEMO_EMAIL)) return
    db.users.push(user)
  })
  console.log('[server] 已创建演示账号：demo@april.studio / demo1234')
}

async function main() {
  await store.init()
  secret = await loadSecret(DATA_DIR)
  await seedDemoUser()
  startServer()
}

main().catch((err) => {
  console.error('[server] 启动异常:', err)
  process.exit(1)
})

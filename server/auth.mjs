/**
 * 零依赖的认证工具：密码散列、HMAC token、服务端密钥。
 * 只使用 node: 内置模块。
 */
import {
  createHash,
  createHmac,
  randomBytes,
  scryptSync,
  timingSafeEqual,
} from 'node:crypto'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

/** token 有效期：30 天（毫秒） */
export const TOKEN_TTL_MS = 30 * 24 * 60 * 60 * 1000

/** scrypt 输出长度（字节） */
const SCRYPT_KEYLEN = 64

/* ------------------------------------------------------------------ */
/* 密钥                                                                */
/* ------------------------------------------------------------------ */

/**
 * 读取 / 创建 DATA_DIR/secret。
 * 文件不存在时用 crypto.randomBytes(32) 生成并写入（原子创建，避免并发覆盖）。
 * @param {string} dataDir 已存在的目录
 * @returns {Promise<Buffer>} 32 字节 HMAC 密钥
 */
export async function loadSecret(dataDir) {
  const file = join(dataDir, 'secret')
  try {
    const buf = await readFile(file)
    if (buf.length > 0) return buf
  } catch (err) {
    if (err.code !== 'ENOENT') throw err
  }
  const secret = randomBytes(32)
  try {
    await writeFile(file, secret, { flag: 'wx', mode: 0o600 })
    return secret
  } catch (err) {
    if (err.code !== 'EEXIST') throw err
    // 另一个进程刚好先写了：以已落盘的为准
    const existing = await readFile(file)
    if (existing.length > 0) return existing
    // 文件存在但为空（上次写入中断）：覆盖成随机密钥，避免空密钥签发 token
    await writeFile(file, secret, { mode: 0o600 })
    return secret
  }
}

/* ------------------------------------------------------------------ */
/* 密码                                                                */
/* ------------------------------------------------------------------ */

/**
 * scryptSync(password, salt, 64) → `salt:hash`（均为十六进制）。
 * @param {string} password
 * @returns {string}
 */
export function hashPassword(password) {
  const salt = randomBytes(16).toString('hex')
  const hash = scryptSync(password, salt, SCRYPT_KEYLEN).toString('hex')
  return `${salt}:${hash}`
}

/**
 * 恒定时间校验密码。
 * @param {string} password
 * @param {string} stored `salt:hash`
 * @returns {boolean}
 */
export function verifyPassword(password, stored) {
  if (typeof password !== 'string' || typeof stored !== 'string') return false
  const sep = stored.indexOf(':')
  if (sep <= 0) return false
  const salt = stored.slice(0, sep)
  const hash = stored.slice(sep + 1)
  let expected
  try {
    expected = Buffer.from(hash, 'hex')
  } catch {
    return false
  }
  if (expected.length !== SCRYPT_KEYLEN) return false
  const actual = scryptSync(password, salt, SCRYPT_KEYLEN)
  return timingSafeEqual(actual, expected)
}

/* ------------------------------------------------------------------ */
/* token                                                               */
/* ------------------------------------------------------------------ */

const b64url = (buf) => Buffer.from(buf).toString('base64url')

function sign(secret, body) {
  return createHmac('sha256', secret).update(body).digest('base64url')
}

/**
 * 签发 token：`base64url(JSON.stringify({uid, exp})) + '.' + base64url(HMAC-SHA256)`。
 * exp 为毫秒时间戳。
 * @param {Buffer} secret
 * @param {string} uid
 * @param {number} [now]
 * @returns {{ token: string, exp: number }}
 */
export function createToken(secret, uid, now = Date.now()) {
  const exp = now + TOKEN_TTL_MS
  const body = b64url(JSON.stringify({ uid, exp }))
  return { token: `${body}.${sign(secret, body)}`, exp }
}

/**
 * 校验 token 的签名与有效期。
 * @param {Buffer} secret
 * @param {string} token
 * @param {number} [now]
 * @returns {{ uid: string, exp: number } | null}
 */
export function verifyToken(secret, token, now = Date.now()) {
  if (typeof token !== 'string') return null
  const parts = token.split('.')
  if (parts.length !== 2) return null
  const [body, signature] = parts
  if (!body || !signature) return null
  const expected = sign(secret, body)
  const a = Buffer.from(signature)
  const b = Buffer.from(expected)
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null
  let payload
  try {
    payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'))
  } catch {
    return null
  }
  if (!payload || typeof payload !== 'object') return null
  if (typeof payload.uid !== 'string' || !payload.uid) return null
  if (typeof payload.exp !== 'number' || !Number.isFinite(payload.exp)) return null
  if (payload.exp <= now) return null
  return { uid: payload.uid, exp: payload.exp }
}

/**
 * token 摘要：用于会话记录 / 登出定位（不落盘明文 token）。
 * @param {string} token
 * @returns {string}
 */
export function hashToken(token) {
  return createHash('sha256').update(token).digest('hex')
}

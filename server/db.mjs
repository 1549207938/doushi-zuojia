/**
 * 零依赖的 JSON 文件数据库。
 *
 * - 文件：DATA_DIR/db.json，结构 { users: [], projects: [], sessions: [] }
 * - 原子写：先写 db.json.tmp，再 rename 覆盖 db.json
 * - 所有写操作通过 promise 链串行化，避免并发相互覆盖
 * - 启动时确保目录 / 文件存在
 */
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

const DB_KEYS = ['users', 'projects', 'sessions']

export function emptyDb() {
  return { users: [], projects: [], sessions: [] }
}

export class JsonStore {
  /**
   * @param {string} dataDir
   */
  constructor(dataDir) {
    this.dataDir = dataDir
    this.file = join(dataDir, 'db.json')
    this.tmpFile = join(dataDir, 'db.json.tmp')
    /** @type {{users: any[], projects: any[], sessions: any[]}} */
    this.data = emptyDb()
    /** 写串行化队列 */
    this.queue = Promise.resolve()
  }

  /** 启动：建目录、载入（或创建）文件，损坏则备份后用空库启动。 */
  async init() {
    await mkdir(this.dataDir, { recursive: true })

    let raw = null
    try {
      raw = await readFile(this.file, 'utf8')
    } catch (err) {
      if (err.code !== 'ENOENT') throw err
    }

    if (raw === null) {
      // 目录/文件不存在则创建
      await this.flush()
      return this
    }

    try {
      const parsed = JSON.parse(raw)
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        throw new Error('数据库根节点必须是对象')
      }
      const data = emptyDb()
      for (const key of DB_KEYS) {
        if (parsed[key] === undefined) continue
        if (!Array.isArray(parsed[key])) throw new Error(`${key} 必须是数组`)
        data[key] = parsed[key]
      }
      this.data = data
    } catch (err) {
      // 损坏的 db.json 先备份，避免直接覆盖丢数据
      const backup = `${this.file}.corrupt-${Date.now()}`
      await rename(this.file, backup).catch(() => {})
      console.warn(
        `[db] db.json 解析失败（${err.message}），已备份到 ${backup}，使用空数据库启动`,
      )
      this.data = emptyDb()
      await this.flush()
    }
    return this
  }

  /** 只读快照引用（调用方不得在原地修改，需要写入请走 mutate）。 */
  read() {
    return this.data
  }

  /**
   * 串行化写操作：fn 修改内存数据，成功后原子落盘。
   * fn 抛错时不落盘，队列继续可用。
   * @template T
   * @param {(db: any) => T | Promise<T>} fn
   * @returns {Promise<T>}
   */
  mutate(fn) {
    const task = this.queue.then(async () => {
      const result = await fn(this.data)
      await this.flush()
      return result
    })
    // 让后续写不受本次失败影响
    this.queue = task.then(
      () => undefined,
      () => undefined,
    )
    return task
  }

  /** 原子写：tmp → rename。必须在写队列内调用。 */
  async flush() {
    const json = JSON.stringify(this.data, null, 0)
    await writeFile(this.tmpFile, json, 'utf8')
    await rename(this.tmpFile, this.file)
  }
}

/**
 * 本地草稿存储（IndexedDB，容量比 localStorage 大，适合保存上传的章节）。
 * 用于：新建作品向导、写作台未保存正文。刷新/关闭页面后仍能恢复。
 */

const DB_NAME = 'doushizuojia-drafts'
const STORE = 'drafts'

interface DraftRecord<T> {
  data: T
  savedAt: number
}

function openDb(): Promise<IDBDatabase | null> {
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, 1)
      req.onupgradeneeded = () => {
        if (!req.result.objectStoreNames.contains(STORE)) {
          req.result.createObjectStore(STORE)
        }
      }
      req.onsuccess = () => resolve(req.result)
      req.onerror = () => resolve(null)
    } catch {
      resolve(null)
    }
  })
}

export async function loadDraft<T>(key: string): Promise<DraftRecord<T> | null> {
  const db = await openDb()
  if (!db) return null
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE, 'readonly')
      const req = tx.objectStore(STORE).get(key)
      req.onsuccess = () => resolve((req.result as DraftRecord<T>) || null)
      req.onerror = () => resolve(null)
    } catch {
      resolve(null)
    }
  })
}

export async function saveDraft<T>(key: string, data: T): Promise<void> {
  const db = await openDb()
  if (!db) return
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE, 'readwrite')
      tx.objectStore(STORE).put({ data, savedAt: Date.now() }, key)
      tx.oncomplete = () => resolve()
      tx.onerror = () => resolve()
    } catch {
      resolve()
    }
  })
}

export async function clearDraft(key: string): Promise<void> {
  const db = await openDb()
  if (!db) return
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE, 'readwrite')
      tx.objectStore(STORE).delete(key)
      tx.oncomplete = () => resolve()
      tx.onerror = () => resolve()
    } catch {
      resolve()
    }
  })
}

export async function pruneDrafts(maxAgeDays = 30): Promise<void> {
  const db = await openDb()
  if (!db) return
  const cutoff = Date.now() - maxAgeDays * 24 * 60 * 60 * 1000
  try {
    const tx = db.transaction(STORE, 'readwrite')
    const store = tx.objectStore(STORE)
    const req = store.openCursor()
    req.onsuccess = () => {
      const cursor = req.result
      if (!cursor) return
      const value = cursor.value as DraftRecord<unknown>
      if (!value?.savedAt || value.savedAt < cutoff) cursor.delete()
      cursor.continue()
    }
  } catch {
    /* ignore */
  }
}

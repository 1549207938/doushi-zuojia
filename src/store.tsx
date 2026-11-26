import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import type { LibraryBook, Project, User, UserSettings } from './types'
import { api, ApiError, getToken, setToken } from './api'
import { withFullChapters } from './lib'

type Status = 'booting' | 'guest' | 'authed' | 'offline'

interface StoreCtx {
  status: Status
  user: User | null
  projects: Project[]
  retry: () => void
  login: (email: string, password: string) => Promise<string | null>
  register: (
    name: string,
    email: string,
    password: string,
  ) => Promise<string | null>
  demoLogin: () => Promise<string | null>
  logout: () => void
  createProject: (p: Project) => Promise<string | null>
  updateProject: (id: string, fn: (p: Project) => Project) => void
  library: LibraryBook[]
  saveLibrary: (books: LibraryBook[]) => void
  saveAccount: (name: string) => Promise<string | null>
  deleteProject: (id: string) => Promise<string | null>
  saveSettings: (s: UserSettings) => Promise<string | null>
  changePassword: (oldPassword: string, newPassword: string) => Promise<string | null>
  saving: boolean
}

const Ctx = createContext<StoreCtx | null>(null)

const DEMO_EMAIL = 'demo@april.studio'
const DEMO_PASSWORD = 'demo1234'

export function AppProvider({ children }: { children: React.ReactNode }) {
  const [status, setStatus] = useState<Status>('booting')
  const [user, setUser] = useState<User | null>(null)
  const [projects, setProjects] = useState<Project[]>([])
  const [library, setLibrary] = useState<LibraryBook[]>([])
  const [saving, setSaving] = useState(false)
  const libraryTimer = useRef<ReturnType<typeof setTimeout> | null>(null)

  const projectsRef = useRef<Project[]>([])
  const pendingRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map())
  const pendingDataRef = useRef<Map<string, Project>>(new Map())

  useEffect(() => {
    projectsRef.current = projects
  }, [projects])

  const applyProjects = useCallback((list: Project[]) => {
    // 目标章数 > 现有章节数时补齐空白章，避免「设了 200 章却只看到 30 章」。
    const fixed = list.map(withFullChapters)
    projectsRef.current = fixed
    setProjects(fixed)
  }, [])

  const boot = useCallback(async () => {
    if (!getToken()) {
      setStatus('guest')
      return
    }
    try {
      const { user: me } = await api.me()
      const { projects: list } = await api.listProjects()
      const { books } = await api.getLibrary().catch(() => ({ books: [] }))
      setUser(me)
      setLibrary(books)
      applyProjects(list)
      setStatus('authed')
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) {
        setStatus('guest')
      } else {
        setStatus('offline')
      }
    }
  }, [applyProjects])

  useEffect(() => {
    void boot()
  }, [boot])

  useEffect(() => {
    const onUnauthorized = () => {
      setUser(null)
      setStatus('guest')
    }
    window.addEventListener('april:unauthorized', onUnauthorized)
    return () =>
      window.removeEventListener('april:unauthorized', onUnauthorized)
  }, [])

  const flush = useCallback(async (id?: string) => {
    const ids = id ? [id] : [...pendingDataRef.current.keys()]
    for (const pid of ids) {
      const timer = pendingRef.current.get(pid)
      if (timer) clearTimeout(timer)
      pendingRef.current.delete(pid)
      const data = pendingDataRef.current.get(pid)
      pendingDataRef.current.delete(pid)
      if (!data) continue
      try {
        await api.saveProject(pid, data)
      } catch (e) {
        console.error('保存失败', e)
      }
    }
  }, [])

  useEffect(() => {
    const onHide = () => {
      if (document.visibilityState !== 'hidden') return
      for (const [pid, data] of pendingDataRef.current) {
        try {
          fetch(`/api/projects/${pid}`, {
            method: 'PATCH',
            keepalive: true,
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${getToken() || ''}`,
            },
            body: JSON.stringify({ project: data }),
          })
        } catch {
          /* ignore */
        }
      }
    }
    document.addEventListener('visibilitychange', onHide)
    return () => document.removeEventListener('visibilitychange', onHide)
  }, [])

  const scheduleSave = useCallback(
    (project: Project) => {
      pendingDataRef.current.set(project.id, project)
      const old = pendingRef.current.get(project.id)
      if (old) clearTimeout(old)
      setSaving(true)
      const timer = setTimeout(async () => {
        pendingRef.current.delete(project.id)
        const data = pendingDataRef.current.get(project.id)
        pendingDataRef.current.delete(project.id)
        if (data) {
          try {
            await api.saveProject(project.id, data)
          } catch (e) {
            console.error('保存失败', e)
          }
        }
        if (pendingRef.current.size === 0) setSaving(false)
      }, 650)
      pendingRef.current.set(project.id, timer)
    },
    [],
  )

  const afterAuth = useCallback(
    async (token: string, me: User) => {
      setToken(token)
      setUser(me)
      const { projects: list } = await api.listProjects()
      const { books } = await api.getLibrary().catch(() => ({ books: [] }))
      setLibrary(books)
      applyProjects(list)
      setStatus('authed')
      return list
    },
    [applyProjects],
  )

  const login = useCallback(
    async (email: string, password: string) => {
      try {
        const { token, user: me } = await api.login(email, password)
        await afterAuth(token, me)
        return null
      } catch (e) {
        return (e as Error).message
      }
    },
    [afterAuth],
  )

  const register = useCallback(
    async (name: string, email: string, password: string) => {
      if (!/^\S+@\S+\.\S+$/.test(email.trim()))
        return '请输入有效的邮箱'
      if (password.length < 6) return '密码至少 6 位'
      try {
        const { token, user: me } = await api.register(name, email, password)
        await afterAuth(token, me)
        return null
      } catch (e) {
        return (e as Error).message
      }
    },
    [afterAuth],
  )

  const demoLogin = useCallback(async () => {
    return login(DEMO_EMAIL, DEMO_PASSWORD)
  }, [login])

  const logout = useCallback(() => {
    void api.logout().catch(() => {})
    setToken(null)
    setUser(null)
    applyProjects([])
    setStatus('guest')
  }, [applyProjects])

  const createProject = useCallback(
    async (p: Project) => {
      applyProjects([p, ...projectsRef.current])
      try {
        const { project } = await api.createProject(p)
        applyProjects(
          projectsRef.current.map((x) => (x.id === p.id ? project : x)),
        )
        return null
      } catch (e) {
        applyProjects(projectsRef.current.filter((x) => x.id !== p.id))
        return (e as Error).message
      }
    },
    [applyProjects],
  )

  const updateProject = useCallback(
    (id: string, fn: (p: Project) => Project) => {
      const cur = projectsRef.current.find((p) => p.id === id)
      if (!cur) return
      const next = withFullChapters({ ...fn(cur), updatedAt: Date.now() })
      applyProjects(projectsRef.current.map((p) => (p.id === id ? next : p)))
      scheduleSave(next)
    },
    [applyProjects, scheduleSave],
  )

  const saveLibrary = useCallback((books: LibraryBook[]) => {
    setLibrary(books)
    setSaving(true)
    if (libraryTimer.current) clearTimeout(libraryTimer.current)
    libraryTimer.current = setTimeout(async () => {
      try {
        await api.saveLibrary(books)
      } catch (e) {
        console.error('收藏保存失败', e)
      } finally {
        setSaving(false)
      }
    }, 500)
  }, [])

  const saveAccount = useCallback(async (name: string) => {
    try {
      const { user: next } = await api.saveAccount(name)
      setUser(next)
      return null
    } catch (e) {
      return (e as Error).message
    }
  }, [])

  const deleteProject = useCallback(
    async (id: string) => {
      try {
        await api.deleteProject(id)
        applyProjects(projectsRef.current.filter((p) => p.id !== id))
        return null
      } catch (e) {
        return (e as Error).message
      }
    },
    [applyProjects],
  )

  const saveSettings = useCallback(
    async (s: UserSettings) => {
      try {
        const { user: next } = await api.saveSettings(s)
        setUser(next)
        return null
      } catch (e) {
        return (e as Error).message
      }
    },
    [],
  )

  const changePassword = useCallback(
    async (oldPassword: string, newPassword: string) => {
      try {
        await api.changePassword(oldPassword, newPassword)
        return null
      } catch (e) {
        return (e as Error).message
      }
    },
    [],
  )

  const retry = useCallback(() => {
    setStatus('booting')
    void boot()
  }, [boot])

  const value: StoreCtx = useMemo(
    () => ({
      status,
      user,
      projects,
      retry,
      login,
      register,
      demoLogin,
      logout,
      createProject,
      updateProject,
      library,
      saveLibrary,
      saveAccount,
      deleteProject,
      saveSettings,
      changePassword,
      saving,
    }),
    [
      status,
      user,
      projects,
      retry,
      login,
      register,
      demoLogin,
      logout,
      createProject,
      updateProject,
      library,
      saveLibrary,
      saveAccount,
      deleteProject,
      saveSettings,
      changePassword,
      saving,
    ],
  )

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>
}

export function useStore() {
  const ctx = useContext(Ctx)
  if (!ctx) throw new Error('useStore must be used within AppProvider')
  return ctx
}

import type { ChatMessage, Project, User, UserSettings } from './types'

const TOKEN_KEY = 'april-token'

export class ApiError extends Error {
  status: number
  constructor(message: string, status: number) {
    super(message)
    this.status = status
  }
}

export function getToken(): string | null {
  try {
    return localStorage.getItem(TOKEN_KEY)
  } catch {
    return null
  }
}

export function setToken(token: string | null) {
  try {
    if (token) localStorage.setItem(TOKEN_KEY, token)
    else localStorage.removeItem(TOKEN_KEY)
  } catch {
    /* ignore */
  }
}

async function request<T>(
  path: string,
  options: { method?: string; body?: unknown } = {},
): Promise<T> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  }
  const token = getToken()
  if (token) headers.Authorization = `Bearer ${token}`

  let res: Response
  try {
    res = await fetch(`/api${path}`, {
      method: options.method || 'GET',
      headers,
      body:
        options.body !== undefined ? JSON.stringify(options.body) : undefined,
    })
  } catch {
    throw new ApiError('无法连接后端服务，请确认服务已启动', 0)
  }

  if (res.status === 401) {
    setToken(null)
    window.dispatchEvent(new Event('april:unauthorized'))
  }

  const text = await res.text()
  let data: unknown = null
  if (text) {
    try {
      data = JSON.parse(text)
    } catch {
      data = null
    }
  }
  if (!res.ok) {
    const message =
      (data as { error?: string } | null)?.error || `请求失败（${res.status}）`
    throw new ApiError(message, res.status)
  }
  return data as T
}

export interface AuthResult {
  token: string
  user: User
}

export interface OriginInfoEntry {
  title: string
  category: string
  content: string
  source?: string
}

export interface OriginInfoResult {
  source: string
  sourceLabel: string
  sourceUrl: string
  matchedTitle: string
  nativeTitle: string
  sourceAuthor: string
  synopsis: string
  entries: OriginInfoEntry[]
}

export const api = {
  health: () => request<{ ok: boolean }>('/health'),
  register: (name: string, email: string, password: string) =>
    request<AuthResult>('/auth/register', {
      method: 'POST',
      body: { name, email, password },
    }),
  login: (email: string, password: string) =>
    request<AuthResult>('/auth/login', {
      method: 'POST',
      body: { email, password },
    }),
  me: () => request<{ user: User }>('/auth/me'),
  logout: () => request<{ ok: boolean }>('/auth/logout', { method: 'POST' }),
  changePassword: (oldPassword: string, newPassword: string) =>
    request<{ ok: boolean }>('/auth/password', {
      method: 'POST',
      body: { oldPassword, newPassword },
    }),
  listProjects: () => request<{ projects: Project[] }>('/projects'),
  createProject: (project: Project) =>
    request<{ project: Project }>('/projects', {
      method: 'POST',
      body: { project },
    }),
  saveProject: (id: string, project: Project) =>
    request<{ project: Project }>(`/projects/${id}`, {
      method: 'PATCH',
      body: { project },
    }),
  deleteProject: (id: string) =>
    request<{ ok: boolean }>(`/projects/${id}`, { method: 'DELETE' }),
  saveSettings: (settings: UserSettings) =>
    request<{ user: User }>('/settings', {
      method: 'PATCH',
      body: { settings },
    }),
  importFile: async (file: File) => {
    const res = await fetch('/api/import', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/octet-stream',
        'X-Filename': encodeURIComponent(file.name),
        Authorization: `Bearer ${getToken() || ''}`,
      },
      body: await file.arrayBuffer(),
    })
    const text = await res.text()
    let data: unknown = null
    try {
      data = text ? JSON.parse(text) : null
    } catch {
      data = null
    }
    if (!res.ok) {
      throw new ApiError(
        (data as { error?: string } | null)?.error || `导入失败（${res.status}）`,
        res.status,
      )
    }
    return data as { filename: string; text: string; chars: number; ext: string }
  },
  getLibrary: () =>
    request<{ books: import('./types').LibraryBook[] }>('/library'),
  saveLibrary: (books: import('./types').LibraryBook[]) =>
    request<{ ok: boolean; count: number }>('/library', {
      method: 'PUT',
      body: { books },
    }),
  saveAccount: (name: string) =>
    request<{ user: import('./types').User }>('/account', {
      method: 'PATCH',
      body: { name },
    }),
  originInfo: (title: string, author?: string) =>
    request<OriginInfoResult>('/origin-info', {
      method: 'POST',
      body: { title, author },
    }),
  collectUrl: (url: string, referer?: string) =>
    request<{
      url: string
      title: string
      text: string
      links: { text: string; href: string }[]
      tocUrl?: string
    }>('/collect-url', { method: 'POST', body: { url, referer } }),
  llm: (messages: ChatMessage[], temperature?: number) =>
    request<{ content: string }>('/llm', {
      method: 'POST',
      body: { messages, temperature },
    }),
}

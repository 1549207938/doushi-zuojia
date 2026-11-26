import { useEffect } from 'react'
import { useStore } from './store'
import { Icon, ToastProvider } from './components'
import { useHashRoute, navigate } from './router'
import Auth from './views/Auth'
import Projects from './views/Projects'
import NewProject from './views/NewProject'
import Settings from './views/Settings'
import Account from './views/Account'
import Favorites from './views/Favorites'
import Guide from './views/Guide'
import Reader from './views/Reader'
import ProjectLayout from './views/ProjectLayout'

function BootScreen() {
  return (
    <div className="center-screen">
      <span className="brand-mark">
        <Icon name="feather" size={22} />
      </span>
      <p>正在打开书房…</p>
    </div>
  )
}

function OfflineScreen({ onRetry }: { onRetry: () => void }) {
  return (
    <div className="center-screen">
      <div className="offline-card">
        <div className="empty-icon">
          <Icon name="alert" size={24} />
        </div>
        <h3>连不上后端服务</h3>
        <p>
          都是作家现在使用本地 Node 服务保存账号与作品。请确认服务已启动：
          <br />
          <code>npm run dev</code>
        </p>
        <button className="btn btn-primary" onClick={onRetry}>
          <Icon name="refresh" size={16} />
          重试连接
        </button>
      </div>
    </div>
  )
}

function Router() {
  const { status, user, projects, retry } = useStore()
  const route = useHashRoute()
  const seg = route
  const pid = seg[0] === 'p' ? seg[1] : null
  const project = pid ? projects.find((p) => p.id === pid) : undefined

  useEffect(() => {
    if (status === 'guest' && seg.length && seg[0] !== 'login' && seg[0] !== 'register') {
      navigate('/login')
    }
  }, [status, route])

  if (status === 'booting') return <BootScreen />
  if (status === 'offline') return <OfflineScreen onRetry={retry} />
  if (!user) {
    return <Auth mode={seg[0] === 'register' ? 'register' : 'login'} />
  }

  if (project) {
    return (
      <ProjectLayout
        project={project}
        sub={seg[2] || 'overview'}
        param={seg[3]}
        key={project.id}
      />
    )
  }

  if (pid) return <Projects />
  if (seg[0] === 'new') return <NewProject />
  if (seg[0] === 'account') return <Account />
  if (seg[0] === 'favorites') return <Favorites />
  if (seg[0] === 'guide') return <Guide />
  if (seg[0] === 'read') return <Reader kind={seg[1]} id={seg[2]} />
  if (seg[0] === 'settings') return <Settings />
  return <Projects />
}

export default function App() {
  return (
    <ToastProvider>
      <Router />
    </ToastProvider>
  )
}

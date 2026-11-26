import { Avatar, Icon, useToast } from '../components'
import { navigate } from '../router'
import { useStore } from '../store'

export default function Shell({
  children,
  active,
}: {
  children: React.ReactNode
  active?: 'projects' | 'favorites' | 'guide' | 'settings' | 'account'
}) {
  const { user, logout } = useStore()
  const { notify } = useToast()
  const aiReady =
    !!user &&
    user.settings.provider !== 'demo' &&
    (user.settings.apiKeySet || !!user.settings.apiKey)
  return (
    <div className="shell">
      <header className="topnav">
        <button className="brand brand-btn" onClick={() => navigate('/projects')}>
          <span className="brand-mark">
            <Icon name="feather" size={18} />
          </span>
          <span className="brand-name">都是作家</span>
        </button>
        <nav className="topnav-links">
          <button
            className={active === 'projects' ? 'on' : ''}
            onClick={() => navigate('/projects')}
          >
            我的作品
          </button>
          <button
            className={active === 'favorites' ? 'on' : ''}
            onClick={() => navigate('/favorites')}
          >
            我的收藏
          </button>
          <button
            className={active === 'guide' ? 'on' : ''}
            onClick={() => navigate('/guide')}
          >
            新手指南
          </button>
          <button
            className={active === 'settings' ? 'on' : ''}
            onClick={() => navigate('/settings')}
          >
            设置
          </button>
        </nav>
        <div className="topnav-user">
          <button
            className="user-entry"
            title="账号设置"
            onClick={() => navigate('/account')}
          >
            <Avatar name={user?.name || '访客'} />
            <span className="topnav-name">{user?.name}</span>
          </button>
          <button
            className="icon-btn"
            title="退出登录"
            onClick={() => {
              logout()
              navigate('/login')
              notify('已退出')
            }}
          >
            <Icon name="logout" size={18} />
          </button>
        </div>
      </header>
      {user && !aiReady && (
        <div className="ai-banner">
          <Icon name="sparkles" size={15} />
          <span>
            {user.settings.provider === 'demo'
              ? '演示模式：不调用真实 AI。配置 API Key 后即可启用生成。'
              : 'AI 服务待配置：选择服务商并填写 API Key 后，生成按钮才可用。'}
          </span>
          <button className="link-btn" onClick={() => navigate('/settings')}>
            去配置
          </button>
        </div>
      )}
      {children}
    </div>
  )
}

import { useEffect, useState } from 'react'
import { Field, Icon, useToast } from '../components'
import { navigate } from '../router'
import { useStore } from '../store'

export default function Auth({ mode }: { mode: 'login' | 'register' }) {
  const { login, register, demoLogin } = useStore()
  const { notify } = useToast()
  const [tab, setTab] = useState<'login' | 'register'>(mode)
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [show, setShow] = useState(false)
  const [busy, setBusy] = useState(false)

  useEffect(() => setTab(mode), [mode])

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (busy) return
    setBusy(true)
    setError(null)
    const err =
      tab === 'login'
        ? await login(email, password)
        : await register(name, email, password)
    setBusy(false)
    if (err) {
      setError(err)
      return
    }
    notify(tab === 'login' ? '欢迎回来' : '账号已创建，开始你的第一本书')
    navigate('/projects')
  }

  const switchTab = (t: 'login' | 'register') => {
    setTab(t)
    setError(null)
    navigate(t === 'login' ? '/login' : '/register')
  }

  return (
    <div className="auth">
      <section className="auth-art">
        <div className="petals" aria-hidden="true">
          {Array.from({ length: 9 }).map((_, i) => (
            <span key={i} className={`petal petal-${i}`} />
          ))}
        </div>
        <div className="brand">
          <span className="brand-mark">
            <Icon name="feather" size={22} />
          </span>
          <span className="brand-name">都是作家</span>
          <span className="brand-beta">长篇小说工作台</span>
        </div>
        <div className="auth-hero">
          <p className="eyebrow">把一部长篇写完</p>
          <h1>
            先搭骨架，
            <br />
            再填肉，
            <br />
            最后统一修皮。
          </h1>
          <p className="auth-lead">
            为写到一半的作品，准备的一间安静书房。
            <br />
            按四阶段工作流，一步一步，把剩下的章节写完。
          </p>
        </div>
        <ul className="auth-points">
          <li>
            <Icon name="layers" size={17} />
            续写圣经 · 文风、角色、设定、伏笔
          </li>
          <li>
            <Icon name="list" size={17} />
            幕结构 + 每批五章的细纲
          </li>
          <li>
            <Icon name="book" size={17} />
            逐章上下文包，按细纲生产
          </li>
          <li>
            <Icon name="scan" size={17} />
            去 AI 味扫描 · 一致性与节奏体检
          </li>
        </ul>
        <p className="auth-foot">
          从第一章骨架开始，写到最后一章。
        </p>
      </section>

      <section className="auth-panel">
        <div className="auth-card">
          <div className="auth-tabs">
            <button
              className={tab === 'login' ? 'on' : ''}
              onClick={() => switchTab('login')}
              type="button"
            >
              登录
            </button>
            <button
              className={tab === 'register' ? 'on' : ''}
              onClick={() => switchTab('register')}
              type="button"
            >
              注册
            </button>
          </div>

          <h2>{tab === 'login' ? '继续写下去' : '建立你的书房'}</h2>
          <p className="auth-sub">
            {tab === 'login'
              ? '回到上次停笔的那一页。'
              : '注册即可使用。作品与进度保存在这台设备上。'}
          </p>

          <form onSubmit={submit} className="auth-form">
            {tab === 'register' && (
              <Field label="笔名">
                <input
                  className="input"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="你希望被怎样称呼"
                />
              </Field>
            )}
            <Field label="邮箱">
              <input
                className="input"
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@example.com"
                required
              />
            </Field>
            <Field label="密码">
              <div className="input-wrap">
                <input
                  className="input"
                  type={show ? 'text' : 'password'}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="至少 6 位"
                  required
                />
                <button
                  type="button"
                  className="input-eye"
                  onClick={() => setShow((s) => !s)}
                  aria-label="显示密码"
                >
                  <Icon name="eye" size={16} />
                </button>
              </div>
            </Field>

            {error && (
              <div className="form-error">
                <Icon name="alert" size={15} />
                {error}
              </div>
            )}

            <button
              className="btn btn-primary btn-block"
              type="submit"
              disabled={busy}
            >
              {busy
                ? '请稍候…'
                : tab === 'login'
                  ? '进入书房'
                  : '创建账号'}
              {!busy && <Icon name="arrowRight" size={17} />}
            </button>
          </form>

          <div className="auth-or">
            <span>或</span>
          </div>

          <button
            className="btn btn-outline btn-block"
            type="button"
            disabled={busy}
            onClick={async () => {
              setBusy(true)
              setError(null)
              const err = await demoLogin()
              setBusy(false)
              if (err) {
                setError(err)
                return
              }
              notify('已进入演示模式', 'ok')
              navigate('/projects')
            }}
          >
            <Icon name="sparkles" size={17} />
            进入演示模式（空书房）
          </button>
          <p className="auth-note">
            演示账号不调用真实 AI；内置案例已清空，适合先熟悉四阶段流程。正式写作请登录自己的账号。
          </p>
        </div>
        <p className="auth-legal">
          本地部署版 · 账号与作品保存在本机服务端，不会上传第三方
        </p>
      </section>
    </div>
  )
}

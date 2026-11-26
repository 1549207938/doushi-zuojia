import { useState } from 'react'
import { Avatar, Field, Icon, Tag, useToast } from '../components'
import { useStore } from '../store'
import { navigate } from '../router'
import Shell from './Shell'

export default function Account() {
  const { user, projects, library, saveAccount, changePassword, logout } = useStore()
  const { notify } = useToast()
  const [name, setName] = useState(user?.name || '')
  const [savingName, setSavingName] = useState(false)
  const [pwOld, setPwOld] = useState('')
  const [pwNew, setPwNew] = useState('')
  const [pwConfirm, setPwConfirm] = useState('')
  const [pwBusy, setPwBusy] = useState(false)

  if (!user) return null

  const saveName = async () => {
    const value = name.trim()
    if (!value) {
      notify('昵称不能为空', 'warn')
      return
    }
    if (value === user.name) {
      notify('昵称没有变化', 'warn')
      return
    }
    setSavingName(true)
    const err = await saveAccount(value)
    setSavingName(false)
    if (err) notify(err, 'error')
    else notify('个人信息已更新')
  }

  const submitPassword = async () => {
    if (!pwOld || !pwNew) {
      notify('请填写原密码与新密码', 'warn')
      return
    }
    if (pwNew.length < 6) {
      notify('新密码至少 6 位', 'warn')
      return
    }
    if (pwNew !== pwConfirm) {
      notify('两次输入的新密码不一致', 'warn')
      return
    }
    setPwBusy(true)
    const err = await changePassword(pwOld, pwNew)
    setPwBusy(false)
    if (err) {
      notify(err, 'error')
      return
    }
    setPwOld('')
    setPwNew('')
    setPwConfirm('')
    notify('密码已更新，其它设备的登录已失效')
  }

  return (
    <Shell active="account">
      <main className="page page-mid">
        <div className="page-head">
          <div>
            <p className="eyebrow">账号</p>
            <h1 className="page-title">账号设置</h1>
            <p className="page-sub">个人信息、密码与登录状态。AI 与导出设置在同级的「设置」页。</p>
          </div>
          <div className="page-actions">
            <button className="btn btn-quiet" onClick={() => navigate('/settings')}>
              <Icon name="settings" size={15} />
              AI / 导出设置
            </button>
          </div>
        </div>

        <section className="card card-pad">
          <div className="card-head">
            <h3>个人信息</h3>
            <Tag tone="blue">{projects.length} 部作品 · {library.length} 本收藏</Tag>
          </div>
          <div className="account-profile">
            <Avatar name={user.name} />
            <div>
              <b>{user.name}</b>
              <p className="muted small">{user.email}</p>
            </div>
          </div>
          <div className="grid-2">
            <Field label="昵称 / 笔名" hint="会显示在作品封面和顶部导航">
              <input
                className="input"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="你的笔名"
              />
            </Field>
            <Field label="邮箱" hint="登录账号，暂不支持修改">
              <input className="input readonly" value={user.email} readOnly />
            </Field>
            <Field label="注册时间">
              <input
                className="input readonly"
                value={new Date(user.createdAt).toLocaleString('zh-CN')}
                readOnly
              />
            </Field>
            <Field label="数据保存" hint="账号、作品和收藏都保存在本机 Node 服务的 data/db.json">
              <input className="input readonly" value="本机数据库（自动同步）" readOnly />
            </Field>
          </div>
          <div className="settings-actions">
            <button className="btn btn-primary" onClick={saveName} disabled={savingName}>
              <Icon name="check" size={15} />
              {savingName ? '保存中…' : '保存个人信息'}
            </button>
          </div>
        </section>

        <section className="card card-pad">
          <div className="card-head">
            <h3>修改密码</h3>
          </div>
          <div className="grid-3">
            <Field label="原密码">
              <input
                className="input"
                type="password"
                value={pwOld}
                onChange={(e) => setPwOld(e.target.value)}
                placeholder="当前密码"
              />
            </Field>
            <Field label="新密码" hint="至少 6 位">
              <input
                className="input"
                type="password"
                value={pwNew}
                onChange={(e) => setPwNew(e.target.value)}
                placeholder="新密码"
              />
            </Field>
            <Field label="确认新密码">
              <input
                className="input"
                type="password"
                value={pwConfirm}
                onChange={(e) => setPwConfirm(e.target.value)}
                placeholder="再输一次"
              />
            </Field>
          </div>
          <div className="settings-actions">
            <button className="btn btn-outline" onClick={submitPassword} disabled={pwBusy}>
              <Icon name="lock" size={15} />
              {pwBusy ? '更新中…' : '更新密码'}
            </button>
          </div>
        </section>

        <section className="card card-pad">
          <div className="card-head">
            <h3>登录状态</h3>
          </div>
          <p className="muted small">
            退出后本机保存的登录 token 会删除；作品和收藏仍保存在服务端，下次登录还在。
          </p>
          <div className="settings-actions">
            <button
              className="btn btn-danger"
              onClick={() => {
                logout()
                navigate('/login')
                notify('已退出登录')
              }}
            >
              <Icon name="logout" size={15} />
              退出登录
            </button>
          </div>
        </section>
      </main>
    </Shell>
  )
}

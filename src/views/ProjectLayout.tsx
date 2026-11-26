import { useEffect, useState } from 'react'
import { useStore } from '../store'
import { navigate } from '../router'
import { Avatar, Icon } from '../components'
import { projectStats } from '../lib'
import type { Project } from '../types'
import Overview from './Overview'
import Bible from './Bible'
import Skeleton from './Skeleton'
import Chapters from './Chapters'
import ChapterStudio from './ChapterStudio'
import Compile from './Compile'
import Schedule from './Schedule'
import ProjectSettings from './ProjectSettings'

const PAGE_NAMES: Record<string, string> = {
  overview: '总览',
  bible: '续写圣经',
  skeleton: '幕与细纲',
  chapters: '逐章生产',
  chapter: '写作台',
  compile: '统稿',
  schedule: '更新计划',
  settings: '项目设置',
}

export default function ProjectLayout({
  project,
  sub,
  param,
}: {
  project: Project
  sub: string
  param?: string
}) {
  const { user, logout, saving, projects } = useStore()
  const [navOpen, setNavOpen] = useState(false)
  const stats = projectStats(project)
  const written = stats.written

  useEffect(() => {
    setNavOpen(false)
  }, [sub])

  const nav = [
    {
      key: 'overview',
      label: '总览',
      icon: 'layout',
      href: 'overview',
      badge: '',
    },
    {
      key: 'bible',
      label: '第 1 阶 · 续写圣经',
      icon: 'book',
      href: 'bible',
      badge: `${stats.bibleDone}/5`,
      done: stats.stage1,
    },
    {
      key: 'skeleton',
      label: '第 2 阶 · 幕与细纲',
      icon: 'layers',
      href: 'skeleton',
      badge: `${stats.approved}/${stats.total}`,
      done: stats.stage2,
    },
    {
      key: 'chapters',
      label: '第 3 阶 · 逐章生产',
      icon: 'pen',
      href: 'chapters',
      badge: `${written}/${stats.total}`,
      done: stats.stage3,
    },
    {
      key: 'compile',
      label: '第 4 阶 · 统稿',
      icon: 'flag',
      href: 'compile',
      badge: '',
      done: stats.stage3,
    },
    {
      key: 'schedule',
      label: '更新计划',
      icon: 'calendar',
      href: 'schedule',
      badge: '',
    },
    {
      key: 'settings',
      label: '项目设置',
      icon: 'settings',
      href: 'settings',
      badge: '',
    },
  ]

  const pageName = PAGE_NAMES[sub] || '总览'

  return (
    <div className="app">
      {navOpen && (
        <div className="sidebar-mask" onClick={() => setNavOpen(false)} />
      )}
      <aside className={`sidebar ${navOpen ? 'open' : ''}`}>
        <button className="side-brand" onClick={() => navigate('/projects')}>
          <span className="brand-mark">
            <Icon name="feather" size={17} />
          </span>
          <span className="brand-name">都是作家</span>
        </button>

        <div className="side-switch">
          <span className="side-switch-label">当前作品</span>
          <select
            className="side-switch-select"
            value={project.id}
            onChange={(e) => navigate(`/p/${e.target.value}/overview`)}
            aria-label="切换作品"
          >
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.title}
              </option>
            ))}
          </select>
        </div>

        <div className="side-project">
          <span className="side-project-genre">{project.genre}</span>
          <h2 className="side-project-title">{project.title}</h2>
          <p className="side-project-author">{project.author}</p>
          <div className="side-progress">
            <div className="side-progress-bar">
              <span
                style={{
                  width: `${
                    stats.total
                      ? Math.round((stats.written / stats.total) * 100)
                      : 0
                  }%`,
                }}
              />
            </div>
            <span className="side-progress-text">
              {stats.written} / {stats.total} 章
            </span>
          </div>
        </div>

        <nav className="side-nav">
          {nav.map((item) => (
            <button
              key={item.key}
              className={`side-link ${
                sub === item.key ||
                (item.key === 'chapters' && sub === 'chapter')
                  ? 'on'
                  : ''
              }`}
              onClick={() => navigate(`/p/${project.id}/${item.href}`)}
            >
              <Icon name={item.icon} size={17} />
              <span className="side-link-label">{item.label}</span>
              {item.done && (
                <Icon name="check" size={13} className="side-done" />
              )}
              {item.badge && <span className="side-badge">{item.badge}</span>}
            </button>
          ))}
        </nav>

        <div className="side-foot">
          <button className="side-link" onClick={() => navigate('/settings')}>
            <Icon name="settings" size={17} />
            <span className="side-link-label">设置</span>
          </button>
          <button
            className="side-link"
            onClick={() => navigate('/favorites')}
          >
            <Icon name="star" size={17} />
            <span className="side-link-label">我的收藏</span>
          </button>
          <button
            className="side-link"
            onClick={() => navigate('/guide')}
          >
            <Icon name="book" size={17} />
            <span className="side-link-label">新手指南</span>
          </button>
          <button
            className="side-link"
            onClick={() => navigate('/account')}
          >
            <Icon name="settings" size={17} />
            <span className="side-link-label">账号设置</span>
          </button>
          <button
            className="side-link"
            onClick={() => {
              logout()
              navigate('/login')
            }}
          >
            <Icon name="logout" size={17} />
            <span className="side-link-label">退出</span>
          </button>
        </div>
      </aside>

      <div className="main">
        <header className="topbar">
          <button
            className="icon-btn mobile-only"
            onClick={() => setNavOpen(true)}
            aria-label="打开菜单"
          >
            <Icon name="list" size={18} />
          </button>
          <div className="crumbs">
            <button onClick={() => navigate('/projects')}>首页</button>
            <Icon name="chevronRight" size={13} />
            <span className="crumb-strong">{project.title}</span>
            <Icon name="chevronRight" size={13} />
            <span>{pageName}</span>
          </div>
          <div className="topbar-right">
            <span className="save-state">
              <i className={saving ? 'busy' : ''} />
              {saving ? '正在同步…' : '已同步到云端'}
            </span>
            <button
              className="user-entry"
              title="账号设置"
              onClick={() => navigate('/account')}
            >
              <Avatar name={user?.name || 'U'} />
            </button>
          </div>
        </header>

        <div className="content">
          {sub === 'overview' && <Overview project={project} stats={stats} />}
          {sub === 'bible' && <Bible project={project} stats={stats} />}
          {sub === 'skeleton' && <Skeleton project={project} />}
          {sub === 'chapters' && <Chapters project={project} />}
          {sub === 'chapter' && (
            <ChapterStudio project={project} chapterNo={Number(param) || 1} />
          )}
          {sub === 'compile' && <Compile project={project} />}
          {sub === 'schedule' && <Schedule project={project} />}
          {sub === 'settings' && <ProjectSettings project={project} />}
        </div>
      </div>
    </div>
  )
}

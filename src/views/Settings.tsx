import { useState } from 'react'
import { Field, Icon, Segmented, Tag, useToast } from '../components'
import { chatCompletion } from '../lib'
import {
  EXPORT_FORMATS,
  getExportPrefs,
  pickExportFolder,
  saveExportFile,
  setExportPrefs,
  type ExportFormat,
} from '../export'
import type { UserSettings } from '../types'
import { useStore } from '../store'
import { navigate } from '../router'
import Shell from './Shell'

const PROVIDERS = [
  {
    id: 'deepseek',
    name: 'DeepSeek',
    desc: 'deepseek-chat / reasoner',
    baseUrl: 'https://api.deepseek.com',
    models: ['deepseek-chat', 'deepseek-reasoner'],
    keyUrl: 'https://platform.deepseek.com/api_keys',
  },
  {
    id: 'openai',
    name: 'OpenAI',
    desc: 'GPT-4o / 4o-mini',
    baseUrl: 'https://api.openai.com',
    models: ['gpt-4o-mini', 'gpt-4o', 'gpt-4.1-mini'],
    keyUrl: 'https://platform.openai.com/api-keys',
  },
  {
    id: 'qwen',
    name: '通义千问',
    desc: 'DashScope 兼容接口',
    baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode',
    models: ['qwen-plus', 'qwen-max', 'qwen-turbo'],
    keyUrl: 'https://bailian.console.aliyun.com/',
  },
  {
    id: 'moonshot',
    name: 'Kimi / Moonshot',
    desc: 'moonshot / kimi',
    baseUrl: 'https://api.moonshot.cn',
    models: ['moonshot-v1-8k', 'moonshot-v1-32k', 'kimi-latest'],
    keyUrl: 'https://platform.moonshot.cn/console/api-keys',
  },
  {
    id: 'zhipu',
    name: '智谱 GLM',
    desc: 'GLM-4 系列',
    baseUrl: 'https://open.bigmodel.cn/api/paas/v4',
    models: ['glm-4-plus', 'glm-4-air', 'glm-4-flash'],
    keyUrl: 'https://bigmodel.cn/usercenter/apikeys',
  },
  {
    id: 'custom',
    name: '自定义',
    desc: '任意 OpenAI 兼容接口',
    baseUrl: '',
    models: [],
    keyUrl: '',
  },
]

export default function Settings() {
  const { user, projects, saveSettings } = useStore()
  const { notify } = useToast()
  const [form, setForm] = useState<UserSettings>(
    user
      ? { ...user.settings, apiKey: '' }
      : {
          provider: 'demo',
          baseUrl: 'https://api.deepseek.com',
          apiKey: '',
          model: 'deepseek-chat',
          temperature: 0.85,
        },
  )
  const [testing, setTesting] = useState(false)
  const [preset, setPreset] = useState(() => {
    const hit = PROVIDERS.find(
      (p) => p.baseUrl && user?.settings.baseUrl.startsWith(p.baseUrl),
    )
    if (hit) return hit.id
    // 已配置 openai 但地址不属于任何预设 → 自定义，避免误高亮 DeepSeek
    return user?.settings.provider === 'openai' ? 'custom' : 'deepseek'
  })
  const configured =
    form.provider === 'openai' &&
    (!!form.apiKeySet || !!form.apiKey.trim())
  const applyPreset = (p: (typeof PROVIDERS)[number]) => {
    setPreset(p.id)
    set({
      provider: 'openai',
      baseUrl: p.baseUrl || form.baseUrl,
      model: p.models[0] || form.model,
    })
  }
  const [exportPrefs, setExportPrefsState] = useState(() => getExportPrefs())

  if (!user) return null

  const set = (patch: Partial<UserSettings>) =>
    setForm((f) => ({ ...f, ...patch }))

  const test = async () => {
    if (!form.apiKey.trim() && !form.apiKeySet) {
      notify('先填入 API Key', 'warn')
      return
    }
    setTesting(true)
    try {
      const err = await saveSettings(form)
      if (err) throw new Error(err)
      const out = await chatCompletion(form, [
        { role: 'user', content: '只回复两个字：可用' },
      ])
      notify(`连接成功：${out.slice(0, 24)}`)
    } catch (e) {
      notify(`连接失败：${(e as Error).message}`, 'error')
    } finally {
      setTesting(false)
    }
  }

  const exportAll = async () => {
    try {
      const way = await saveExportFile(
        '都是作家-全部作品备份.json',
        JSON.stringify({ projects }, null, 2),
        'application/json',
      )
      if (way !== 'cancel') notify(way === 'picker' ? '已导出全部作品' : '已下载全部作品备份')
    } catch (e) {
      if ((e as Error).name !== 'AbortError') notify(`导出失败：${(e as Error).message}`, 'error')
    }
  }

  const chooseDir = async () => {
    try {
      const name = await pickExportFolder()
      setExportPrefsState(getExportPrefs())
      notify(`默认导出文件夹：${name}`)
    } catch (e) {
      notify((e as Error).message, 'warn')
    }
  }

  const changeFormat = (format: ExportFormat) => {
    setExportPrefs({ format })
    setExportPrefsState(getExportPrefs())
  }

  return (
    <Shell active="settings">
      <main className="page page-mid">
        <div className="page-head">
          <div>
            <p className="eyebrow">设置</p>
            <h1 className="page-title">设置</h1>
            <p className="page-sub">AI 接口、导出偏好与本地数据；个人信息在「账号设置」。</p>
          </div>
          <div className="page-actions">
            <button className="btn btn-outline" onClick={() => navigate('/account')}>
              <Icon name="settings" size={15} />
              账号设置
            </button>
          </div>
        </div>

        <section className="card card-pad">
          <div className="card-head">
            <div>
              <h3>AI 生成</h3>
              <p className="muted small">
                选择服务商并填写 API Key；未配置时 AI 按钮不可用。
              </p>
            </div>
            <div className="row-gap">
              <Tag tone={configured ? 'green' : 'gold'}>
                {configured ? '已配置' : '待配置'}
              </Tag>
              {form.provider === 'demo' && <Tag tone="blue">演示模式</Tag>}
            </div>
          </div>

          {form.provider === 'demo' ? (
            <div className="callout mt">
              <Icon name="info" size={16} />
              当前是演示模式，不调用真实 AI；选择下方任一服务商并填写 Key
              后即可启用真实生成。
              <button
                className="btn btn-outline btn-sm ml"
                onClick={() => applyPreset(PROVIDERS[0])}
              >
                配置 DeepSeek
              </button>
            </div>
          ) : null}

          <div className="provider-grid">
            {PROVIDERS.map((p) => (
              <button
                key={p.id}
                className={`provider-card ${preset === p.id ? 'on' : ''}`}
                onClick={() => applyPreset(p)}
              >
                <b>{p.name}</b>
                <small>{p.desc}</small>
              </button>
            ))}
          </div>

          {form.provider !== 'demo' && (
            <div className="form-grid mt">
              <Field
                label="API Key"
                hint={
                  form.apiKeySet
                    ? '已保存在本机服务端；留空则不修改。'
                    : '保存在本机服务端数据库，只用于转发你的生成请求，不会出现在浏览器网络请求里。'
                }
              >
                <input
                  className="input"
                  type="password"
                  value={form.apiKey}
                  onChange={(e) => set({ apiKey: e.target.value })}
                  placeholder={form.apiKeySet ? '已配置 · 留空不修改' : 'sk-...'}
                />
              </Field>
              <div className="grid-2">
                <Field
                  label="接口地址"
                  hint="不要带 /v1/chat/completions，系统会自动补全。"
                >
                  <input
                    className="input"
                    value={form.baseUrl}
                    onChange={(e) => {
                      set({ baseUrl: e.target.value })
                      setPreset('custom')
                    }}
                    placeholder="https://api.deepseek.com"
                  />
                </Field>
                <Field label="模型">
                  <input
                    className="input"
                    list="model-list"
                    value={form.model}
                    onChange={(e) => set({ model: e.target.value })}
                    placeholder="deepseek-chat"
                  />
                  <datalist id="model-list">
                    {(PROVIDERS.find((p) => p.id === preset)?.models || []).map(
                      (m) => (
                        <option key={m} value={m} />
                      ),
                    )}
                  </datalist>
                </Field>
              </div>
              <Field label={`温度 ${form.temperature.toFixed(2)}`}>
                <input
                  className="range"
                  type="range"
                  min={0}
                  max={1.5}
                  step={0.05}
                  value={form.temperature}
                  onChange={(e) => set({ temperature: Number(e.target.value) })}
                />
              </Field>
              <div className="callout">
                <Icon name="info" size={16} />
                生成请求由本机服务转发（/api/llm）。获取 Key：
                {(() => {
                  const p = PROVIDERS.find((x) => x.id === preset)
                  return p?.keyUrl ? (
                    <a href={p.keyUrl} target="_blank" rel="noreferrer">
                      {p.name} 控制台
                    </a>
                  ) : (
                    '请到对应服务商控制台获取'
                  )
                })()}
                。若提示 Key 无效或余额不足，请检查 Key 与账户余额。
              </div>
            </div>
          )}

          {form.provider !== 'demo' && !configured && (
            <div className="callout mt">
              <Icon name="alert" size={16} />
              还没有填写 API Key：保存后不会启用 AI，填写 Key
              并测试连接成功后生成按钮才可用。
            </div>
          )}

          <div className="settings-actions">
            {form.provider !== 'demo' && (
              <button
                className="btn btn-outline"
                onClick={test}
                disabled={testing || !configured}
              >
                <Icon name="scan" size={15} />
                {testing ? '测试中…' : '测试连接'}
              </button>
            )}
            <button
              className="btn btn-primary"
              onClick={async () => {
                if (form.provider !== 'demo' && !configured) {
                  notify('请先填写 API Key 再保存', 'warn')
                  return
                }
                const err = await saveSettings(form)
                if (err) notify(err, 'error')
                else notify('设置已保存')
              }}
            >
              保存设置
            </button>
          </div>
        </section>

        <section className="card card-pad">
          <div className="card-head">
            <div>
              <h3>导出设置</h3>
              <p className="muted small">
                默认格式与文件夹只存在本机浏览器；每次导出仍会弹出系统「另存为」窗口确认位置。
              </p>
            </div>
          </div>
          <div className="grid-2">
            <Field label="默认导出格式">
              <select
                className="input"
                value={exportPrefs.format}
                onChange={(e) => changeFormat(e.target.value as ExportFormat)}
              >
                {EXPORT_FORMATS.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.label}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="默认导出文件夹" hint="需要 Chrome / Edge；保存窗口会从这里打开">
              <div className="export-dir-row">
                <button className="btn btn-outline btn-sm" onClick={chooseDir}>
                  <Icon name="folder" size={14} />
                  选择文件夹
                </button>
                <span className="export-dir-name">
                  {exportPrefs.dirName || '未选择（使用系统上次位置）'}
                </span>
              </div>
            </Field>
          </div>
        </section>

        <section className="card card-pad">
          <div className="card-head">
            <h3>数据与备份</h3>
          </div>
          <div className="settings-actions left">
            <button className="btn btn-outline" onClick={exportAll}>
              <Icon name="download" size={15} />
              导出全部作品
            </button>
          </div>
        </section>

        <section className="card card-pad about-card">
          <div className="card-head">
            <h3>关于都是作家</h3>
            <Tag tone="sakura">v0.2</Tag>
          </div>
          <p>
            一个把「续写圣经 → 幕与细纲 → 逐章生产 → 统稿」四阶段做成引导的写作工作台。账号、作品与 API Key 都存在你本机的 Node 服务里。
            它的核心不是替你写，而是让你在正确的时间做正确的决定：先搭骨架，再填肉，最后统一修皮。
          </p>
          <div className="about-points">
            <span>
              <Icon name="layers" size={15} /> 四阶段工作流
            </span>
            <span>
              <Icon name="book" size={15} /> 六件套上下文包
            </span>
            <span>
              <Icon name="scan" size={15} /> 去 AI 味扫描
            </span>
            <span>
              <Icon name="calendar" size={15} /> 更新排期
            </span>
          </div>
        </section>
      </main>
    </Shell>
  )
}

import { useStore } from './store'
import {
  DEFAULT_AI_RATIO,
  runWithAiRatio,
  useButtonRatio,
  type AiRatio,
} from './ai-ratio'
import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
} from 'react'
import { createPortal } from 'react-dom'
import { uid } from './lib'

/* ------------------------------------------------------------------ */
/* 图标                                                                */
/* ------------------------------------------------------------------ */

const ICONS: Record<string, React.ReactNode> = {
  feather: (
    <>
      <path d="M20.2 4.6a5 5 0 0 0-7.1 0L4 13.7V20h6.3l9.1-9.1a5 5 0 0 0 0-7.1Z" />
      <path d="M16 8 6 18" />
    </>
  ),
  plus: <path d="M12 5v14M5 12h14" />,
  arrowRight: <path d="M5 12h14M13 6l6 6-6 6" />,
  arrowLeft: <path d="M19 12H5M11 18l-6-6 6-6" />,
  chevronRight: <path d="M9 6l6 6-6 6" />,
  chevronDown: <path d="M6 9l6 6 6-6" />,
  book: (
    <>
      <path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H20v15.5H6.5A2.5 2.5 0 0 0 4 21V5.5Z" />
      <path d="M4 18.5A2.5 2.5 0 0 1 6.5 16H20" />
    </>
  ),
  layers: (
    <>
      <path d="M12 3 3 8l9 5 9-5-9-5Z" />
      <path d="m3 13 9 5 9-5" />
    </>
  ),
  list: (
    <>
      <path d="M9 6h12M9 12h12M9 18h12" />
      <circle cx="3.6" cy="6" r="1.1" />
      <circle cx="3.6" cy="12" r="1.1" />
      <circle cx="3.6" cy="18" r="1.1" />
    </>
  ),
  folder: (
    <>
      <path d="M3 7.5A2.5 2.5 0 0 1 5.5 5H10l2 2h6.5A2.5 2.5 0 0 1 21 9.5v8A2.5 2.5 0 0 1 18.5 20h-13A2.5 2.5 0 0 1 3 17.5v-10Z" />
    </>
  ),
  sun: (
    <>
      <circle cx="12" cy="12" r="4" />
      <path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" />
    </>
  ),
  moon: <path d="M20.5 14.2A8.5 8.5 0 0 1 9.8 3.5 8.5 8.5 0 1 0 20.5 14.2Z" />,
  pen: (
    <>
      <path d="M4 20h4l10.5-10.5a2.1 2.1 0 0 0-3-3L5 17v3Z" />
      <path d="m13.8 6.2 3 3" />
    </>
  ),
  check: <path d="m4 12 5 5L20 6" />,
  checkCircle: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="m8 12 3 3 5-6" />
    </>
  ),
  circle: <circle cx="12" cy="12" r="7.5" />,
  star: (
    <path d="m12 3.8 2.2 5 5.3 1-4 3.9 1 5.3-4.5-3-4.5 3 1-5.3-4-3.9 5.3-1 2.2-5Z" />
  ),
  sparkles: (
    <>
      <path d="m12 3 1.8 4.7L18.5 9.5l-4.7 1.8L12 16l-1.8-4.7L5.5 9.5l4.7-1.8L12 3Z" />
      <path d="m18.5 15 .8 2.2 2.2.8-2.2.8-.8 2.2-.8-2.2-2.2-.8 2.2-.8.8-2.2Z" />
    </>
  ),
  alert: (
    <>
      <path d="M12 4 2.5 20h19L12 4Z" />
      <path d="M12 10v4M12 17.5v.4" />
    </>
  ),
  calendar: (
    <>
      <rect x="3.5" y="5" width="17" height="15.5" rx="2" />
      <path d="M8 3v4M16 3v4M3.5 10h17" />
    </>
  ),
  clock: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M12 7.5V12l3.2 2" />
    </>
  ),
  settings: (
    <>
      <circle cx="12" cy="12" r="3" />
      <path d="M19.4 15a1.7 1.7 0 0 0 .3 1.9l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.9-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.9.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.9 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.9l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.9.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.9-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.9V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1Z" />
    </>
  ),
  logout: (
    <>
      <path d="M15 4h3a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-3" />
      <path d="m10 8-4 4 4 4M6 12h9" />
    </>
  ),
  user: (
    <>
      <circle cx="12" cy="8" r="3.5" />
      <path d="M4.5 20a7.5 7.5 0 0 1 15 0" />
    </>
  ),
  mail: (
    <>
      <rect x="3" y="5" width="18" height="14" rx="2" />
      <path d="m4 7 8 6 8-6" />
    </>
  ),
  lock: (
    <>
      <rect x="5" y="10" width="14" height="10" rx="2" />
      <path d="M8 10V7a4 4 0 0 1 8 0v3" />
    </>
  ),
  eye: (
    <>
      <path d="M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6S2 12 2 12Z" />
      <circle cx="12" cy="12" r="2.5" />
    </>
  ),
  trash: (
    <>
      <path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13" />
    </>
  ),
  download: <path d="M12 4v11M8 11l4 4 4-4M4 20h16" />,
  refresh: (
    <>
      <path d="M20 12a8 8 0 1 1-2.3-5.6" />
      <path d="M20 4v4h-4" />
    </>
  ),
  music: (
    <>
      <path d="M9 18V6l10-2v12" />
      <circle cx="6.5" cy="18" r="2.5" />
      <circle cx="16.5" cy="16" r="2.5" />
    </>
  ),
  heart: (
    <path d="M12 20s-7-4.3-7-9a4 4 0 0 1 7-2.6A4 4 0 0 1 19 11c0 4.7-7 9-7 9Z" />
  ),
  target: (
    <>
      <circle cx="12" cy="12" r="8" />
      <circle cx="12" cy="12" r="4" />
      <circle cx="12" cy="12" r="1" />
    </>
  ),
  x: <path d="M6 6l12 12M18 6 6 18" />,
  scan: (
    <>
      <path d="M4 8V6a2 2 0 0 1 2-2h2M16 4h2a2 2 0 0 1 2 2v2M20 16v2a2 2 0 0 1-2 2h-2M8 20H6a2 2 0 0 1-2-2v-2" />
      <path d="M7 12h10" />
    </>
  ),
  flag: <path d="M5 21V4h14l-3 4 3 4H5" />,
  layout: (
    <>
      <rect x="3" y="3" width="18" height="18" rx="2" />
      <path d="M9 3v18M9 9h12" />
    </>
  ),
  copy: (
    <>
      <rect x="8" y="8" width="12" height="12" rx="2" />
      <path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2" />
    </>
  ),
  info: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 11v5M12 7.6v.4" />
    </>
  ),
  leaf: (
    <>
      <path d="M5 19c0-7 4-13 14-14 0 10-6 14-13 14" />
      <path d="M5 19c2-5 5-8 10-10" />
    </>
  ),
  sliders: (
    <>
      <path d="M4 7h8M16 7h4M4 17h4M12 17h8" />
      <circle cx="14" cy="7" r="2" />
      <circle cx="10" cy="17" r="2" />
    </>
  ),
}

export function Icon({
  name,
  size = 18,
  className = '',
  strokeWidth = 1.6,
}: {
  name: keyof typeof ICONS | string
  size?: number
  className?: string
  strokeWidth?: number
}) {
  return (
    <svg
      className={`icon ${className}`}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {ICONS[name] || ICONS.circle}
    </svg>
  )
}

/* ------------------------------------------------------------------ */
/* 基础展示                                                             */
/* ------------------------------------------------------------------ */

export function Avatar({ name, size = 34 }: { name: string; size?: number }) {
  return (
    <span
      className="avatar"
      style={{ width: size, height: size, fontSize: size * 0.4 }}
    >
      {name.slice(0, 1)}
    </span>
  )
}

export function Tag({
  children,
  tone = 'gray',
}: {
  children: React.ReactNode
  tone?: 'gray' | 'sakura' | 'blue' | 'gold' | 'green'
}) {
  return <span className={`tag tag-${tone}`}>{children}</span>
}

export function Progress({ value }: { value: number }) {
  return (
    <div className="progress">
      <div
        className="progress-bar"
        style={{ width: `${Math.max(0, Math.min(100, value))}%` }}
      />
    </div>
  )
}

export function Ring({
  value,
  size = 92,
  stroke = 7,
  label,
  sub,
}: {
  value: number
  size?: number
  stroke?: number
  label?: string
  sub?: string
}) {
  const r = (size - stroke) / 2
  const c = 2 * Math.PI * r
  return (
    <div className="ring" style={{ width: size, height: size }}>
      <svg width={size} height={size}>
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          stroke="var(--line)"
          strokeWidth={stroke}
        />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          stroke="var(--sakura)"
          strokeWidth={stroke}
          strokeLinecap="round"
          strokeDasharray={`${(c * value) / 100} ${c}`}
          transform={`rotate(-90 ${size / 2} ${size / 2})`}
        />
      </svg>
      <div className="ring-text">
        <b>{label ?? `${Math.round(value)}%`}</b>
        {sub && <span>{sub}</span>}
      </div>
    </div>
  )
}

export function Empty({
  icon = 'feather',
  title,
  desc,
  action,
}: {
  icon?: string
  title: string
  desc?: string
  action?: React.ReactNode
}) {
  return (
    <div className="empty">
      <div className="empty-icon">
        <Icon name={icon} size={26} />
      </div>
      <h4>{title}</h4>
      {desc && <p>{desc}</p>}
      {action && <div className="empty-action">{action}</div>}
    </div>
  )
}

/* ------------------------------------------------------------------ */
/* 表单                                                                 */
/* ------------------------------------------------------------------ */

export function Field({
  label,
  hint,
  children,
  required,
  action,
}: {
  label: string
  hint?: string
  children: React.ReactNode
  required?: boolean
  action?: React.ReactNode
}) {
  return (
    <label className="field">
      <span className="label-row">
        <span className="label">
          {label}
          {required && <i className="req">*</i>}
        </span>
        {action}
      </span>
      {children}
      {hint && <span className="hint">{hint}</span>}
    </label>
  )
}

export function LockButton({
  locked,
  onLock,
  onUnlock,
  label = '确认不改',
  lockedLabel = '已锁定 · 后续生成一直使用',
}: {
  locked: boolean
  onLock: () => void
  onUnlock?: () => void
  label?: string
  lockedLabel?: string
}) {
  if (locked) {
    if (!onUnlock) {
      return (
        <span className="lock-badge">
          <Icon name="lock" size={12} />
          {lockedLabel}
        </span>
      )
    }
    return (
      <button
        type="button"
        className="lock-badge lock-badge-btn"
        title="点击可取消锁定，并查看哪些地方需要同步修改"
        onClick={onUnlock}
      >
        <Icon name="lock" size={12} />
        {lockedLabel}
        <span className="lock-badge-action">取消锁定</span>
      </button>
    )
  }
  return (
    <button
      type="button"
      className="lock-btn"
      title="锁定前会检查档案是否完整、是否与其它档案冲突"
      onClick={onLock}
    >
      <Icon name="lock" size={12} />
      {label}
    </button>
  )
}

export function Lockable({
  locked,
  children,
}: {
  locked: boolean
  children: React.ReactNode
}) {
  const ref = React.useRef<HTMLDivElement>(null)
  React.useEffect(() => {
    if (ref.current) {
      ;(ref.current as HTMLDivElement & { inert: boolean }).inert = locked
    }
  }, [locked])
  return (
    <div ref={ref} className={`lockable ${locked ? 'is-locked' : ''}`}>
      {children}
    </div>
  )
}

export function AiRatioControl({
  compact = false,
  value,
  onChange,
  ratioKey = 'default',
}: {
  compact?: boolean
  value?: AiRatio
  onChange?: (original: number) => void
  /** 独立比例存储的 key；不传时使用 default。 */
  ratioKey?: string
}) {
  const [storedRatio, setStoredRatio] = useButtonRatio(ratioKey)
  const ratio = value ?? storedRatio
  const setRatio = onChange ?? setStoredRatio
  const [open, setOpen] = useState(false)
  const wrapRef = React.useRef<HTMLSpanElement>(null)
  const closeTimer = React.useRef<ReturnType<typeof setTimeout> | null>(null)

  const cancelClose = () => {
    if (closeTimer.current) {
      clearTimeout(closeTimer.current)
      closeTimer.current = null
    }
  }
  const show = () => {
    cancelClose()
    setOpen(true)
  }
  // 延迟关闭：给鼠标留出从按钮移动到悬浮面板（含 7px 间隙）的时间。
  const scheduleClose = () => {
    cancelClose()
    closeTimer.current = setTimeout(() => {
      closeTimer.current = null
      setOpen(false)
    }, 220)
  }

  useEffect(
    () => () => {
      cancelClose()
    },
    [],
  )

  useEffect(() => {
    if (!open) return
    const onDoc = (e: MouseEvent) => {
      if (!wrapRef.current?.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('mousedown', onDoc)
    return () => document.removeEventListener('mousedown', onDoc)
  }, [open])

  const presets = [20, 30, 40, 50, 60, 70]
  return (
    <span
      ref={wrapRef}
      className={`ai-ratio-wrap ${open ? 'open' : ''}`}
      onMouseEnter={show}
      onMouseLeave={scheduleClose}
    >
      <button
        type="button"
        className={`ai-ratio-trigger ${compact ? 'compact' : ''}`}
        title={`AI 参考比例：原著 ${ratio.original}% / 续作 ${ratio.continuation}%；点击可调整`}
        onClick={(e) => {
          e.preventDefault()
          e.stopPropagation()
          show()
        }}
        onTouchStart={(e) => {
          e.stopPropagation()
          show()
        }}
        onMouseEnter={show}
      >
        <span className="ai-ratio-percent">%</span>
        {ratio.original}/{ratio.continuation}
      </button>
      <span
        className="ai-ratio-pop"
        onMouseEnter={show}
        onMouseLeave={scheduleClose}
        onMouseDown={(e) => e.stopPropagation()}
        onClick={(e) => e.stopPropagation()}
      >
        <span className="ai-ratio-head">
          <b>AI 参考比例</b>
          <button
            type="button"
            className="ai-ratio-reset"
            onClick={() => setRatio(DEFAULT_AI_RATIO.original)}
          >
            恢复 {DEFAULT_AI_RATIO.original}/{DEFAULT_AI_RATIO.continuation}
          </button>
        </span>
        <span className="ai-ratio-labels">
          <span>原著 {ratio.original}%</span>
          <span>续作 {ratio.continuation}%</span>
        </span>
        <span className="ai-ratio-track" aria-hidden="true">
          <span
            className="ai-ratio-track-orig"
            style={{ width: `${ratio.original}%` }}
          />
        </span>
        <input
          className="ai-ratio-range"
          type="range"
          min={0}
          max={100}
          step={5}
          value={ratio.original}
          aria-label="原著占比"
          onChange={(e) => setRatio(Number(e.target.value))}
        />
        <span className="ai-ratio-presets">
          {presets.map((n) => (
            <button
              key={n}
              type="button"
              className={ratio.original === n ? 'on' : ''}
              onClick={() => setRatio(n)}
            >
              {n}/{100 - n}
            </button>
          ))}
        </span>
        <span className="ai-ratio-hint">
          续作 = 你提供 / 已发布的正文；比例越高，AI 越偏向该来源。
        </span>
      </span>
    </span>
  )
}

export function AiButton({
  onGenerate,
  onPolish,
  disabled = false,
  polishDisabled = false,
  title = '让 AI 依据原作与已有章节生成',
  polishTitle = '只改表达，不改事实；适合已经有内容时使用',
  generateLabel = 'AI 生成',
  regenerateLabel = '重新生成',
  polishLabel = 'AI 润笔',
  ratioKey,
}: {
  onGenerate: () => Promise<void> | void
  onPolish?: () => Promise<void> | void
  disabled?: boolean
  polishDisabled?: boolean
  title?: string
  polishTitle?: string
  generateLabel?: string
  regenerateLabel?: string
  polishLabel?: string
  /** 每个按钮独立比例；列表项应传唯一 key。 */
  ratioKey?: string
}) {
  const { user } = useStore()
  const autoRatioKey = React.useId()
  const [ratio, setRatio] = useButtonRatio(ratioKey || `auto:${autoRatioKey}`)
  const aiReady =
    !!user &&
    user.settings.provider !== 'demo' &&
    (user.settings.apiKeySet || !!user.settings.apiKey)
  const [busy, setBusy] = useState(false)
  const [polishBusy, setPolishBusy] = useState(false)
  const [used, setUsed] = useState(false)
  return (
    <span className="ai-mini-row">
      <button
        type="button"
        className={`ai-mini ${used ? 'again' : ''}`}
        title={
          !aiReady
            ? '请先在「设置」选择 AI 服务并填写 API Key'
            : used
              ? '再生成一版，直到满意为止'
              : title
        }
        disabled={busy || disabled || !aiReady}
        onClick={async (e) => {
          e.preventDefault()
          e.stopPropagation()
          setBusy(true)
          try {
            await Promise.resolve(runWithAiRatio(ratio, () => onGenerate()))
            setUsed(true)
          } finally {
            setBusy(false)
          }
        }}
      >
        <Icon name={used ? 'refresh' : 'sparkles'} size={11} />
        {busy ? '生成中…' : used ? regenerateLabel : generateLabel}
      </button>
      {onPolish && (
        <button
          type="button"
          className="ai-mini polish"
          title={
            !aiReady
              ? '请先在「设置」选择 AI 服务并填写 API Key'
              : polishDisabled
                ? '先写一点内容再润笔'
                : polishTitle
          }
          disabled={busy || polishBusy || disabled || polishDisabled || !aiReady}
          onClick={async (e) => {
            e.preventDefault()
            e.stopPropagation()
            setPolishBusy(true)
            try {
              await Promise.resolve(runWithAiRatio(ratio, () => onPolish()))
            } finally {
              setPolishBusy(false)
            }
          }}
        >
          <Icon name="pen" size={11} />
          {polishBusy ? '润笔中…' : polishLabel}
        </button>
      )}
      <AiRatioControl value={ratio} onChange={setRatio} />
    </span>
  )
}

export function EditableText({
  value,
  onChange,
  multiline = true,
  rows = 3,
  placeholder,
  className = '',
  single,
}: {
  value: string
  onChange: (v: string) => void
  multiline?: boolean
  rows?: number
  placeholder?: string
  className?: string
  single?: boolean
}) {
  // 输入即提交：AI 生成/润笔在点击时才能拿到最新内容，而不是失焦前的旧值。
  if (multiline) {
    return (
      <textarea
        className={`editable ${className}`}
        rows={rows}
        value={value}
        placeholder={placeholder}
        onChange={(e) => onChange(e.target.value)}
      />
    )
  }
  return (
    <input
      className={`editable ${className}`}
      value={value}
      placeholder={placeholder}
      onChange={(e) => onChange(e.target.value)}
    />
  )
}

export function Segmented<T extends string>({
  value,
  options,
  onChange,
}: {
  value: T
  options: { value: T; label: string }[]
  onChange: (v: T) => void
}) {
  return (
    <div className="seg">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          className={`seg-item ${value === o.value ? 'on' : ''}`}
          onClick={() => onChange(o.value)}
        >
          {o.label}
        </button>
      ))}
    </div>
  )
}

/* ------------------------------------------------------------------ */
/* 弹层                                                                 */
/* ------------------------------------------------------------------ */

export function Modal({
  open,
  title,
  desc,
  children,
  footer,
  onClose,
  width = 560,
}: {
  open: boolean
  title: string
  desc?: string
  children: React.ReactNode
  footer?: React.ReactNode
  onClose: () => void
  width?: number
}) {
  useEffect(() => {
    if (!open) return
    const prev = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      document.body.style.overflow = prev
    }
  }, [open])

  if (!open) return null
  return createPortal(
    <div className="modal-mask" onMouseDown={onClose}>
      <div
        className="modal"
        style={{ width }}
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="modal-head">
          <div>
            <h3>{title}</h3>
            {desc && <p>{desc}</p>}
          </div>
          <button className="icon-btn" onClick={onClose} aria-label="关闭">
            <Icon name="x" size={18} />
          </button>
        </div>
        <div className="modal-body">{children}</div>
        {footer && <div className="modal-foot">{footer}</div>}
      </div>
    </div>,
    document.body,
  )
}

/* ------------------------------------------------------------------ */
/* Toast                                                               */
/* ------------------------------------------------------------------ */

interface ToastItem {
  id: string
  msg: string
  tone: 'ok' | 'warn' | 'error'
}

const ToastCtx = createContext<{
  notify: (msg: string, tone?: ToastItem['tone']) => void
}>({ notify: () => {} })

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([])
  const notify = useCallback(
    (msg: string, tone: ToastItem['tone'] = 'ok') => {
      const id = uid()
      setItems((x) => [...x, { id, msg, tone }])
      window.setTimeout(
        () => setItems((x) => x.filter((i) => i.id !== id)),
        3400,
      )
    },
    [],
  )
  return (
    <ToastCtx.Provider value={{ notify }}>
      {children}
      <div className="toast-wrap">
        {items.map((i) => (
          <div key={i.id} className={`toast toast-${i.tone}`}>
            <Icon
              name={i.tone === 'ok' ? 'checkCircle' : 'alert'}
              size={16}
            />
            <span>{i.msg}</span>
          </div>
        ))}
      </div>
    </ToastCtx.Provider>
  )
}

export const useToast = () => useContext(ToastCtx)

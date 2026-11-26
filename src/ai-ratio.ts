import { useState } from 'react'

/**
 * AI 参考比例：原著 / 续作。
 * - 续作 = 作者提供的同人正文 + 已经写好的章节 + 已发布章节
 * - 原著 = 原作资料库、原作全文与已有的原作角色/设定
 *
 * 每个 AI 按钮独立保存自己的比例；默认 40 / 60。
 * 作用域按当前项目（hash 里的 /p/:id）区分，不会跨项目串。
 */
export interface AiRatio {
  original: number
  continuation: number
}

export const DEFAULT_AI_RATIO: AiRatio = { original: 40, continuation: 60 }

function normalize(value: number): AiRatio {
  const raw = Number.isFinite(value) ? value : DEFAULT_AI_RATIO.original
  const original = Math.min(100, Math.max(0, Math.round(raw / 5) * 5))
  return { original, continuation: 100 - original }
}

function currentScope(): string {
  try {
    if (typeof window === 'undefined') return 'default'
    const match = window.location.hash.match(/#\/p\/([^/]+)\//)
    return match?.[1] || 'default'
  } catch {
    return 'default'
  }
}

function storageKey(key: string): string {
  return `april-ai-ratios:${currentScope()}:${key}`
}

function readRatio(key: string): AiRatio {
  try {
    if (typeof window === 'undefined') return DEFAULT_AI_RATIO
    const raw = window.localStorage.getItem(storageKey(key))
    if (raw !== null) {
      const parsed = JSON.parse(raw) as { original?: unknown }
      if (typeof parsed?.original === 'number') {
        return normalize(parsed.original)
      }
    }
  } catch {
    /* 读取失败时使用默认值 */
  }
  return DEFAULT_AI_RATIO
}

function writeRatio(key: string, ratio: AiRatio) {
  try {
    window.localStorage.setItem(storageKey(key), JSON.stringify(ratio))
  } catch {
    /* ignore */
  }
}

/** 一个按钮独立的比例：默认 40/60，修改后写入当前项目的 localStorage。 */
export function useButtonRatio(key: string): [AiRatio, (original: number) => void] {
  const [ratio, setRatio] = useState<AiRatio>(() => readRatio(key))
  const update = (original: number) => {
    const next = normalize(original)
    setRatio(next)
    writeRatio(key, next)
  }
  return [ratio, update]
}

/**
 * 调用 AI 时临时激活当前按钮的比例。
 * aiGenerate / aiPolish / buildPrompt 会在开始时读取它，
 * 因此无需给几十个调用点逐个加参数，也不会误用别的按钮的比例。
 */
let activeRatio: AiRatio = DEFAULT_AI_RATIO

export function getActiveAiRatio(): AiRatio {
  return activeRatio
}

export function runWithAiRatio<T>(
  ratio: AiRatio,
  fn: () => T | Promise<T>,
): T | Promise<T> {
  const previous = activeRatio
  activeRatio = ratio
  try {
    const result = fn()
    if (result && typeof (result as Promise<T>).then === 'function') {
      return (result as Promise<T>).finally(() => {
        activeRatio = previous
      })
    }
    activeRatio = previous
    return result
  } catch (error) {
    activeRatio = previous
    throw error
  }
}

export type AiRatioMode = 'original' | 'fan' | 'fanfic'

/** 给提示词用的比例说明，明确「续作」的范围和权重方向。 */
export function ratioInstruction(
  ratio: AiRatio = DEFAULT_AI_RATIO,
  mode: AiRatioMode = 'fanfic',
): string {
  const o = ratio.original
  const c = ratio.continuation
  const definition =
    mode === 'fanfic'
      ? '续作 = 作者已写的同人正文 + 已写/已发布章节；原著 = 原作资料库与原作全文。'
      : mode === 'fan'
        ? '原著 = 原作正文；续作 = 已经写好的续写章节与已发布章节。'
        : '原著指已有设定与资料；续作 = 已经写好的正文与已发布章节。'
  const emphasis =
    c >= 65
      ? '本次更偏向续作：多沿用续作的人物关系、说话方式、当前冲突与已发生事件，不要用原著覆盖续作。'
      : o >= 65
        ? '本次更偏向原著：多保留原著的角色语气、已确立事实与细节；但不得改写续作里已经发生的事。'
        : '本次在原著与续作之间保持平衡：人物关系与当前剧情以续作为准，角色语气与既定事实参考原著。'
  return `本次参考比例：原著 ${o}% / 续作 ${c}%。${definition}${emphasis}`
}

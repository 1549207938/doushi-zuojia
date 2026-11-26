import type { SourceChapter } from './types'
import { countWords } from './lib'

const CN_DIGITS: Record<string, number> = {
  零: 0,
  一: 1,
  二: 2,
  两: 2,
  三: 3,
  四: 4,
  五: 5,
  六: 6,
  七: 7,
  八: 8,
  九: 9,
}

const CN_UNITS: Record<string, number> = { 十: 10, 百: 100, 千: 1000 }

/** 中文数字 → 阿拉伯数字（支持到千万，如 第一千六百一十四章）。 */
function cnToNumber(raw: string): number | null {
  const s = raw.trim()
  if (/^\d+$/.test(s)) return Number(s)
  if (!s || !/^[零一二三四五六七八九十百千万两]+$/.test(s)) return null
  let total = 0
  let section = 0
  let num = 0
  for (const ch of s) {
    if (ch in CN_DIGITS) {
      num = CN_DIGITS[ch]
    } else if (ch === '万') {
      section = (section + num) * 10000
      total += section
      section = 0
      num = 0
    } else {
      const unit = CN_UNITS[ch]
      if (!unit) return null
      section += (num || 1) * unit
      num = 0
    }
  }
  return total + section + num
}

/** 清理 Word/晋江导出常见的超链接残留 */
export function stripDocArtifacts(text: string): string {
  return text
    .replace(/\u00a0/g, ' ')
    .replace(/HYPERLINK\s+"[^"]*"/g, '')
    .replace(/"[^"\n]{0,300}(?:_blank|\/Users\/)[^"\n]{0,300}"/g, '')
    .replace(/\\x\/_blank\S*/g, '')
    .replace(/\\t/g, ' ')
    .replace(/https?:\/\/[^\s）)]+/g, '')
    .replace(/\t/g, ' ')
    .replace(/[ \u3000]+$/gm, '')
    .replace(/\n{3,}/g, '\n\n')
}

/**
 * 识别「第 X 章」标题并按章号排序。
 * 兼容：标题与正文同一行、标题带晋江链接、前言/无序章。
 */
export function parseChapters(raw: string): SourceChapter[] {
  const text = stripDocArtifacts(raw.replace(/\r\n/g, '\n'))
  const lines = text.split('\n')
  const marks: { line: number; num: number | null; title: string }[] = []

  lines.forEach((line, i) => {
    const m = line.match(/^\s*第([一二三四五六七八九十百零两\d]+)章[\s:：·、-]*(.*)$/)
    if (!m) return
    const num = cnToNumber(m[1])
    const title = m[2]
      .replace(/["'“”]/g, '')
      .replace(/\\x\/_blank\S*/g, '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 40)
    marks.push({ line: i, num, title })
  })

  if (!marks.length) {
    const body = text.trim()
    return body ? [{ chapter: 1, title: '', text: body }] : []
  }

  const chapters: { num: number | null; title: string; text: string }[] = []
  if (marks[0].line > 0) {
    const preface = lines.slice(0, marks[0].line).join('\n').trim()
    if (preface) chapters.push({ num: null, title: '开篇', text: preface })
  }
  marks.forEach((mark, i) => {
    const end = i + 1 < marks.length ? marks[i + 1].line : lines.length
    const body = lines
      .slice(mark.line + 1, end)
      .join('\n')
      .trim()
    chapters.push({ num: mark.num, title: mark.title, text: body })
  })

  const ordered = chapters
    .filter((c) => c.text)
    .map((c, i) => ({ ...c, idx: i }))
    .sort((a, b) => {
      if (a.num === null && b.num === null) return a.idx - b.idx
      if (a.num === null) return -1
      if (b.num === null) return 1
      return a.num - b.num
    })

  return ordered.map((c, i) => ({
    chapter: i + 1,
    title: c.title,
    text: c.text,
  }))
}

export function chapterPreview(chapters: SourceChapter[]): string {
  return chapters
    .map(
      (c) =>
        `第${c.chapter}章 ${c.title || '未命名'} · ${countWords(c.text).toLocaleString()} 字`,
    )
    .join('\n')
}

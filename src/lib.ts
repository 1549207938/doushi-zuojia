import { canonPromptBlock } from './canon'
import { getActiveAiRatio, ratioInstruction } from './ai-ratio'
import type {
  Act,
  CharacterCard,
  ChatMessage,
  Outline,
  Chapter,
  Project,
  ScanIssue,
  ScanReport,
  UpdatePlan,
  UserSettings,
  Version,
} from './types'
import { api } from './api'

/* ------------------------------------------------------------------ */
/* 基础工具                                                             */
/* ------------------------------------------------------------------ */

export const uid = () =>
  Math.random().toString(36).slice(2, 9) + Date.now().toString(36).slice(-4)

export const nowTs = () => Date.now()

export const countWords = (text: string) =>
  (text || '').replace(/\s+/g, '').length

export const clamp = (n: number, min: number, max: number) =>
  Math.max(min, Math.min(max, n))

export const WEEK_CN = ['日', '一', '二', '三', '四', '五', '六']

export const todayISO = () => new Date().toISOString().slice(0, 10)

export const parseISO = (iso: string) => {
  const [y, m, d] = iso.split('-').map(Number)
  return new Date(y, (m || 1) - 1, d || 1)
}

export const formatISO = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(
    d.getDate(),
  ).padStart(2, '0')}`

export const addDays = (iso: string, n: number) => {
  const d = parseISO(iso)
  d.setDate(d.getDate() + n)
  return formatISO(d)
}

export const cnDate = (iso: string) => {
  if (!iso) return ''
  const d = parseISO(iso)
  return `${d.getMonth() + 1} 月 ${d.getDate()} 日 · 周${WEEK_CN[d.getDay()]}`
}

export const relativeTime = (ts: number) => {
  const diff = Date.now() - ts
  const min = Math.floor(diff / 60000)
  if (min < 1) return '刚刚'
  if (min < 60) return `${min} 分钟前`
  const h = Math.floor(min / 60)
  if (h < 24) return `${h} 小时前`
  const d = Math.floor(h / 24)
  if (d < 30) return `${d} 天前`
  return new Date(ts).toLocaleDateString('zh-CN')
}

export const splitLines = (text: string) =>
  (text || '')
    .split(/\n+/)
    .map((s) => s.trim())
    .filter(Boolean)

export const excerpt = (text: string, n = 60) =>
  text.length > n ? text.slice(0, n) + '…' : text

/* ------------------------------------------------------------------ */
/* 更新计划                                                             */
/* ------------------------------------------------------------------ */

export interface ScheduledChapter {
  chapter: number
  date: string
}

export function buildSchedule(
  plan: UpdatePlan,
  fromChapter: number,
  toChapter: number,
): ScheduledChapter[] {
  const out: ScheduledChapter[] = []
  if (!plan.startDate || fromChapter > toChapter) return out
  const weekdays = plan.weekdays.length ? plan.weekdays : [1, 3, 5]
  const per = clamp(plan.perSession || 1, 1, 5)
  let date = plan.startDate
  let chapter = fromChapter
  let guard = 0
  while (chapter <= toChapter && guard < 800) {
    const d = parseISO(date)
    if (weekdays.includes(d.getDay())) {
      for (let k = 0; k < per && chapter <= toChapter; k++) {
        out.push({ chapter, date })
        chapter++
      }
    }
    date = addDays(date, 1)
    guard++
  }
  return out
}

export function nextTask(project: Project): ScheduledChapter | null {
  const all = buildSchedule(project.plan, project.existingCount + 1, project.targetChapters)
  const unfinished = all.filter((s) => {
    const ch = project.chapters.find((c) => c.chapter === s.chapter)
    return !ch || ch.status !== 'done'
  })
  return unfinished[0] || null
}

/* ------------------------------------------------------------------ */
/* 「去 AI 味」扫描器                                                    */
/* ------------------------------------------------------------------ */

const AVOID_SPLIT = /[；;、,，。\n]+/

export function scanText(
  text: string,
  project?: Project,
  chapterNo?: number,
): ScanReport {
  const clean = (text || '').replace(/\r/g, '')
  const words = countWords(clean)
  const paragraphs = clean
    .split(/\n\s*\n/)
    .map((s) => s.trim())
    .filter(Boolean)
  const issues: ScanIssue[] = []
  const push = (
    type: ScanIssue['type'],
    severity: ScanIssue['severity'],
    title: string,
    detail: string,
    ex: string,
  ) =>
    issues.push({ id: uid(), type, severity, title, detail, excerpt: ex })

  const dialogueChars = Array.from(
    clean.matchAll(/[“"]([^”"]{0,300})[”"]/g),
  ).reduce((a, m) => a + countWords(m[1]), 0)
  const dialogueRatio = words ? dialogueChars / words : 0

  const metaphors = (clean.match(/像|仿佛|如同|好似|宛如|像是/g) || []).length
  const metaphorPer1000 = words ? (metaphors / words) * 1000 : 0

  const sentences = clean
    .split(/[。！？!?…]+/)
    .map((s) => s.trim())
    .filter(Boolean)
  const avgSentence = sentences.length ? words / sentences.length : 0

  /* 1. 段落结尾是不是都在「金句总结」 */
  const punchyEnds = paragraphs.filter((p) => {
    const parts = p.split(/[。！？!?…]/).filter((s) => s.trim())
    if (parts.length < 2) return false
    return countWords(parts[parts.length - 1]) <= 16 && countWords(p) > 50
  })
  const punchyRatio = paragraphs.length ? punchyEnds.length / paragraphs.length : 0
  if (punchyRatio > 0.32 && paragraphs.length >= 4) {
    push(
      '句式',
      'high',
      '总结陈词式结尾偏多',
      `约 ${Math.round(punchyRatio * 100)}% 的段落以短句收尾，容易读成 AI 的「金句习惯」。把其中一半改成动作、沉默或未说完的话。`,
      punchyEnds[0] ? excerpt(punchyEnds[0], 48) : '',
    )
  }

  /* 2. 对称心理描写 */
  const symmetry = (
    clean.match(/既[^。！？]{1,24}又|不仅[^。！？]{1,24}而且|一方面[^。！？]{1,30}另一方面/g) ||
    []
  ).length
  if (symmetry >= 2) {
    push(
      '句式',
      'mid',
      '对称心理描写',
      `出现 ${symmetry} 处「既……又……」式并列。保留最必要的一处，其余打散成动作、停顿或只写一半。`,
      '',
    )
  }

  /* 3. 比喻密度 */
  if (metaphorPer1000 > 5) {
    push(
      '比喻',
      'mid',
      '比喻密度偏高',
      `每千字约 ${metaphorPer1000.toFixed(1)} 个比喻。删掉一半过于工整的，只留最不像「设计过」的那个。`,
      '',
    )
  }

  /* 4. 对话比例 */
  if (words > 300 && dialogueRatio < 0.12) {
    push(
      '对话',
      'low',
      '对话偏少',
      `对话占比约 ${Math.round(dialogueRatio * 100)}%。若本章是冲突或关系推进章，适当加入带毛边的对话会更透气。`,
      '',
    )
  }

  /* 5. 角色缺席 */
  if (project && chapterNo) {
    const outline = project.outlines.find((o) => o.chapter === chapterNo)
    if (outline) {
      const missing = outline.characters.filter((name) => {
        if (!name) return false
        if (clean.includes(name)) return false
        const given2 = name.length > 2 ? name.slice(-2) : name
        const given1 = name.slice(-1)
        return !clean.includes(given2) && !clean.includes(given1)
      })
      if (missing.length) {
        push(
          '角色',
          'high',
          '细纲角色未出场',
          `细纲安排了「${missing.join('、')}」，正文里没有出现。确认是有意删除，还是漏写。`,
          '',
        )
      }
    }
  }

  /* 6. 违反「不想要」清单 */
  if (project) {
    const avoidList = project.bible.direction.avoid
      .split(AVOID_SPLIT)
      .map((s) => s.trim())
      .filter((s) => countWords(s) >= 3)
    const hits = avoidList.filter((phrase) => clean.includes(phrase))
    if (hits.length) {
      push(
        '事实',
        'high',
        '触及「不想要」清单',
        `正文出现：${hits.join('；')}。请确认是否违背了总体方向声明。`,
        '',
      )
    }
  }

  /* 7. 字数 */
  if (project && words > 0) {
    const target = project.wordsPerChapter
    if (words < target * 0.72) {
      push(
        '节奏',
        'high',
        '字数不足',
        `当前 ${words} 字，目标 ${target} 字。建议分两段续写后半章，不要压缩着写。`,
        '',
      )
    } else if (words > target * 1.2) {
      push('节奏', 'low', '字数超出较多', `当前 ${words} 字，可考虑拆成两章。`, '')
    }
  }

  /* 8. 段落过长 */
  const longParas = paragraphs.filter((p) => countWords(p) > 420)
  if (longParas.length) {
    push(
      '节奏',
      'low',
      '段落过长',
      `有 ${longParas.length} 段超过 400 字，手机阅读会累。考虑按场景或视角切换分段。`,
      excerpt(longParas[0], 40),
    )
  }

  let score = 100
  for (const i of issues) {
    score -= i.severity === 'high' ? 16 : i.severity === 'mid' ? 9 : 4
  }
  score = clamp(Math.round(score), 0, 100)

  return {
    words,
    paragraphs: paragraphs.length,
    dialogueRatio,
    metaphorPer1000,
    avgSentence,
    issues,
    score,
  }
}

/* ------------------------------------------------------------------ */
/* AI：上下文包 / 演示引擎 / OpenAI 兼容调用                              */
/* ------------------------------------------------------------------ */

export interface ContextPackItem {
  key: string
  label: string
  detail: string
  ready: boolean
  content: string
}

export function buildContextPack(
  project: Project,
  chapterNo: number,
  previousTail: string,
): ContextPackItem[] {
  const outline = project.outlines.find((o) => o.chapter === chapterNo)
  const names = outline?.characters || []
  const cards = project.bible.characters.filter((c) => names.includes(c.name))
  const entries = project.bible.worldEntries
  const fores = project.bible.foreshadows.filter(
    (f) =>
      (outline?.payoffs || []).includes(f.id) ||
      (outline?.setups || []).includes(f.id),
  )
  const decisions = project.decisions || []
  const answered = decisions.filter((d) => d.answer.trim())
  const items: ContextPackItem[] = [
    {
      key: 'decisions',
      label: '创作决策',
      detail: decisions.length
        ? `${answered.length}/${decisions.length} 已确认`
        : '未设置',
      ready: answered.length > 0,
      content: answered
        .map((d) => `Q：${d.question}\nA：${d.answer}`)
        .join('\n\n'),
    },
    {
      key: 'style',
      label: '文风样本库',
      detail: `${project.bible.styleSamples.length} 段 · 每次生成必附`,
      ready: project.bible.styleSamples.length > 0,
      content: [
        project.bible.styleTraits
          ? `风格特征：${project.bible.styleTraits}`
          : '',
        ...project.bible.styleSamples.map(
          (s) => `【${s.source}】${s.text}\n批注：${s.note}`,
        ),
      ]
        .filter(Boolean)
        .join('\n\n'),
    },
    {
      key: 'timeline',
      label: '叙事时间线',
      detail: project.bible.timeline?.length
        ? `${project.bible.timeline.length} 个节点`
        : '未整理',
      ready: !!project.bible.timeline?.length,
      content: (project.bible.timeline || [])
        .map(
          (e, i) =>
            `${i + 1}. ${e.time}｜${e.event}${e.note ? `（${e.note}）` : ''}`,
        )
        .join('\n'),
    },
    {
      key: 'characters',
      label: '本章角色卡',
      detail: cards.length ? names.join('、') : '待补充角色',
      ready: cards.length > 0,
      content: cards
        .map(
          (c) =>
            `${c.name}（${c.role}）\n动机：${c.motivation}\n恐惧：${c.fear}\n说话习惯：${c.speech}\n绝不会：${c.never}${c.notes ? `\n边界：${c.notes}` : ''}`,
        )
        .join('\n\n'),
    },
    {
      key: 'world',
      label: '世界书条目',
      detail: `${entries.length} 条 · 全量注入`,
      ready: entries.length > 0,
      content: entries.map((e) => `【${e.title}】${e.content}`).join('\n\n'),
    },
    {
      key: 'canon',
      label: '原作参照',
      detail: project.canon?.entries.length
        ? `${project.canon.entries.length} 条 · ${
            project.canon.sources?.length || 0
          } 条原始资料 · 冲突时以同人档案为准`
        : project.canon?.sources?.length
          ? `${project.canon.sources.length} 条原始资料（待 AI 整理）`
          : '未录入原作资料',
      ready: !!(
        project.canon?.entries.length || project.canon?.sources?.length
      ),
      content: [
        canonPromptBlock(project.canon?.entries || [], 6000),
        (project.canon?.sources || [])
          .filter((s) => String(s.text || '').trim())
          .slice(0, 2)
          .map(
            (s) =>
              `【原始资料：${s.title}】\n${String(s.text || '').slice(0, 1200)}`,
          )
          .join('\n\n'),
      ]
        .filter(Boolean)
        .join('\n\n'),
    },
    {
      key: 'foreshadow',
      label: '伏笔清单',
      detail: fores.length
        ? `本章动到 ${fores.length} 条`
        : '本章不回收 / 不埋设',
      ready: true,
      content: fores
        .map(
          (f) =>
            `${f.id}（第${f.plantedCh}章埋，计划第${f.plannedCh}章回收）：${f.content}`,
        )
        .join('\n'),
    },
    {
      key: 'prev',
      label: '上一章衔接',
      detail: previousTail ? `最后 ${countWords(previousTail)} 字` : '首章',
      ready: previousTail.length > 0,
      content: previousTail,
    },
    {
      key: 'outline',
      label: '本章细纲',
      detail: outline ? `第 ${chapterNo} 章 · 已冻结` : '尚未生成细纲',
      ready: !!outline,
      content: outline
        ? `核心事件：${outline.event}\n涉及角色：${outline.characters.join('、')}\n情绪曲线：${outline.emotionFrom} → ${outline.emotionTo}\n回收伏笔：${outline.payoffs.join('、') || '无'}\n埋设伏笔：${outline.setups.join('、') || '无'}\n结尾钩子：${outline.hook}`
        : '',
    },
  ]
  // 原创项目没有原作参照，不把空块塞进上下文包
  return items.filter(
    (it) =>
      it.key !== 'canon' ||
      (!!project.originWork && !!project.canon?.entries.length),
  )
}

const LOCK_NAMES: Record<string, string> = {
  style: '文风与时间线',
  chars: '角色卡',
  world: '世界书',
  summary: '章节摘要与伏笔',
  direction: '总体方向与创作决策',
  canon: '原作参照',
}

export function buildPrompt(
  project: Project,
  chapterNo: number,
  previousTail: string,
  part: '前半章' | '后半章' | '整章' = '整章',
): string {
  const pack = buildContextPack(project, chapterNo, previousTail)
  const section = (k: string) =>
    pack.find((i) => i.key === k)?.content || ''
  const outline = project.outlines.find((o) => o.chapter === chapterNo)
  const ratio = getActiveAiRatio()
  const ratioMode =
    project.workMode ||
    (project.creatorRole === 'fan'
      ? 'fan'
      : project.originWork || project.canon
        ? 'fanfic'
        : 'original')
  const canonText = section('canon').slice(
    0,
    Math.round(2000 + 5000 * (ratio.original / 100)),
  )
  return [
    `你是一位中文长篇小说作者，正在续写《${project.title}》。`,
    `当前要写第 ${chapterNo} 章（${part}）。`,
    '',
    '## 创作决策（作者已拍板，必须遵守）',
    section('decisions'),
    '',
    '## 本次参考比例',
    ratioInstruction(ratio, ratioMode),
    '',
    ...(Object.entries(project.bible.locks || {})
      .filter(([, v]) => v)
      .length
      ? [
          '## 已锁定档案',
          '以下档案作者已确认不改，生成时必须严格遵循，不得改写：' +
            Object.entries(project.bible.locks || {})
              .filter(([, v]) => v)
              .map(([k]) => LOCK_NAMES[k] || k)
              .join('、'),
          '',
        ]
      : []),
    '## 文风样本（必须模仿其节奏与克制感）',
    section('style'),
    '',
    '## 叙事时间线（按故事发生顺序，不是章节顺序）',
    section('timeline'),
    '',
    '## 本章角色卡',
    section('characters'),
    '',
    '## 世界书设定',
    section('world'),
    '',
    ...(project.canon?.entries.length
      ? [
          '## 原作参照（角色、时间线、剧情等已确立事实；与上面的同人档案冲突时，以同人档案为准）',
          canonText,
          '',
        ]
      : []),
    '## 伏笔清单',
    section('foreshadow'),
    '',
    '## 上一章结尾（保证衔接）',
    previousTail,
    '',
    '## 本章细纲（不得超出范围自由发挥）',
    section('outline'),
    '',
    `## 硬性要求`,
    `1. 目标字数 ${project.wordsPerChapter} 字左右，分 4—6 个场景。`,
    `2. 对话与叙述比例参考文风样本。`,
    `3. 不得新增细纲之外的重大情节、不得改变人物关系。`,
    `4. 结尾必须落在细纲给出的钩子上。`,
    `5. 避免每段都以金句收尾；避免「既……又……」式对称心理描写。`,
    project.bible.direction.avoid
      ? `6. 绝对不要出现：${project.bible.direction.avoid}`
      : '',
  ]
    .filter(Boolean)
    .join('\n')
}

/* ---------------- 演示引擎 ---------------- */

const pick = <T,>(arr: T[], i: number) => arr[Math.abs(i) % Math.max(arr.length, 1)]

export function demoActs(project: Project): Act[] {
  const from = project.existingCount + 1
  const to = project.targetChapters
  const span = Math.max(to - from + 1, 4)
  const size = Math.ceil(span / 4)
  // 演示模式也不能套用别的作品的人名；优先用本项目角色卡，没有就用中性占位。
  const cast = project.bible.characters.map((c) => c.name).filter(Boolean)
  const leads = cast.length ? cast.slice(0, 3) : ['主角', '重要角色']
  const defs = [
    {
      name: '第一幕 · 开端',
      theme: '日常与缺口',
      conflict: '主角想要的，与现在的处境对不上',
      change: ['被现状推着走', '第一次主动迈出一步'],
    },
    {
      name: '第二幕 · 对峙',
      theme: '试探与代价',
      conflict: '目标推进了，但关系开始出现裂缝',
      change: ['回避冲突', '被迫表态'],
    },
    {
      name: '第三幕 · 转折',
      theme: '失去与选择',
      conflict: '旧的解决办法失效，必须付出代价',
      change: ['抓住旧办法不放', '做出不可逆的选择'],
    },
    {
      name: '第四幕 · 收束',
      theme: '余波与前行',
      conflict: '选择之后，关系与生活都要重新安放',
      change: ['等待一个答案', '带着结果继续生活'],
    },
  ]
  return defs.map((def, i) => {
    const startCh = from + i * size
    const endCh = i === 3 ? to : Math.min(from + (i + 1) * size - 1, to)
    return {
      id: uid(),
      name: def.name,
      theme: def.theme,
      startCh,
      endCh,
      conflict: def.conflict,
      climaxCh: Math.max(startCh, endCh - 2),
      closeCh: endCh,
      changes: leads.map((c) => ({
        character: c,
        from: def.change[0],
        to: def.change[1],
      })),
    }
  })
}

export function demoOutlines(
  project: Project,
  startChapter: number,
  count = 5,
): Outline[] {
  const events = [
    '一次没有说出口的探望',
    '旧物被翻出来，两人第一次谈起手术那天',
    '一场练习被打断',
    '一个必须替对方做的决定',
    '雨夜里的等待',
    '舞台灯亮起之前',
    '一封迟到很久的信',
    '一次并不体面的和解',
    '把琴收进柜子的那天',
    '一个人的车站',
  ]
  const hooks = [
    '门在身后合上时，他听见里面有人叫了他的名字。',
    '她把手伸向琴弦，又停在半空。',
    '手机屏幕亮了一下，是一条没有署名的短信。',
    '他说完那句话，才发现自己一直在发抖。',
    '台下第一排，空着一个位置。',
  ]
  const characters = project.bible.characters.length
    ? project.bible.characters.map((c) => c.name)
    : ['主角', '重要角色']
  return Array.from({ length: count }, (_, i): Outline => {
    const chapter = startChapter + i
    return {
      chapter,
      event: pick(events, chapter + i),
      characters: [characters[0], pick(characters, chapter + 1)].filter(Boolean),
      emotionFrom: pick(['压抑', '迟疑', '平静', '倦怠', '紧绷'], chapter),
      emotionTo: pick(['松动', '更深的沉默', '释然', '决意', '疲惫'], chapter + i),
      payoffs: i === 0 && project.bible.foreshadows[0]
        ? [project.bible.foreshadows[0].id]
        : [],
      setups: i === 1 && project.bible.foreshadows[1]
        ? [project.bible.foreshadows[1].id]
        : [],
      hook: pick(hooks, chapter + i),
      status: 'draft',
    }
  })
}

export function demoDraft(
  project: Project,
  chapterNo: number,
  previousText: string,
): string {
  const outline = project.outlines.find((o) => o.chapter === chapterNo)
  const chars = outline?.characters?.length
    ? outline.characters
    : project.bible.characters.slice(0, 2).map((c) => c.name)
  const given = (n: string) => (n.length > 2 ? n.slice(-2) : n)
  const [a, b] = [given(chars[0] || '主角'), given(chars[1] || '对方')]
  const event = outline?.event?.trim()
  return [
    '天快黑的时候，风从窗缝里挤进来，屋里那盏灯晃了两下。',
    `${a}在门口站了一会儿，才抬手敲门。`,
    '门里没有立刻应声。走廊尽头的声控灯灭了一盏，又亮起来。',
    `“你来了。”${b}的声音比平时低一点，像是刚睡醒，又像是一直没睡。`,
    `${a}应了一声，把手里的东西放在桌角。那是路上顺手买的，塑料袋上还挂着雨水。`,
    `“我以为你不会来。”${b}说。`,
    `“我也以为。”${a}说，“走到半路又折回来了。”`,
    event ? `两个人都没提${event}。可那件事就横在屋子里，谁先开口，谁就得先承认它真的发生了。` : '',
    `${b}把杯子往${a}那边推了推。水已经不烫了，杯沿上有一圈很浅的印子。`,
    `“你打算怎么办？”${b}问。`,
    `${a}看着杯子里晃动的光，过了很久才说：“先过完今天。”`,
    `这句话说得很轻，却让屋子里的空气松了一点。`,
    outline?.hook || '窗外有人走过，脚步声在门口停了一瞬，又远了。',
  ]
    .filter(Boolean)
    .join('\n')
}

/* ---------------- 真实 API ---------------- */

/** 真实 AI 是否已配置（demo 模式不算）。 */
export function isAiConfigured(settings: UserSettings): boolean {
  return (
    settings.provider !== 'demo' &&
    (!!settings.apiKeySet || !!settings.apiKey)
  )
}

/** 当前能否执行生成：demo 模式走本地模拟，其它模式要求已配置 Key。 */
export function canGenerate(settings: UserSettings): boolean {
  return settings.provider === 'demo' || isAiConfigured(settings)
}

export async function chatCompletion(
  settings: UserSettings,
  messages: ChatMessage[],
  temperature?: number,
): Promise<string> {
  if (settings.provider === 'demo') {
    throw new Error('当前是演示模式，请到设置接入 API')
  }
  // 设置页「测试连接」会在保存后立刻用本地表单调用，
  // 此时表单里的 apiKey 是刚输入的明文、apiKeySet 还是旧值，两者取其一即可。
  if (!settings.apiKeySet && !settings.apiKey) {
    throw new Error('AI 服务待配置：请到「设置」填写 API Key 后再试')
  }
  const { content } = await api.llm(messages, temperature)
  return content
}

export function characterNames(project: Project): string[] {
  return project.bible.characters.map((c) => c.name)
}

/* ------------------------------------------------------------------ */
/* 项目统计                                                             */
/* ------------------------------------------------------------------ */

export interface ProjectStats {
  total: number
  written: number
  done: number
  totalWords: number
  openFores: number
  approved: number
  bibleChecks: { key: string; label: string; done: boolean }[]
  bibleDone: number
  stage1: boolean
  stage2: boolean
  stage3: boolean
  nextChapter: number | null
  progress: number
}

function blankChapter(chapter: number): Chapter {
  return {
    chapter,
    title: '',
    status: 'empty',
    draft: '',
    final: '',
    words: 0,
    consistency: { voice: '', facts: '', pacing: '' },
    updatedAt: Date.now(),
  }
}

/**
 * 目标章数调大后，补齐缺失的空白章节。
 * 只追加、不删除已有内容；已有章节的对象保持不变。
 */
export function withFullChapters(project: Project): Project {
  const start = project.existingCount + 1
  const end = project.targetChapters
  if (end < start) return project
  const have = new Set(project.chapters.map((c) => c.chapter))
  const missing: Chapter[] = []
  for (let n = start; n <= end; n++) {
    if (!have.has(n)) missing.push(blankChapter(n))
  }
  if (!missing.length) return project
  return {
    ...project,
    chapters: [...project.chapters, ...missing].sort(
      (a, b) => a.chapter - b.chapter,
    ),
  }
}

export function projectStats(project: Project): ProjectStats {
  const total = project.targetChapters - project.existingCount
  const written = project.chapters.filter((c) => c.words > 0).length
  const done = project.chapters.filter((c) => c.status === 'done').length
  const totalWords = project.chapters.reduce((a, c) => a + c.words, 0)
  const openFores = project.bible.foreshadows.filter(
    (f) => f.status === 'open',
  ).length
  const approved = project.outlines.filter((o) => o.status === 'approved').length
  const zeroSource = project.sourceChapters.length === 0
  const bibleChecks = [
    {
      key: 'style',
      label: '文风样本库',
      done:
        project.bible.styleSamples.length > 0 ||
        !!project.bible.styleTraits?.trim(),
    },
    { key: 'chars', label: '角色卡', done: project.bible.characters.length > 0 },
    { key: 'world', label: '世界书条目', done: project.bible.worldEntries.length > 0 },
    {
      key: 'summary',
      label: '章节摘要与伏笔',
      done: zeroSource
        ? (project.bible.timeline || []).length > 0 &&
          project.bible.foreshadows.length > 0
        : project.bible.chapterSummaries.length > 0 &&
          project.bible.foreshadows.length > 0,
    },
    { key: 'direction', label: '总体方向声明', done: !!(project.bible.direction.ending || project.bible.direction.core) },
  ]
  const bibleDone = bibleChecks.filter((b) => b.done).length
  const nextChapter =
    project.chapters.find((c) => c.status !== 'done')?.chapter ?? null
  return {
    total,
    written,
    done,
    totalWords,
    openFores,
    approved,
    bibleChecks,
    bibleDone,
    stage1: bibleDone === bibleChecks.length,
    stage2: project.acts.length > 0 && (total <= 0 || approved >= total),
    stage3: total > 0 && done >= total,
    nextChapter,
    progress: total ? done / total : 0,
  }
}

export const STATUS_META: Record<
  string,
  { label: string; tone: 'gray' | 'blue' | 'sakura' | 'gold' | 'green' }
> = {
  empty: { label: '未开始', tone: 'gray' },
  drafting: { label: '写作中', tone: 'gold' },
  drafted: { label: '初稿', tone: 'blue' },
  checked: { label: '已查', tone: 'blue' },
  polished: { label: '已去 AI 味', tone: 'sakura' },
  done: { label: '完成', tone: 'green' },
}

export const sleep = (ms: number) =>
  new Promise((resolve) => setTimeout(resolve, ms))

/* ------------------------------------------------------------------ */
/* 章节衔接                                                             */
/* ------------------------------------------------------------------ */

export function previousText(project: Project, chapterNo: number): string {
  const prev = project.chapters.find((c) => c.chapter === chapterNo - 1)
  const t = (prev?.final || prev?.draft || '').trim()
  if (t) return t.slice(-1600)
  if (project.sourceTail) return project.sourceTail
  const src = project.sourceChapters[project.sourceChapters.length - 1]
  return src ? src.text.slice(-1600) : ''
}

export function demoContinue(project: Project, chapterNo: number): string {  const outline = project.outlines.find((o) => o.chapter === chapterNo)
  const names = outline?.characters?.length
    ? outline.characters
    : project.bible.characters.slice(0, 2).map((c) => c.name)
  const a = names[0] || '主角'
  const b = names[1] || '对方'
  return [
    '',
    `回去的路上，${a}绕了很远。`,
    `他不想那么快回到有灯的地方。街边的便利店还亮着，玻璃门上贴着一张褪色的海报，风一吹，边角就卷起来。`,
    `手机在口袋里震了一下。`,
    `是${b}发来的。只有三个字：「到家了。」`,
    `他盯着那三个字看了很久，最后回了一个「嗯」。`,
    `发出去之后又觉得太少，补了一句：「明天我去。」`,
    `这一次，对面过了很久才回。`,
    `「不用。」`,
    `他站在路灯下面，忽然不知道该往哪走。`,
    '',
    outline?.hook || '远处传来一声很轻的、像是琴弦断掉的声音。',
  ].join('\n')
}

/* ------------------------------------------------------------------ */
/* 版本与 diff                                                         */
/* ------------------------------------------------------------------ */

export function pushVersion(
  chapter: { versions?: Version[] },
  text: string,
  label: string,
): Version[] {
  const list = chapter.versions ? [...chapter.versions] : []
  const body = text.trim()
  if (!body) return list
  if (list[0] && list[0].text === body) return list
  list.unshift({
    id: uid(),
    ts: Date.now(),
    label,
    words: countWords(body),
    text: body,
  })
  return list.slice(0, 30)
}

export interface DiffLine {
  type: 'same' | 'add' | 'del'
  text: string
}

const splitParas = (text: string) =>
  (text || '')
    .split(/\n\s*\n/)
    .map((s) => s.trim())
    .filter(Boolean)

export function diffParagraphs(oldText: string, newText: string): DiffLine[] {
  const A = splitParas(oldText)
  const B = splitParas(newText)
  const n = A.length
  const m = B.length
  const dp: number[][] = Array.from({ length: n + 1 }, () =>
    new Array<number>(m + 1).fill(0),
  )
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      dp[i][j] =
        A[i] === B[j]
          ? dp[i + 1][j + 1] + 1
          : Math.max(dp[i + 1][j], dp[i][j + 1])
    }
  }
  const out: DiffLine[] = []
  let i = 0
  let j = 0
  while (i < n && j < m) {
    if (A[i] === B[j]) {
      out.push({ type: 'same', text: A[i] })
      i++
      j++
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      out.push({ type: 'del', text: A[i] })
      i++
    } else {
      out.push({ type: 'add', text: B[j] })
      j++
    }
  }
  while (i < n) out.push({ type: 'del', text: A[i++] })
  while (j < m) out.push({ type: 'add', text: B[j++] })
  return out
}

export function cleanChapterText(text: string): string {
  let t = (text || '').trim()
  t = t.replace(/^```[a-zA-Z]*\s*\n/, '').replace(/\n```\s*$/, '')
  const lines = t.split('\n')
  while (lines.length && /^#{1,4}\s*/.test(lines[0].trim())) lines.shift()
  while (
    lines.length &&
    /^第[一二三四五六七八九十百零\d]+章[\s：:·、—-]*.{0,30}$/.test(lines[0].trim())
  ) {
    lines.shift()
  }
  while (lines.length && !lines[0].trim()) lines.shift()
  return lines.join('\n').trim()
}

export function downloadFile(
  filename: string,
  content: string,
  type = 'text/plain;charset=utf-8',
) {
  const blob = new Blob([content], { type })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  a.remove()
  URL.revokeObjectURL(url)
}

export function exportMarkdown(
  project: Project,
  options: { chapters?: number[] | Set<number>; includeSource?: boolean } = {},
): string {
  const selected = options.chapters ? new Set(options.chapters) : null
  const parts: string[] = [
    `# ${project.title}`,
    '',
    `作者：${project.author || '未署名'}`,
    project.premise ? `\n> ${project.premise}` : '',
    '',
  ]
  if (options.includeSource !== false && project.sourceChapters.length) {
    parts.push('---', '', '# 已有章节', '')
    for (const c of project.sourceChapters) {
      // 「包含原作章节」是独立开关；章节勾选只控制续写章节。
      parts.push(`## 第 ${c.chapter} 章 ${c.title}`, '', c.text, '')
    }
  }
  parts.push('---', '', '# 续写章节', '')
  for (const c of project.chapters) {
    if (selected && !selected.has(c.chapter)) continue
    const body = c.final || c.draft
    if (!body) continue
    parts.push(`## 第 ${c.chapter} 章 ${c.title || ''}`, '', body, '')
  }
  return parts.filter((x) => x !== undefined).join('\n')
}

export function cardOf(
  project: Project,
  name: string,
): CharacterCard | undefined {
  return project.bible.characters.find((c) => c.name === name)
}

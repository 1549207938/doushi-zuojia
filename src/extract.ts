import type { Project, UserSettings } from './types'
import { chatCompletion, countWords, uid } from './lib'
import { canonPromptBlock } from './canon'

export interface ExtractResult {
  styleTraits: string
  timeline: { time: string; event: string; note?: string }[]
  styleSamples: { source: string; text: string; note: string }[]
  characters: {
    name: string
    role: string
    motivation: string
    fear: string
    speech: string
    never: string
    notes?: string
  }[]
  worldEntries: {
    title: string
    category: string
    content: string
    pending?: boolean
  }[]
  chapterSummaries: { chapter: number; summary: string }[]
  foreshadows: {
    id: string
    content: string
    plantedCh: number
    plannedCh: number
    status: 'open'
  }[]
  direction?: {
    ending?: string
    core?: string
    avoid?: string
    tone?: string
    openQuestions?: string
  }
  usedDemo: boolean
}

function parseJson(raw: string): Record<string, unknown> {
  let text = raw.trim()
  const fence = text.match(/```(?:json)?\s*([\s\S]*?)```/)
  if (fence) text = fence[1].trim()
  const start = text.indexOf('{')
  const end = text.lastIndexOf('}')
  if (start === -1 || end === -1) throw new Error('模型没有返回 JSON')
  return JSON.parse(text.slice(start, end + 1)) as Record<string, unknown>
}

const asArray = (v: unknown): unknown[] => (Array.isArray(v) ? v : [])
const str = (v: unknown) => (typeof v === 'string' ? v : '')

export function buildExtractMessages(project: Project) {
  const chapters = project.sourceChapters
  const corpus = chapters
    .map((c) => `【第 ${c.chapter} 章 ${c.title}】\n${c.text}`)
    .join('\n\n')
    .slice(0, 45000)
  const canonTitle =
    project.canon?.sourceTitle || project.originWork?.title || ''
  const canonAuthor =
    project.canon?.sourceAuthor || project.originWork?.author || ''
  const isFan = Boolean(canonTitle)
  const isFanWorkText =
    project.creatorRole === 'fan' && project.sourceChapters.length > 0

  const originRule = isFan
    ? `原作《${canonTitle}》${canonAuthor ? `（${canonAuthor}）` : ''}仅用于核对角色身份与已知事实；${
        isFanWorkText
          ? '下面提供的是原作正文，请按原作档案提取，不要改写成同人。'
          : '下面是作者的同人正文；同人正文是唯一权威，与原作冲突处以同人为准，并写入「差异」条目。'
      }`
    : '这是原创作品：只依据正文提取，不得引入任何既有作品的角色、设定或情节。'
  const canonBlock = canonPromptBlock(project.canon?.entries || [], 3600)
  const sourceBlock = (project.canon?.sources || [])
    .filter((s) => String(s.text || '').trim())
    .slice(0, 3)
    .map(
      (s) =>
        `【原始资料：${s.title}】\n${String(s.text || '').slice(0, 1600)}`,
    )
    .join('\n\n')
  const originalSample = project.originChapters?.length
    ? project.originChapters
        .slice(0, 3)
        .map(
          (c) =>
            `【原作第 ${c.chapter} 章 ${c.title || ''}】\n${String(c.text || '').slice(0, 700)}`,
        )
        .join('\n\n')
    : ''

  return [
    {
      role: 'system' as const,
      content: `你是中文小说的责任编辑。你只依据作者提供的正文提取设定，不编造。${originRule}只输出合法 JSON，不解释。`,
    },
    {
      role: 'user' as const,
      content: `下面是《${project.title}》的 ${chapters.length} 章正文（约 ${countWords(corpus)} 字）。
${originRule}

## 原作档案（只用于核对，不得覆盖同人正文）
${canonBlock || '（还没有录入原作档案；可以先用「原作参照」补角色和时间线）'}

${sourceBlock ? `## 原作原始资料（只核对，不得覆盖同人正文）\n${sourceBlock}\n` : ''}

${originalSample ? `## 原作全文摘录（只核对事实，不得覆盖同人正文）\n${originalSample}\n` : ''}

## 最重要的原则
1. **正文是唯一权威**：所有事实以正文为准，不要用记忆中的其他作品覆盖它。
2. ${isFan && !isFanWorkText ? '同人与原作冲突处一律以同人为准，并写进「差异」类世界书。' : '只写正文出现或可稳妥推断的内容，不要套用任何既有作品的情节。'}
3. 正文没有写明的，标 pending:true 或放入 openQuestions，**不要替作者编造**。
4. 专有名词（校名、地名、曲名、组织名）以正文第一次出现为准，若前后不一致，记入 openQuestions 请作者统一。

## 提取时特别检查
- 时间线按**事件发生顺序**排，不是文档章节顺序；倒叙/插叙要标注叙事位置。
- 角色的**能力边界**要写清：能做什么、不能做什么（如医术、战斗、专业能力），避免后续越界。
- 关系与结局如果正文没有定性，放入 openQuestions，不要替作者选。
- 伏笔要能从前文找到依据，并给出建议回收章。

## 输出 JSON（字段名不可改）
{
  "styleTraits": "一句话总结作者文风：对话/心理/场景切换/比喻密度",
  "timeline": [{ "time": "事件发生时间/阶段", "event": "发生了什么", "note": "叙事位置，如‘第3章前半，插叙’" }],
  "styleSamples": [{ "source": "第X章", "text": "从正文逐字摘录的 120—220 字段落", "note": "好在哪：对话节奏/心理克制/场景转换/留白" }],
  "characters": [{ "name": "角色名", "role": "身份/关系", "motivation": "此刻最想要什么", "fear": "最怕什么", "speech": "句长、称谓、口头禅、沉默时的动作", "never": "绝不会做的事（否定式）", "notes": "能力边界/备注" }],
  "worldEntries": [{ "title": "条目", "category": "设定|关系|时间线|主题|差异", "content": "150—250 字，事实前置，一条只管一件事", "pending": false }],
  "chapterSummaries": [{ "chapter": 1, "summary": "3—5 句：发生了什么、情绪落在哪、留下什么线" }],
  "foreshadows": [{ "id": "f1", "content": "伏笔", "plantedCh": 1, "plannedCh": 12 }],
  "direction": {
    "ending": "结局走向建议（标注这是建议，作者未定）",
    "core": "这部长篇要解决的核心问题（建议）",
    "avoid": "4—6 条不想要的东西，用分号分隔",
    "tone": "整体语调",
    "openQuestions": "必须由作者拍板的问题（结局、主角定位、能力边界、核心问题、专有名词统一、关系定性等）"
  }
}

数量：styleSamples 8—10 段（必须逐字出现在正文中）；timeline 5—8 个节点；characters 5—8 人（正文主要角色都要有）；worldEntries 8—12 条；chapterSummaries 每章一条；foreshadows 6—10 条。

## 正文
${corpus}`,
    },
  ]
}

export function normalizeExtract(
  raw: Record<string, unknown>,
  usedDemo = false,
): ExtractResult {
  return {
    styleTraits: str(raw.styleTraits),
    timeline: asArray(raw.timeline)
      .map((x) => x as Record<string, unknown>)
      .map((x) => ({
        time: str(x.time),
        event: str(x.event),
        note: str(x.note),
      }))
      .filter((x) => x.event)
      .slice(0, 12),
    styleSamples: asArray(raw.styleSamples)
      .map((x) => x as Record<string, unknown>)
      .map((x) => ({
        source: str(x.source) || '原文',
        text: str(x.text),
        note: str(x.note),
      }))
      .filter((x) => countWords(x.text) > 20)
      .slice(0, 12),
    characters: asArray(raw.characters)
      .map((x) => x as Record<string, unknown>)
      .map((x) => ({
        name: str(x.name),
        role: str(x.role),
        motivation: str(x.motivation),
        fear: str(x.fear),
        speech: str(x.speech),
        never: str(x.never),
        notes: str(x.notes),
      }))
      .filter((x) => x.name)
      .slice(0, 12),
    worldEntries: asArray(raw.worldEntries)
      .map((x) => x as Record<string, unknown>)
      .map((x) => ({
        title: str(x.title),
        category: str(x.category) || '设定',
        content: str(x.content),
        pending: Boolean(x.pending),
      }))
      .filter((x) => x.title && x.content)
      .slice(0, 16),
    chapterSummaries: asArray(raw.chapterSummaries)
      .map((x) => x as Record<string, unknown>)
      .map((x) => ({
        chapter: Number(x.chapter) || 0,
        summary: str(x.summary),
      }))
      .filter((x) => x.chapter > 0 && x.summary)
      .slice(0, 60),
    foreshadows: asArray(raw.foreshadows)
      .map((x) => x as Record<string, unknown>)
      .map((x, i) => ({
        id: str(x.id) || `f${i + 1}`,
        content: str(x.content),
        plantedCh: Number(x.plantedCh) || 1,
        plannedCh: Number(x.plannedCh) || 15,
        status: 'open' as const,
      }))
      .filter((x) => x.content)
      .slice(0, 12),
    direction: raw.direction
      ? {
          ending: str((raw.direction as Record<string, unknown>).ending),
          core: str((raw.direction as Record<string, unknown>).core),
          avoid: str((raw.direction as Record<string, unknown>).avoid),
          tone: str((raw.direction as Record<string, unknown>).tone),
          openQuestions: str(
            (raw.direction as Record<string, unknown>).openQuestions,
          ),
        }
      : undefined,
    usedDemo,
  }
}

/* 无 API 时的启发式提取：只抓文风样本与章节摘要 */
export function heuristicExtract(project: Project): ExtractResult {
  const samples: ExtractResult['styleSamples'] = []
  for (const ch of project.sourceChapters) {
    const paras = ch.text
      .split(/\n+/)
      .map((s) => s.trim())
      .filter((s) => countWords(s) >= 60 && countWords(s) <= 260)
    const picked = paras
      .map((p) => ({
        p,
        score:
          (p.match(/[“"][^”"]{2,}/g)?.length || 0) * 2 +
          (p.match(/[{}]/g)?.length || 0) * 3,
      }))
      .sort((a, b) => b.score - a.score)
      .slice(0, 2)
    for (const { p } of picked) {
      if (samples.length >= 10) break
      samples.push({
        source: `第 ${ch.chapter} 章`,
        text: p,
        note: '自动摘录的候选段落，请补一句「这段好在哪」。',
      })
    }
  }
  const summaries = project.sourceChapters.map((ch) => {
    const paras = ch.text.split(/\n+/).map((s) => s.trim()).filter(Boolean)
    const head = paras.slice(0, 2).join('')
    const tail = paras[paras.length - 1] || ''
    return {
      chapter: ch.chapter,
      summary: `${head.slice(0, 110)}……${tail.slice(0, 50)}`,
    }
  })
  return {
    styleTraits: '',
    timeline: [],
    styleSamples: samples,
    characters: [],
    worldEntries: [],
    chapterSummaries: summaries,
    foreshadows: [],
    usedDemo: true,
  }
}

export function buildBriefExtractMessages(project: Project) {
  const decisions = (project.decisions || [])
    .filter((d) => d.answer.trim())
    .map((d) => `- ${d.question}：${d.answer}`)
    .join('\n')
  const canonTitle =
    project.canon?.sourceTitle || project.originWork?.title || ''
  const isFan = Boolean(canonTitle)
  const canonText = [
    canonPromptBlock(project.canon?.entries || [], 3200),
    (project.canon?.sources || [])
      .filter((s) => String(s.text || '').trim())
      .slice(0, 2)
      .map(
        (s) =>
          `【原始资料：${s.title}】${String(s.text || '').slice(0, 1200)}`,
      )
      .join('\n\n'),
  ]
    .filter(Boolean)
    .join('\n\n')

  return [
    {
      role: 'system' as const,
      content: isFan
        ? `你是中文小说编辑，正在为《${canonTitle}》的同人续写整理设定档案。优先使用给定原作档案中的角色名与关系，不要用「待确认（主角）」这类占位名。只输出合法 JSON。`
        : '你是中文小说编辑。这是作者的原创作品，还没有正文；只依据作者提供的信息做合理设定，不得引入任何既有作品的角色、设定或情节。只输出合法 JSON。',
    },
    {
      role: 'user' as const,
      content: `${isFan ? `原作：《${canonTitle}》${canonText ? `\n原作档案：\n${canonText}` : ''}` : `原创小说《${project.title}》（作者：${project.author}，类型：${project.genre}）`}
一句话前提：${project.premise || '（作者还没填）'}
结局方向：${project.bible.direction.ending || '（未定）'}
核心问题：${project.bible.direction.core || '（未定）'}
不要：${project.bible.direction.avoid || '（未定）'}
${decisions ? `作者决策：\n${decisions}` : ''}

请为它生成一份「续写圣经」初稿（不是正文），供后续写章节使用。只输出 JSON：
{
  "styleTraits": "建议的叙述风格（对话/心理/场景/比喻密度），40 字内",
  "timeline": [{"time":"阶段","event":"计划发生什么","note":"第几章"}],
  "styleSamples": [],
  "characters": [{"name":"角色","role":"身份","motivation":"动机","fear":"恐惧","speech":"说话习惯","never":"绝不会","notes":"边界"}],
  "worldEntries": [{"title":"设定","category":"设定|关系|时间线|主题","content":"150—200字"}],
  "chapterSummaries": [],
  "foreshadows": [{"id":"f1","content":"伏笔","plantedCh":1,"plannedCh":10}],
  "direction": {"ending":"结局建议","core":"核心问题","avoid":"不要的东西","tone":"语调","openQuestions":"需要作者确认的问题"}
}

要求：
- characters 5—8 人；worldEntries 8—10 条；foreshadows 6—8 条；timeline 5—8 个节点。
- ${isFan ? '角色名、关系必须优先来自原作档案；档案没写的才标「待确认」，不要用占位名。' : '不要出现任何既有作品的角色名、设定或情节；没有的信息标为待确认。'}
- styleSamples 必须是空数组（没有正文，不能伪造摘录）。`,
    },
  ]
}

export async function extractBible(
  project: Project,
  settings: UserSettings,
): Promise<ExtractResult> {
  if (settings.provider === 'demo') {
    if (!project.sourceChapters.length) {
      throw new Error(
        '演示模式无法从零生成档案；请接入 API Key，或先导入一章正文再提取。',
      )
    }
    return heuristicExtract(project)
  }
  if (!project.sourceChapters.length) {
    if (!project.premise.trim() && !project.title.trim()) {
      throw new Error('还没有作品名和前提，先填一点信息再生成')
    }
    const raw = await chatCompletion(settings, buildBriefExtractMessages(project))
    return normalizeExtract(parseJson(raw))
  }
  const raw = await chatCompletion(settings, buildExtractMessages(project))
  return normalizeExtract(parseJson(raw))
}

export const extractIds = {
  style: uid,
  character: uid,
  world: uid,
}

import type { Decision, Project, UserSettings } from './types'
import { chatCompletion } from './lib'
import { canonPromptBlock } from './canon'
import { getActiveAiRatio, ratioInstruction, type AiRatio } from './ai-ratio'

const VARIATION_ANGLES = [
  '换一个场景切入角度（从动作/环境/物件开始，而不是从心理开始）',
  '把叙述重心从内心独白移到对话与动作上',
  '换一种句式节奏：更多短句与停顿，少用排比与金句',
  '换一个细节来承载情绪（道具、天气、声音、身体反应）',
  '改变信息释放顺序：先给结果，再补原因',
  '换一个在场角色的视角来观察同一件事',
]

export type AiTask =
  | 'premise'
  | 'ending'
  | 'core'
  | 'avoid'
  | 'tone'
  | 'character'
  | 'world'
  | 'summary'
  | 'foreshadow'
  | 'canon'
  | 'chapterTitle'
  | 'projectTitle'
  | 'styleNote'
  | 'styleTraits'
  | 'outlineEvent'
  | 'outlineHook'
  | 'timeline'
  | 'prose'
  | 'decision'

export type PolishMode = 'natural' | 'detail' | 'expand' | 'canon'

export const POLISH_MODE_LABELS: Record<PolishMode, string> = {
  natural: '轻润 · 只改表达',
  detail: '补细节 · 加动作与感官',
  expand: '扩写 · 约多三成',
  canon: '贴近原作 · 语气与口癖',
}

const INSTRUCTIONS: Record<AiTask, string> = {
  premise:
    '写一句话故事前提（30—60 字），点出主角、处境与最核心的矛盾。不要剧透结局。',
  ending:
    '给出结局走向建议（120—180 字）：谁和谁的关系落在哪里、主角完成了什么变化、是否留白。只给方向，不写具体情节。',
  core:
    '写这部长篇要解决的核心问题（30—60 字），例如「主角如何在失去之后重新演奏」。',
  avoid:
    '列出 4—6 条「绝对不想要」的东西，用分号分隔，每条 10—20 字，针对最容易写坏的方向。',
  tone: '写整体语调（20—40 字），例如「克制、留白、少金句」。',
  character:
    '写这张角色卡的指定字段（动机/恐惧/说话习惯/绝不会做的事），贴合原作与已有章节，不写评价，只写事实。',
  world:
    '写一条世界书设定（150—250 字），一条只管一件事，事实前置，写清与原作不同的地方。',
  summary:
    '写本章摘要 3—5 句：发生了什么、情绪落在哪、留下了什么没解决的线。',
  foreshadow:
    '写一条尚未回收的伏笔（20—50 字），要能从前文找到依据，并说明它指向什么。',
  canon:
    '写一条原作设定（80—150 字），事实前置，只写原作已确立的内容，不要编造。',
  chapterTitle: '给本章起一个标题（2—8 个字，不用「第 X 章」前缀）。',
  projectTitle: '给这部作品起一个书名（4—12 字），贴合题材与文风。',
  styleNote:
    '用一句话说明这段文字好在哪（对话节奏 / 心理克制 / 场景转换 / 留白），不超过 30 字。',
  styleTraits:
    '用一句话总结作者文风（对话节奏、心理描写方式、场景切换、比喻密度），不超过 50 字。',
  outlineEvent:
    '写本章核心事件一句话（20—40 字）：承接上一章、推进主线，不写抒情。',
  outlineHook:
    '写本章结尾钩子一句话（15—30 字），让读者想翻下一章，不写金句总结。',
  timeline:
    '写一个叙事时间线节点（20—60 字）：发生了什么，按故事发生顺序，不写章节号，不写评价。',
  prose: '润色本章正文，只改表达与节奏，不改事实、人物与情节。',
  decision:
    '给出一个具体、可执行的推荐决定（60—150 字）：明确选什么、这样收束对人物或主题有什么好处。可以有一句取舍说明，但不要罗列多个选项，不要替作者写正文。',
}

const MAX_CHARS: Record<AiTask, number> = {
  premise: 80,
  ending: 220,
  core: 80,
  avoid: 160,
  tone: 60,
  character: 120,
  world: 300,
  summary: 180,
  foreshadow: 80,
  canon: 200,
  chapterTitle: 20,
  projectTitle: 24,
  styleNote: 40,
  styleTraits: 70,
  outlineEvent: 60,
  outlineHook: 50,
  timeline: 80,
  prose: 6000,
  decision: 220,
}

export type ProjectMode = 'original' | 'fan' | 'fanfic'

/** 判断创作模式：优先用 workMode，旧数据按 creatorRole / 原作信息推断。 */
export function projectMode(project?: Project | null): ProjectMode {
  if (!project) return 'original'
  if (project.workMode) return project.workMode
  if (project.creatorRole === 'fan') return 'fan'
  if (project.originWork || project.canon) return 'fanfic'
  return 'original'
}

function projectContext(
  project: Project | null | undefined,
  skip: Set<string> = new Set(),
  mode: ProjectMode = projectMode(project),
  ratio: AiRatio = getActiveAiRatio(),
): string {
  if (!project) return ''
  const originalWeight = ratio.original / 100
  const continuationWeight = ratio.continuation / 100
  const parts: string[] = []
  const titlePart = skip.has('title') ? '' : `作品名：${project.title}｜`
  parts.push(`${titlePart}作者：${project.author}｜类型：${project.genre}`)
  if (project.originWork?.title) {
    parts.push(
      `原作：${project.originWork.title}${project.originWork.author ? `（${project.originWork.author}）` : ''}`,
    )
  }
  if (project.premise && !skip.has('premise'))
    parts.push(`一句话前提：${project.premise}`)

  if (project.decisions?.length) {
    parts.push(
      `【创作决策】\n` +
        project.decisions
          .filter((d) => d.answer.trim())
          .map((d) => `${d.question}：${d.answer}`)
          .join('\n'),
    )
  }

  const dir = project.bible.direction
  const dirParts = [
    dir.ending && !skip.has('ending') ? `结局：${dir.ending}` : '',
    dir.core && !skip.has('core') ? `核心：${dir.core}` : '',
    dir.avoid && !skip.has('avoid') ? `不要：${dir.avoid}` : '',
    dir.tone && !skip.has('tone') ? `语调：${dir.tone}` : '',
  ].filter(Boolean)
  if (dirParts.length) parts.push(`【方向】${dirParts.join('\n')}`)

  if (project.canon?.entries.length && !skip.has('canon')) {
    parts.push(
      `${
        mode === 'fanfic'
          ? '【原作参照（次要：只核对角色/设定，不得覆盖同人正文）】'
          : mode === 'fan'
            ? '【原作参照（已确立事实，必须承接）】'
            : '【原作参照】'
      }\n` + canonPromptBlock(project.canon.entries, 4200),
    )
  }

  const rawSources = (project.canon?.sources || [])
    .filter((s) => String(s.text || '').trim())
    .slice(0, 2)
  if (rawSources.length && !skip.has('canon')) {
    parts.push(
      `【原作原始资料（摘录，供核对）】\n` +
        rawSources
          .map(
            (s) =>
              `- ${s.title}：${String(s.text).slice(
                0,
                Math.round(500 + 1800 * originalWeight),
              )}`,
          )
          .join('\n'),
    )
  }

  if (project.sourceChapters.length) {
    const label =
      mode === 'fanfic'
        ? '【同人正文（最高优先级：剧情、人物关系、已发生事件都以此为准）】'
        : mode === 'fan'
          ? '【原作正文（续写起点）】'
          : '【已有章节】'
    const isOriginalSource = mode === 'fan'
    const weight = isOriginalSource ? originalWeight : continuationWeight
    const per = Math.round(200 + 420 * weight)
    const limit = isOriginalSource
      ? Math.round(4 + 6 * originalWeight)
      : Math.round(6 + 10 * continuationWeight)
    parts.push(
      `${label}\n` +
        project.sourceChapters
          .slice(0, limit)
          .map((c) => `第 ${c.chapter} 章 ${c.title}：${c.text.slice(0, per)}…`)
          .join('\n'),
    )
  }

  if (project.originChapters?.length) {
    const count = Math.max(
      2,
      Math.round(3 + 3 * originalWeight),
    )
    const picked = [
      ...project.originChapters.slice(0, count),
      ...project.originChapters.slice(-count),
    ].filter(
      (c, i, arr) =>
        arr.findIndex((x) => x.chapter === c.chapter) === i,
    )
    parts.push(
      `${
        mode === 'fanfic'
          ? '【原作全文摘录（最低优先级：只核对事实，不得覆盖同人正文）】'
          : '【原作全文（开头与结尾摘录）】'
      }\n` +
        picked
          .map(
            (c) =>
              `第 ${c.chapter} 章 ${c.title}：${String(c.text || '').slice(
                0,
                Math.round(220 + 480 * originalWeight),
              )}…`,
          )
          .join('\n'),
    )
  }

  const writtenChapters = project.chapters
    .filter((c) => (c.final || c.draft || '').trim())
    .slice(-4)
  if (writtenChapters.length && !skip.has('chapters')) {
    const per = Math.round(200 + 500 * continuationWeight)
    parts.push(
      `【续作已写 / 已发布章节（摘录）】\n` +
        writtenChapters
          .map(
            (c) =>
              `第 ${c.chapter} 章${c.published ? '（已发布）' : ''}：${String(
                c.final || c.draft || '',
              ).slice(0, per)}…`,
          )
          .join('\n'),
    )
  }

  if (project.bible.styleSamples.length) {
    parts.push(
      `【文风样本】\n` +
        project.bible.styleSamples
          .slice(0, 3)
          .map(
            (s) =>
              `【${s.source}】${String(s.text || '').slice(0, 450)}${
                s.note ? `\n批注：${s.note}` : ''
              }`,
          )
          .join('\n---\n'),
    )
  }

  if (project.bible.characters.length) {
    parts.push(
      `【角色】\n` +
        project.bible.characters
          .slice(0, 12)
          .map((c) => {
            const bits = [
              c.name ? `${c.name}（${c.role || '身份未定'}）` : '',
              c.motivation ? `动机：${c.motivation}` : '',
              c.fear ? `恐惧：${c.fear}` : '',
              c.speech ? `说话习惯：${c.speech}` : '',
              c.never ? `绝不会：${c.never}` : '',
              c.notes ? `边界：${c.notes}` : '',
            ].filter(Boolean)
            return bits.join('；')
          })
          .join('\n'),
    )
  }

  if (project.bible.worldEntries.length && !skip.has('world')) {
    parts.push(
      `【世界书】\n` +
        project.bible.worldEntries
          .slice(0, 10)
          .map((e) => `- ${e.title}：${String(e.content || '').slice(0, 180)}`)
          .join('\n'),
    )
  }

  const summaries = project.bible.chapterSummaries
    .filter((x) => x.summary)
    .slice(-6)
  if (summaries.length && !skip.has('summaries')) {
    parts.push(
      `【已写章节摘要】\n` +
        summaries
          .map((x) => `第 ${x.chapter} 章：${x.summary.slice(0, 100)}`)
          .join('\n'),
    )
  }

  const openFores = project.bible.foreshadows
    .filter((f) => f.status !== 'done')
    .slice(0, 8)
  if (openFores.length && !skip.has('foreshadows')) {
    parts.push(
      `【未回收伏笔】\n` +
        openFores
          .map((f) => `${f.id}：${f.content}（计划第 ${f.plannedCh} 章回收）`)
          .join('\n'),
    )
  }

  return parts.join('\n\n').slice(0, 14000)
}

export async function aiGenerate(opts: {
  settings: UserSettings
  project?: Project | null
  task: AiTask
  label: string
  current?: string
  extra?: Record<string, string>
  skipContext?: string[]
  ratio?: AiRatio
}): Promise<string> {
  if (opts.settings.provider === 'demo') {
    throw new Error('当前是演示模式，请先在「设置」接入 API Key')
  }
  const mode = projectMode(opts.project)
  const ratio = opts.ratio || getActiveAiRatio()
  const isFanfic = mode === 'fanfic'
  const isFan = mode === 'fan'
  const canonTitle =
    opts.project?.canon?.sourceTitle ||
    opts.project?.originWork?.title ||
    (isFanfic ? opts.project?.title || '' : '')
  const hasOrigin = Boolean(canonTitle)
  const ctx = projectContext(
    opts.project,
    new Set(opts.skipContext || []),
    mode,
    ratio,
  )
  const extra = Object.entries(opts.extra || {})
    .filter(([, v]) => v)
    .map(([k, v]) => `${k}：${v}`)
    .join('\n')
  let instruction = INSTRUCTIONS[opts.task]
  if (mode === 'original') instruction = instruction.replace(/原作/g, '已有设定')
  const user = [
    ctx ? `## 已有资料\n${ctx}` : '',
    isFanfic
      ? `## 作品来源\n这是《${canonTitle}》的同人续写：**同人正文为主，原作参照为辅**。不得脱离同人正文已写的剧情、人物关系与当前冲突；同人正文没写的，才参考原作事实做合理延展，不新增与同人正文冲突的重大情节。`
      : isFan
        ? `## 作品来源\n这是《${canonTitle}》的粉丝续写：原作正文是续写起点，必须承接原作已发生的事实与人物关系。`
        : '## 作品来源\n这是原创作品：不得引入任何既有作品的角色名、设定或情节；资料不足时给出通用建议，不要虚构具体作品内容。',
    isFanfic
      ? '## 写作优先级（同人）\n1. 同人正文（最高）：剧情走向、人物关系、当前冲突、已发生事件以它为准。\n2. 作者设定、创作决策、一句话前提：同等重要，但不得推翻同人正文里已经发生的事。\n3. 原作参照（最低）：只用于核对角色身份与已确立事实，不得用原作剧情覆盖同人正文。'
      : isFan
        ? '## 写作优先级（粉丝续写）\n1. 原作正文是续写起点，承接其结尾与既定事实。\n2. 作者设定与创作决策。\n3. 原作元数据只做核对。'
        : '## 写作优先级\n1. 作者已写正文与设定。\n2. 作者创作决策。\n3. 资料不足时只做保守、可延展的建议，不引入具体新人物/新设定。',
    isFanfic && opts.task === 'premise'
      ? '## 本次任务重点\n一句话前提必须总结**同人正文里主角的处境、已经发生的事与最核心的矛盾**，不要复述原作剧情，也不要把原作主角的原故事当成同人的前提。'
      : '',
    `## 任务\n${instruction}`,
    `## 参考比例\n${ratioInstruction(ratio, mode)}`,
    opts.task === 'decision'
      ? '## 决策要求\n这是一个需要作者拍板的创作决策。你的输出是「给作者参考的思路」，不是最终命令：给出一个具体推荐，并说明这么选会让人物关系、主题或结局往哪里走；不要引入资料里没有的新人物或新设定。'
      : '',
    extra ? `## 当前对象（最新）\n${extra}` : '',
    '## 一致性要求\n「已有资料」与「当前对象」是最新、最权威的；「当前内容」可能来自旧版本。两者冲突时（例如作品名、主角性别/身份、类型已经改过），以最新资料为准，并在本次输出中改正，不要沿用旧设定。',
    `## 字段\n${opts.label}`,
    opts.current ? `## 当前内容（可以改写）\n${opts.current}` : '',
    `只输出字段本身，不要解释、不要引号、不要 Markdown，不超过 ${MAX_CHARS[opts.task]} 字。`,
  ]
    .filter(Boolean)
    .join('\n\n')

  const isRewrite = Boolean(opts.current && opts.current.trim())
  const angle = VARIATION_ANGLES[Math.floor(Math.random() * VARIATION_ANGLES.length)]
  const rewriteNote = isRewrite
    ? `\n\n## 重写要求（本次是重新生成）\n上一版内容见「当前内容」。新版本必须与上一版明显不同：${angle}。允许新的细节、比喻与对话，但不能改变与最新资料一致的核心事实、人设、时间线；与最新资料冲突的旧内容必须改正。`
    : ''
  const raw = await chatCompletion(
    opts.settings,
    [
      {
        role: 'system',
        content: isFanfic
          ? `你是同人小说编辑，正在协助作者续写《${canonTitle}》的同人。作者已写的同人正文是唯一主线：剧情走向、人物关系、当前冲突、已发生事件都以同人正文为准；原作只用于核对角色身份与已确立事实，不得用原作剧情覆盖同人正文。只输出被要求的那一段内容，不要任何解释。`
          : isFan
            ? `你是中文小说编辑，正在协助《${canonTitle}》的粉丝续写。原作正文是续写起点，只依据给定资料；只输出被要求的那一段内容，不要任何解释。`
            : '你是中文小说编辑，为原创小说提供写作建议。只依据给定资料，不得引入任何既有作品的角色、设定或情节；只输出被要求的那一段内容，不要任何解释。',
      },
      { role: 'user', content: user + rewriteNote },
    ],
    isRewrite ? 1.0 : 0.9,
  )
  return cleanAiText(raw, MAX_CHARS[opts.task])
}

/** 供批量结构生成（幕/细纲）复用同一份作品上下文。 */
export function buildProjectBrief(project?: Project | null): string {
  const mode = projectMode(project)
  const head =
    mode === 'fanfic'
      ? '【同人模式】作者已写的同人正文是主线，原作参照只做核对；生成结构不得脱离同人正文已写剧情。\n\n'
      : mode === 'fan'
        ? '【粉丝续写模式】原作正文是续写起点。\n\n'
        : ''
  return (
    head +
    ratioInstruction(getActiveAiRatio(), mode) +
    '\n\n' +
    projectContext(project, new Set(), mode)
  )
}

/**
 * AI 润笔：只改表达与细节，不改事实。
 * mode 控制润笔强度：轻润 / 补细节 / 扩写 / 贴近原作。
 */
export async function aiPolish(opts: {
  settings: UserSettings
  project?: Project | null
  task: AiTask
  label: string
  current: string
  extra?: Record<string, string>
  skipContext?: string[]
  mode?: PolishMode
  ratio?: AiRatio
}): Promise<string> {
  if (opts.settings.provider === 'demo') {
    throw new Error('当前是演示模式，请先在「设置」接入 API Key')
  }
  const current = String(opts.current || '').trim()
  if (!current) throw new Error('还没有内容，先写一点再让 AI 润笔')

  const mode = projectMode(opts.project)
  const ratio = opts.ratio || getActiveAiRatio()
  const polishMode: PolishMode = opts.mode || 'detail'
  const ctx = projectContext(
    opts.project,
    new Set(opts.skipContext || []),
    mode,
    ratio,
  )
  const extra = Object.entries(opts.extra || {})
    .filter(([, v]) => v)
    .map(([k, v]) => `${k}：${v}`)
    .join('\n')
  const isProse = opts.task === 'prose'
  const baseMax = MAX_CHARS[opts.task]
  const factor =
    polishMode === 'expand' ? 1.5 : polishMode === 'detail' ? 1.35 : 1.15
  const byFactor = Math.round(current.length * factor)
  // 短正文也要给延展留出空间，不要被 1.5 倍截掉刚补上的细节。
  const max = isProse
    ? Math.min(Math.max(byFactor, current.length + 400), baseMax * 2)
    : Math.max(baseMax, Math.min(byFactor, baseMax * 2))

  // 正文润笔要拿得到真正的文风参考与角色口吻；短字段不必塞太多。
  const styleRef = isProse
    ? (opts.project?.bible.styleSamples || [])
        .slice(0, 3)
        .map(
          (s) =>
            `【${s.source}】${String(s.text || '').slice(0, 700)}${
              s.note ? `\n批注：${s.note}` : ''
            }`,
        )
        .join('\n---\n')
    : ''
  const castRef = isProse
    ? (opts.project?.bible.characters || [])
        .slice(0, 8)
        .map(
          (c) =>
            `${c.name}：${c.speech || '说话习惯未填'}${
              c.never ? `；绝不会 ${c.never}` : ''
            }`,
        )
        .join('\n')
    : ''
  const modeInstruction: Record<PolishMode, string> = {
    natural:
      '只改表达、句式与节奏，长度与原文基本相当（±10%）；不新增细节、动作或情节。',
    detail:
      '在不新增事件、不改变人物关系的前提下，补充动作、环境、感官、对话停顿与心理过渡；可增加 15%—30% 的篇幅，让人物和场景更立体。',
    expand:
      '在不新增事件与人物关系的前提下，把原文延展到约 1.2—1.4 倍：补足场景调度、动作细节、对话间的停顿与情绪过渡；不要写成梗概，也不要靠空泛抒情凑字数。',
    canon:
      '向原作或前文的语感、人物说话习惯靠拢；保留同人正文既定事实；可补 10%—20% 的细节，但不得替换人物经历或剧情。',
  }
  const user = [
    ctx ? `## 已有资料\n${ctx}` : '',
    `## 任务\n润色并延展下面这段「${opts.label}」。${modeInstruction[polishMode]}不改变事实、人物、时间线、结局与专有名词；不新增情节或设定。`,
    `## 参考比例\n${ratioInstruction(ratio, mode)}`,
    extra ? `## 当前对象（最新）\n${extra}` : '',
    '## 一致性要求\n「已有资料」与「当前对象」是最新的；如果原文与它们冲突（例如作品名、主角性别/身份、类型已经改过），以最新资料为准，并改正原文中的过时信息。',
    mode === 'fanfic'
      ? '## 同人优先级\n同人正文是主线，原作只核对角色/设定；润色时不得把原作剧情或原作主角经历替换进同人正文。'
      : '',
    isProse
      ? '## 正文润笔要求\n保留原文的段落划分与对话引号，不要删掉情节，也不要把正文改成梗概。删掉 AI 味：总结性金句、解释性心理、对称排比、每段都收束；用动作、物件、声音、身体反应承载情绪。人物称呼与口癖必须符合角色卡，不要给所有角色同一种说话方式。'
      : '',
    styleRef ? `## 文风硬参考（句长、对话密度、比喻密度向它靠拢）\n${styleRef}` : '',
    castRef ? `## 人物口吻参考\n${castRef}` : '',
    `## 原文\n${current}`,
    '只输出润色后的文本，不要解释、不要引号、不要 Markdown。',
  ]
    .filter(Boolean)
    .join('\n\n')

  const raw = await chatCompletion(
    opts.settings,
    [
      {
        role: 'system',
        content:
          mode === 'fanfic'
            ? '你是同人小说编辑，只做文字润色与细节延展：同人正文是主线，保留其剧情、人物关系与既定事实；原作只核对，不得覆盖同人。只输出润色后的文本，不要解释。'
            : isProse
              ? '你是中文小说编辑，只做文字润色与细节延展：保留事实、人物、情节与段落结构，改善表达、节奏与画面感。只输出润色后的正文，不要解释。'
              : '你是中文写作编辑，只做表达润色：保留原意与专有名词，不新增事实。只输出润色后的文本，不要解释。',
      },
      { role: 'user', content: user },
    ],
    polishMode === 'expand' ? 0.65 : 0.55,
  )
  const cleaned = cleanPolished(raw, max)
  // 正文润笔如果明显变短，说明模型在缩写而不是延展；放弃替换，保住原稿。
  if (isProse && cleaned.length < current.length * 0.7) {
    throw new Error('润笔结果明显短于原文，可能被模型缩写了；原稿未改动，请再试一次')
  }
  return cleaned
}

function cleanPolished(raw: string, maxChars: number): string {
  let text = String(raw || '')
    .trim()
    .replace(/^```[a-zA-Z]*\s*\n/, '')
    .replace(/\n```\s*$/, '')
    .trim()
  if (maxChars && text.length > maxChars) {
    const cut = text.slice(0, maxChars)
    const last = Math.max(
      cut.lastIndexOf('。'),
      cut.lastIndexOf('；'),
      cut.lastIndexOf('\n'),
    )
    text = last > maxChars * 0.6 ? cut.slice(0, last + 1) : cut
  }
  return text.trim()
}

export type CanonFocus = 'all' | 'characters' | 'timeline'

/**
 * 从资料 / 原作全文 / 模型知识里提取原作条目。
 * focus 让「原作角色」「原作时间线」可以单独补齐，避免只生成一条剧情简介。
 */
export async function aiGenerateCanonEntries(opts: {
  settings: UserSettings
  project: Project
  sourceText?: string
  corpus?: string
  focus?: CanonFocus
}): Promise<
  { title: string; category: string; content: string; source: string }[]
> {
  if (opts.settings.provider === 'demo') {
    throw new Error('当前是演示模式，请先在「设置」接入 API Key')
  }
  const existing = (opts.project.canon?.entries || [])
    .map((e) => `${e.title}（${e.category}）`)
    .join('、')
  const sourceTitle =
    opts.project.canon?.sourceTitle || opts.project.originWork?.title || '原作'
  const material = String(opts.sourceText || opts.corpus || '').trim()
  const fromMaterial = material.length > 0
  const focus = opts.focus || 'all'
  const focusRule =
    focus === 'characters'
      ? `请提取 4—8 个原作角色，每个角色一条：
- title：角色名（2—10 字；写角色本名，不要写演员 / 配音演员名）
- category："角色"
- content：80—160 字，写清身份、与主角的关系、性格、能力边界、关键经历。
不要只列演员表；资料没写清的性格或经历不要编造。`
      : focus === 'timeline'
        ? `请提取 5—8 个故事时间线节点，每个节点一条：
- title：事件短名（4—14 字）
- category："时间线"
- content：时间 / 阶段＋发生了什么＋对人物关系或主线的影响。
严格按故事发生顺序；不要上映、集数、片长、连载字数这类元数据。`
        : `请把资料整理成 12—24 条原作参照，尽量覆盖全部有效信息：
- 角色：title 写角色本名，content 写身份、关系、性格、能力边界与关键经历；
- 时间线：按故事发生顺序写事件，不写上映 / 集数 / 连载信息；
- 剧情：关键节点、转折与结局；
- 设定：世界观、组织、地点、规则、能力边界；
- 音乐 / 主题 / 差异：有资料就写，没有就省略。
同一事实只放一个分类，不要重复；不要用演员 / 配音名单充当角色条目。`
  const sourceRule = fromMaterial
    ? `只依据下面这份资料提取，资料没写的内容不要补。资料可能来自网页，请忽略导航、广告和演员表。`
    : `依据你对作品《${sourceTitle}》（作者：${opts.project.canon?.sourceAuthor || opts.project.originWork?.author || '未知'}）的公开了解提取；如果无法确认这部作品，返回空数组 []。不要编造。`
  const user = `${sourceRule}
${focusRule}
已有条目（避免重复）：${existing || '无'}

只输出 JSON 数组，不要解释：
[{"title":"条目","category":"角色|时间线|剧情|音乐|主题|差异|设定","content":"事实前置","source":"${fromMaterial ? '资料整理，请核对' : '模型知识，请核对'}"}]

${fromMaterial ? `资料：\n${material.slice(0, 28000)}` : ''}`

  const raw = await chatCompletion(
    opts.settings,
    [
      {
        role: 'system',
        content:
          '你是中文作品资料编辑。只输出合法 JSON 数组，不要解释；不确定的内容不要写，绝不编造。',
      },
      { role: 'user', content: user },
    ],
    0.3,
  )
  let text = raw.trim()
  const fence = text.match(/```(?:json)?\s*([\s\S]*?)```/)
  if (fence) text = fence[1].trim()
  const start = text.indexOf('[')
  const end = text.lastIndexOf(']')
  if (start === -1 || end === -1) throw new Error('模型没有返回 JSON 数组')
  const data = JSON.parse(text.slice(start, end + 1)) as Record<string, unknown>[]
  const limit = focus === 'all' ? 24 : 8
  return data
    .map((x) => {
      const rawCategory = String(x.category || '').trim()
      const category =
        focus === 'characters'
          ? '角色'
          : focus === 'timeline'
            ? '时间线'
            : ['角色', '时间线', '剧情', '音乐', '主题', '差异', '设定'].includes(
                  rawCategory,
                )
              ? rawCategory
              : '剧情'
      return {
        title: String(x.title || '').trim(),
        category,
        content: String(x.content || '').trim(),
        source: String(x.source || (fromMaterial ? '资料整理，请核对' : 'AI 补全，请核对')).trim(),
      }
    })
    .filter((x) => x.title && x.content)
    .slice(0, limit)
}

/** 创作决策的 AI 思路：只给一个具体推荐，作者可继续编辑。 */
export async function aiSuggestDecision(opts: {
  settings: UserSettings
  project: Project
  decision: Decision
}): Promise<string> {
  const d = opts.decision
  return aiGenerate({
    settings: opts.settings,
    project: opts.project,
    task: 'decision',
    label: `创作决策：${d.question}`,
    current: d.answer,
    extra: {
      决策问题: d.question,
      决策备注: d.note || '',
      可选方向: d.options.join(' / '),
      作者当前已定: d.answer || '（还没定）',
      结局方向: opts.project.bible.direction.ending || '（未定）',
      核心问题: opts.project.bible.direction.core || '（未定）',
      不要的东西: opts.project.bible.direction.avoid || '（未定）',
      作者已写的正文: opts.project.sourceChapters
        .slice(0, 3)
        .map((c) => `第${c.chapter}章：${String(c.text || '').slice(0, 120)}`)
        .join(' / ')
        .slice(0, 900),
    },
  })
}

export function cleanAiText(raw: string, maxChars?: number): string {
  let t = (raw || '').trim()
  t = t.replace(/^```[a-zA-Z]*\s*\n/, '').replace(/\n```\s*$/, '')
  t = t.replace(/^["“「]/, '').replace(/["”」]$/, '')
  t = t.replace(/^\s*#+\s*/, '')
  if (maxChars && t.length > maxChars) {
    const cut = t.slice(0, maxChars)
    const last = Math.max(
      cut.lastIndexOf('。'),
      cut.lastIndexOf('；'),
      cut.lastIndexOf('，'),
    )
    t = last > maxChars * 0.5 ? cut.slice(0, last + 1) : cut
  }
  return t.trim()
}

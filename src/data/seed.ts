import type {
  Bible,
  Chapter,
  Decision,
  Project,
  SourceChapter,
  UpdatePlan,
  UserSettings,
} from '../types'
import { nowTs, uid } from '../lib'

export const defaultSettings = (): UserSettings => ({
  provider: 'demo',
  baseUrl: 'https://api.deepseek.com',
  apiKey: '',
  model: 'deepseek-chat',
  temperature: 0.85,
})

/** 普通新项目的默认决策：只用中性问题，不携带任何案例作品的人名/设定。 */
export function defaultDecisions(): Decision[] {
  return [
    {
      id: 'd-ending',
      question: '结局落点',
      answer: '',
      options: [
        '主角得偿所愿',
        '主角付出代价后如愿',
        '开放式 / 留白',
        '悲剧收束',
        '其他',
      ],
      note: '决定最后 5 章的收束方式',
    },
    {
      id: 'd-relationship',
      question: '核心关系如何定性',
      answer: '',
      options: ['并肩同行', '若即若离', '对立后和解', '始终不点破', '其他'],
      note: '决定情感线与对手戏的写法',
    },
    {
      id: 'd-stakes',
      question: '主角最怕失去什么',
      answer: '',
      options: ['目标 / 理想', '重要的人', '身份 / 归属', '自由 / 选择权', '其他'],
      note: '冲突升级时反复动用它',
    },
    {
      id: 'd-viewpoint',
      question: '叙事视角与尺度',
      answer: '',
      options: ['第一人称', '第三人称限知', '多视角', '全知', '其他'],
      note: '决定心理描写与信息释放',
    },
    {
      id: 'd-core',
      question: '这部作品要解决的核心问题',
      answer: '',
      options: [
        '主角如何完成变化',
        '关系如何落地',
        '旧秩序如何被打破',
        '代价与原谅',
        '其他',
      ],
      note: '一句话写清主次',
    },
  ]
}

export const emptyBible = (): Bible => ({
  styleTraits: '',
  timeline: [],
  styleSamples: [],
  characters: [],
  worldEntries: [],
  chapterSummaries: [],
  foreshadows: [],
  direction: { ending: '', core: '', avoid: '', tone: '' },
})

export const emptyChapter = (chapter: number): Chapter => ({
  chapter,
  title: '',
  status: 'empty',
  draft: '',
  final: '',
  words: 0,
  consistency: { voice: '', facts: '', pacing: '' },
  updatedAt: nowTs(),
})

export interface NewProjectInput {
  title: string
  author: string
  genre: string
  sourceType: 'continue' | 'original'
  premise: string
  existingCount: number
  targetChapters: number
  wordsPerChapter: number
  plan: UpdatePlan
  sourceChapters: SourceChapter[]
  originChapters?: SourceChapter[]
  sourceTail: string
  ending: string
  core: string
  avoid: string
  workMode?: 'original' | 'fan' | 'fanfic'
  creatorRole?: 'author' | 'fan'
  originWork?: Project['originWork']
  canon?: import('../types').Canon
  stage?: Project['stage']
}

export function buildEmptyProject(
  userId: string,
  input: NewProjectInput,
): Project {
  const bible = emptyBible()
  bible.direction = {
    ending: input.ending,
    core: input.core,
    avoid: input.avoid,
    tone: '',
  }
  bible.chapterSummaries = input.sourceChapters.map((c) => ({
    chapter: c.chapter,
    summary: '',
  }))
  const chapters: Chapter[] = []
  for (let n = input.existingCount + 1; n <= input.targetChapters; n++) {
    chapters.push(emptyChapter(n))
  }
  return {
    id: uid(),
    userId,
    title: input.title || '未命名作品',
    author: input.author,
    genre: input.genre,
    sourceType: input.sourceType,
    premise: input.premise,
    existingCount: input.existingCount,
    targetChapters: input.targetChapters,
    wordsPerChapter: input.wordsPerChapter,
    stage: input.stage || 1,
    workMode: input.workMode,
    creatorRole: input.creatorRole || 'author',
    originWork: input.originWork,
    bible,
    decisions: defaultDecisions(),
    canon: input.canon,
    acts: [],
    outlines: [],
    chapters,
    tracking: { characterStates: [] },
    plan: input.plan,
    sourceChapters: input.sourceChapters,
    originChapters: input.originChapters,
    sourceTail: input.sourceTail,
    createdAt: nowTs(),
    updatedAt: nowTs(),
  }
}

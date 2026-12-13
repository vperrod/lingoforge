// A new profile played through units 1–2, four passes, with the real progress store:
// which stage each lesson is played at, which letters it introduces, and which
// exercise kinds it serves.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { courses } from '../content'
import { emptyProgress, useProgress } from '../state/progress'
import { generateLessonExercises, type ExerciseInstance } from './exercise-gen'
import { lessonStage, type Stage } from './production-stage'
import { mulberry32 } from './seeded-random'

const ru = courses.ru
const lessons = ru.units.slice(0, 2).flatMap((u) => u.skills.flatMap((s) => s.lessons))

interface Play {
  lessonId: string
  crown: number
  stage: Stage
  exercises: ExerciseInstance[]
}

const plays: Play[] = []

beforeAll(() => {
  // Lessons are sampled and capped at random; a fixed seed keeps the kinds reproducible.
  vi.spyOn(Math, 'random').mockImplementation(mulberry32(1))
  useProgress.setState({ profileId: 'new-learner', data: emptyProgress('ru'), storageError: false })
  for (let pass = 0; pass < 4; pass++) {
    for (const lesson of lessons) {
      const completions = useProgress.getState().data.courses.ru?.lessonCompletions ?? {}
      const crown = completions[lesson.id] ?? 0
      const stage = lessonStage(ru, completions, crown)
      plays.push({ lessonId: lesson.id, crown, stage, exercises: generateLessonExercises(ru, lesson, crown, stage) })
      useProgress.getState().completeLesson('ru', lesson.id, lesson.vocabIds)
    }
  }
})

afterAll(() => {
  vi.restoreAllMocks()
  useProgress.setState({ profileId: null, data: emptyProgress(), storageError: false })
})

const pass = (crown: number) => plays.filter((p) => p.crown === crown)
const kinds = (crown: number) => [...new Set(pass(crown).flatMap((p) => p.exercises.map((e) => e.kind)))].sort()
const newLetterCards = (p: Play) =>
  p.exercises.flatMap((e) => (e.kind === 'choice' && e.title === 'New letter' ? [e.ttsText] : [])).join('')

const NO_KEYBOARD = [
  'choice',
  'cloze',
  'errorCorrection',
  'listening',
  'matching',
  'pattern',
  'reorderDictation',
  'spell',
  'wordBank',
]

describe('new profile through units 1–2', () => {
  it('leaves letters only once every beginner letter has been introduced', () => {
    // the last lesson of unit 2 brings no new letter, so it is already played at tiles
    expect(pass(0).map((p) => p.stage)).toEqual([...lessons.slice(1).map(() => 'letters'), 'tiles'])
  })

  it('plays the second pass at tiles and every later pass at typing', () => {
    expect([1, 2, 3].map((crown) => [...new Set(pass(crown).map((p) => p.stage))])).toEqual([
      ['tiles'],
      ['typing'],
      ['typing'],
    ])
  })

  it('introduces the scheduled letters on the first pass, in path order', () => {
    expect(pass(0).map((p) => `${p.lessonId}:${newLetterCards(p)}`)).toMatchInlineSnapshot(`
      [
        "u1s1l1:привет",
        "u1s1l2:окаднс",
        "u1s2l1:бзуйяж",
        "u1s2l2:лэчыхш",
        "u2s1l1:ьф",
        "u2s1l2:м",
        "u2s2l1:г",
        "u2s2l2:",
      ]
    `)
  })

  it('introduces no letters on later passes', () => {
    expect(plays.filter((p) => p.crown > 0).map(newLetterCards).join('')).toBe('')
  })

  it('serves no keyboard exercise at letters or tiles', () => {
    expect([kinds(0), kinds(1)]).toEqual([NO_KEYBOARD, NO_KEYBOARD])
  })

  it('adds dictation and translate on the third pass', () => {
    expect(kinds(2)).toEqual([...NO_KEYBOARD, 'dictation', 'translate', 'typing'].sort())
  })

  it('keeps the same kinds on the fourth pass', () => {
    expect(kinds(3)).toEqual([...NO_KEYBOARD, 'dictation', 'translate', 'typing'].sort())
  })

  const spells = (stage: Stage) =>
    plays.filter((p) => p.stage === stage).flatMap((p) => p.exercises.flatMap((e) => (e.kind === 'spell' ? [e] : [])))

  it('always shows part of the word at letters', () => {
    const unshown = spells('letters').filter((e) => !e.shown && e.answer.length > 1).map((e) => e.answer) // «я» is one guess
    expect(unshown).toEqual([])
  })

  it('builds the whole word at tiles', () => {
    // words over 9 letters stay missing-letter drills until typing
    const short = spells('tiles').filter((e) => e.answer.length <= 9)
    expect(new Set(short.map((e) => Boolean(e.shown)))).toEqual(new Set([false]))
  })

  it('offers cloze options until typing, then none', () => {
    const hasOptions = [0, 1, 2].map((crown) => [
      ...new Set(
        pass(crown)
          .flatMap((p) => p.exercises)
          .flatMap((e) => (e.kind === 'cloze' ? [Boolean(e.options)] : [])),
      ),
    ])
    expect(hasOptions).toEqual([[true], [true], [false]])
  })
})

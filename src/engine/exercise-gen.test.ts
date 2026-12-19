import { describe, it, expect } from 'vitest'
import { courses, getLesson } from '../content'
import { isCorrectAnswer } from './answer-check'
import {
  capByKind,
  errorCorrectionExercise,
  generateLessonExercises,
  letterPool,
  reorderDictationExercise,
  spellFromWord,
} from './exercise-gen'

const ru = courses.ru
const lesson = getLesson(ru, 'u2s1l1') // Drinks: 5 short words, sentences, a pattern

describe('spellFromWord', () => {
  it('includes every answer letter as a tile and lowercases the answer', () => {
    const ex = spellFromWord('Чай', 'tea', letterPool(ru))
    expect(ex.kind).toBe('spell')
    if (ex.kind !== 'spell') return
    expect(ex.answer).toBe('чай')
    for (const ch of 'чай') expect(ex.tiles).toContain(ch)
  })

  it('blanks only the requested letters and shows the rest', () => {
    const ex = spellFromWord('спасибо', 'thank you', letterPool(ru), { blanks: 2 })
    if (ex.kind !== 'spell') throw new Error('not spell')
    expect(ex.shown?.filter((ch) => ch === null).length).toBe(2)
    expect(ex.shown?.filter((ch) => ch !== null).join('').length).toBe(5)
    expect(ex.tiles.length).toBe(5) // 2 blanks + 3 distractors
  })

  it('never blanks every letter of a word', () => {
    const ex = spellFromWord('да', 'yes', letterPool(ru), { blanks: 2 })
    if (ex.kind !== 'spell') throw new Error('not spell')
    expect(ex.shown).toBeUndefined()
  })

  it('marks audio variants with ttsText', () => {
    const ex = spellFromWord('чай', 'tea', letterPool(ru), { audio: true })
    expect(ex.kind === 'spell' && ex.ttsText).toBe('чай')
  })
})

describe('errorCorrectionExercise', () => {
  // Real vocab word with alternative forms so the swap is guaranteed to differ.
  const vocab = ru.vocab.find((v) => (v.forms ?? []).length > 0)!
  const sentence = {
    text: `${vocab.lemma} тут?`,
    translation: 'x here?',
    vocabIds: [vocab.id],
  }

  it('points errorIndex at the token that was swapped and keeps the rest intact', () => {
    for (let i = 0; i < 20; i++) {
      const ex = errorCorrectionExercise(ru, sentence)
      if (!ex || ex.kind !== 'errorCorrection') throw new Error('wrong kind')
      const original = sentence.text.split(/\s+/)
      expect(ex.tokens).toHaveLength(original.length)
      expect(ex.errorIndex).toBe(0) // only token 0 matches the sentence vocab
      expect(ex.correctToken).toBe(original[0])
      expect(ex.tokens[0]).not.toBe(original[0])
      expect(ex.tokens.slice(1)).toEqual(original.slice(1))
    }
  })

  it('preserves trailing punctuation on the swapped token', () => {
    const punct = { text: `Где ${vocab.lemma}?`, translation: 'where?', vocabIds: [vocab.id] }
    for (let i = 0; i < 20; i++) {
      const ex = errorCorrectionExercise(ru, punct)
      if (!ex || ex.kind !== 'errorCorrection') throw new Error('wrong kind')
      expect(ex.errorIndex).toBe(1)
      expect(ex.tokens[1].endsWith('?')).toBe(true)
    }
  })

  it('never swaps a punctuation-only token when the sentence has no recognizable vocab', () => {
    // The fallback used to pick a raw random index, so it could land on "—" and
    // build an exercise whose "wrong word" was an empty core.
    const noVocab = { text: 'zzz — qqq !', translation: 'nonsense', vocabIds: [] }
    for (let i = 0; i < 30; i++) {
      const ex = errorCorrectionExercise(ru, noVocab)
      if (!ex || ex.kind !== 'errorCorrection') throw new Error('wrong kind')
      expect(ex.correctToken).toMatch(/\p{L}/u)
    }
  })

  it('never swaps in the literal string "undefined" when the vocab word has no alternate forms and the course is too small for a distractor lemma', () => {
    // Single-vocab, single-form "course" — the exact conditions that used to leave
    // wrongCore undefined: no altForms, and distractorLemmas has nothing to exclude to.
    const soleVocab = { id: 'v1', lemma: 'hola', translation: 'hi', forms: [] }
    const tinyCourse = { ...ru, vocab: [soleVocab] } as typeof ru
    const tinySentence = { text: `${soleVocab.lemma} tú?`, translation: 'hi you?', vocabIds: [soleVocab.id] }
    for (let i = 0; i < 20; i++) {
      const ex = errorCorrectionExercise(tinyCourse, tinySentence)
      expect(ex).toBeNull()
    }
  })
})

describe('reorderDictationExercise', () => {
  const [a, b] = ru.vocab.filter((v) => !v.lemma.includes(' '))
  const sentence = { text: `${a.lemma} ${b.lemma}!`, translation: 'ab', vocabIds: [a.id, b.id] }

  it('answer chips reproduce the sentence without punctuation, in order', () => {
    const ex = reorderDictationExercise(ru, sentence)
    if (ex.kind !== 'reorderDictation') throw new Error('wrong kind')
    expect(ex.answerChips).toEqual([a.lemma, b.lemma])
    expect(ex.sentence).toBe(sentence.text)
  })

  it('distractor chips never duplicate an answer chip', () => {
    for (let i = 0; i < 20; i++) {
      const ex = reorderDictationExercise(ru, sentence)
      if (ex.kind !== 'reorderDictation') throw new Error('wrong kind')
      const answers = new Set(ex.answerChips.map((c) => c.toLowerCase()))
      for (const d of ex.distractorChips) expect(answers.has(d.toLowerCase())).toBe(false)
    }
  })

  it('adds at most 2 distractors', () => {
    const ex = reorderDictationExercise(ru, sentence)
    if (ex.kind !== 'reorderDictation') throw new Error('wrong kind')
    expect(ex.distractorChips.length).toBeLessThanOrEqual(2)
  })
})

describe('generateLessonExercises balance', () => {
  it('never lets multiple-choice dominate (≤ 4 of ≤ 14)', () => {
    if (!lesson) throw new Error('fixture lesson missing')
    for (let i = 0; i < 25; i++) {
      // second pass: no letter intro in front of the lesson body
      const ex = generateLessonExercises(ru, lesson, 1, 'tiles')
      expect(ex.length).toBeLessThanOrEqual(14)
      expect(ex.filter((e) => e.kind === 'choice').length).toBeLessThanOrEqual(4)
      expect(ex.filter((e) => e.kind === 'listening').length).toBeLessThanOrEqual(2)
    }
  })

  it('offers spelling activities for short words', () => {
    if (!lesson) throw new Error('fixture lesson missing')
    const kinds = new Set<string>()
    for (let i = 0; i < 30; i++) {
      for (const e of generateLessonExercises(ru, lesson, 0, 'tiles')) kinds.add(e.kind)
    }
    expect(kinds.has('spell')).toBe(true)
  })

  it('mixes many activity types (not just select)', () => {
    if (!lesson) throw new Error('fixture lesson missing')
    const kinds = new Set<string>()
    for (let i = 0; i < 30; i++) {
      for (const e of generateLessonExercises(ru, lesson, 0, 'letters')) kinds.add(e.kind)
    }
    // production + listening variety beyond multiple-choice
    expect(kinds.has('spell')).toBe(true)
    expect(kinds.size).toBeGreaterThanOrEqual(6)
  })
})

describe('difficulty ramp', () => {
  // What a lesson asks the learner to produce follows their stage (production-stage.ts):
  // letters = complete a shown word, tiles = build it, typing = write it. Replaying a
  // lesson never unlocks more than the stage allows.
  const KEYBOARD_KINDS = ['typing', 'translate', 'dictation']

  it('gives a learner still on the alphabet no text input, however often they replay', () => {
    if (!lesson) throw new Error('fixture lesson missing')
    for (const crown of [0, 1, 2, 3, 5]) {
      for (let i = 0; i < 20; i++) {
        const kinds = generateLessonExercises(ru, lesson, crown, 'letters').map((e) => e.kind)
        expect(kinds.filter((k) => KEYBOARD_KINDS.includes(k))).toEqual([])
      }
    }
  })

  it('never asks a learner on the alphabet for a whole word: every spell shows letters, blanks ≤ 2', () => {
    if (!lesson) throw new Error('fixture lesson missing')
    for (let i = 0; i < 30; i++) {
      for (const e of generateLessonExercises(ru, lesson, 0, 'letters')) {
        if (e.kind !== 'spell') continue
        expect(e.shown?.some((ch) => ch !== null)).toBe(true)
        expect(e.shown?.filter((ch) => ch === null).length).toBeLessThanOrEqual(2)
      }
    }
  })

  it('gives no text input at the tiles stage either', () => {
    if (!lesson) throw new Error('fixture lesson missing')
    for (let i = 0; i < 30; i++) {
      const kinds = generateLessonExercises(ru, lesson, 5, 'tiles').map((e) => e.kind)
      expect(kinds.filter((k) => KEYBOARD_KINDS.includes(k))).toEqual([])
    }
  })

  it('lets a first-time learner pick the missing word instead of spelling it', () => {
    if (!lesson) throw new Error('fixture lesson missing')
    for (let i = 0; i < 30; i++) {
      for (const e of generateLessonExercises(ru, lesson, 0, 'letters')) {
        if (e.kind === 'cloze') expect(e.options?.length).toBeGreaterThan(1)
      }
    }
  })

  it('offers the blanked word bare, with exactly one chip the grader accepts', () => {
    if (!lesson) throw new Error('fixture lesson missing')
    const word = ru.vocab.find((v) => /^[а-яё]{4,}$/i.test(v.lemma))!
    const punctuated = { ...lesson, sentences: [{ text: `${word.lemma}?`, translation: 'x?', vocabIds: [word.id] }] }
    const clozes = Array.from({ length: 40 }, () => generateLessonExercises(ru, punctuated, 0, 'letters'))
      .flat()
      .filter((e) => e.kind === 'cloze')
    expect(clozes.length).toBeGreaterThan(0)
    for (const e of clozes) {
      if (e.kind !== 'cloze') continue
      expect(e.answer).toBe(word.lemma)
      expect(e.options?.filter((o) => isCorrectAnswer(e.answer, o))).toHaveLength(1)
    }
  })

  it('drops the cloze chips once the learner is typing', () => {
    if (!lesson) throw new Error('fixture lesson missing')
    for (let i = 0; i < 30; i++) {
      for (const e of generateLessonExercises(ru, lesson, 2, 'typing')) {
        if (e.kind === 'cloze') expect(e.options).toBeUndefined()
      }
    }
  })

  it('brings sentence typing in at the typing stage', () => {
    if (!lesson) throw new Error('fixture lesson missing')
    const kinds = new Set<string>()
    for (let i = 0; i < 30; i++) {
      for (const e of generateLessonExercises(ru, lesson, 2, 'typing')) kinds.add(e.kind)
    }
    expect(kinds.has('translate') && kinds.has('dictation')).toBe(true)
  })

  it('types short words from scratch only on the fourth pass', () => {
    if (!lesson) throw new Error('fixture lesson missing')
    const kinds = new Set<string>()
    for (let i = 0; i < 30; i++) {
      for (const e of generateLessonExercises(ru, lesson, 3, 'typing')) kinds.add(e.kind)
    }
    expect(kinds.has('typing')).toBe(true)
  })

  it('opens a first pass with the letters the lesson introduces, then teaches the words', () => {
    if (!lesson) throw new Error('fixture lesson missing')
    const ex = generateLessonExercises(ru, lesson, 0, 'letters')
    const intro = ex.filter((e) => e.kind === 'choice' && (e.title === 'New letter' || e.title === 'Letters'))
    expect(intro.length).toBeGreaterThan(0)
    expect(ex.slice(0, intro.length)).toEqual(intro)
    // once met, a letter is never introduced again by a later lesson
    const later = ru.units[0].skills[0].lessons[1]
    const laterIntro = generateLessonExercises(ru, later, 0, 'letters').filter((e) => e.kind === 'choice' && e.title === 'New letter')
    const firstLetters = new Set(intro.filter((e) => e.kind === 'choice' && e.title === 'New letter').map((e) => e.kind === 'choice' && e.prompt[0]))
    for (const e of laterIntro) if (e.kind === 'choice') expect(firstLetters.has(e.prompt[0])).toBe(false)
  })

  it('shows a first-time learner every recognition exercise before any production one', () => {
    if (!lesson) throw new Error('fixture lesson missing')
    for (let i = 0; i < 30; i++) {
      const kinds = generateLessonExercises(ru, lesson, 0, 'letters').map((e) => e.kind)
      const lastChoice = kinds.lastIndexOf('choice')
      const firstProduction = kinds.findIndex((k) => k === 'spell' || k === 'cloze' || k === 'wordBank')
      if (lastChoice === -1 || firstProduction === -1) continue
      expect(lastChoice).toBeLessThan(firstProduction)
    }
  })
})

describe('capByKind caps across stages and crown levels', () => {
  const combos = (['letters', 'tiles', 'typing'] as const).flatMap((stage) =>
    [0, 1, 2, 3, 4, 5].map((crown) => ({ stage, crown })),
  )
  const allLessons = Object.values(courses).flatMap((course) =>
    course.units.flatMap((u) => u.skills.flatMap((s) => s.lessons.map((l) => ({ course, l })))),
  )
  // Deliberately restated from capByKind, so loosening a cap there fails here.
  const caps: Record<string, number> = { choice: 4, listening: 2, pattern: 2 }
  const DEFAULT_CAP = 3

  it.each(combos)('holds every cap on every lesson at $stage, crown $crown', ({ stage, crown }) => {
    const maxTotal = stage === 'letters' ? 12 : 14
    const violations = allLessons.flatMap(({ course, l }) => {
      // The letter intro is prepended after capping, so it is not part of the capped body.
      const body = generateLessonExercises(course, l, crown, stage).filter(
        (e) => !(e.kind === 'choice' && (e.title === 'New letter' || e.title === 'Letters')),
      )
      const counts = new Map<string, number>()
      for (const e of body) counts.set(e.kind, (counts.get(e.kind) ?? 0) + 1)
      const over = [...counts]
        .filter(([kind, n]) => n > (caps[kind] ?? DEFAULT_CAP))
        .map(([kind, n]) => `${course.id}/${l.id}: ${n} ${kind}`)
      return body.length > maxTotal ? [...over, `${course.id}/${l.id}: ${body.length} total`] : over
    })
    expect(violations).toEqual([])
  })

  it('holds the pattern cap when a lesson offers more pattern drills than it allows', () => {
    if (!lesson?.patternIds?.length) throw new Error('fixture lesson needs a pattern')
    // No shipped lesson yields more than 2 pattern drills, so repeat the pattern to overflow the cap.
    const crowded = { ...lesson, patternIds: Array.from({ length: 4 }, () => lesson.patternIds![0]) }
    const most = Math.max(
      ...Array.from(
        { length: 50 },
        () => generateLessonExercises(ru, crowded, 1, 'tiles').filter((e) => e.kind === 'pattern').length,
      ),
    )
    expect(most).toBe(caps.pattern)
  })
})

describe('capByKind boundaries', () => {
  type Kind = ExerciseInstance['kind']
  const make = (kind: Kind, n: number) =>
    Array.from({ length: n }, (_, i) => ({ kind, id: `${kind}-${i}` }) as unknown as ExerciseInstance)
  const countOf = (out: ExerciseInstance[], kind: Kind) => out.filter((e) => e.kind === kind).length

  it.each([
    { kind: 'choice', cap: 4 },
    { kind: 'listening', cap: 2 },
    { kind: 'pattern', cap: 2 },
    { kind: 'spell', cap: 3 },
  ] as { kind: Kind; cap: number }[])('keeps exactly $cap of $kind when offered $cap', ({ kind, cap }) => {
    expect(countOf(capByKind(make(kind, cap), 99), kind)).toBe(cap)
  })

  it.each([
    { kind: 'choice', cap: 4 },
    { kind: 'listening', cap: 2 },
    { kind: 'pattern', cap: 2 },
    { kind: 'spell', cap: 3 },
  ] as { kind: Kind; cap: number }[])('drops the extra when $kind is offered $cap + 1', ({ kind, cap }) => {
    expect(countOf(capByKind(make(kind, cap + 1), 99), kind)).toBe(cap)
  })

  it('returns an empty list for no exercises', () => {
    expect(capByKind([], 14)).toEqual([])
  })

  it('keeps a kind that is absent absent', () => {
    expect(countOf(capByKind(make('choice', 3), 14), 'spell')).toBe(0)
  })

  it('keeps every kind at its own cap when all kinds are over cap', () => {
    const all = [...make('choice', 9), ...make('listening', 9), ...make('pattern', 9), ...make('spell', 9)]
    const out = capByKind(all, 99)
    expect([countOf(out, 'choice'), countOf(out, 'listening'), countOf(out, 'pattern'), countOf(out, 'spell')]).toEqual([4, 2, 2, 3])
  })

  it('still yields a playable lesson when only one kind is offered', () => {
    expect(capByKind(make('choice', 10), 14)).toHaveLength(4)
  })

  it('trims to total after capping', () => {
    expect(capByKind([...make('choice', 4), ...make('spell', 3)], 5)).toHaveLength(5)
  })

  it('orders survivors by TEACHING_ORDER when ordered', () => {
    const out = capByKind([...make('spell', 3), ...make('choice', 4)], 99, true).map((e) => e.kind)
    expect(out.lastIndexOf('choice')).toBeLessThan(out.indexOf('spell'))
  })
})

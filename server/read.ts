import { CATEGORIES, FEELING_LABELS, FEELINGS, SENTIMENTS, TRENDS, type Category, type ChatTurn, type ContextPack, type Feeling, type Meta, type Sentiment, type Trend } from '../shared/types.ts'
import { askJev, choiceOf, jevKey, noul, scoreLevel, type JevQuestion } from './jev.ts'

// Jev reads each message before momo answers. One call carries every question;
// Jev answers each one on its own against the same state. The answers do two
// jobs: they pick the lane for the turn (server/route.ts), and they label the
// records, so the labels stay the same whichever chat model is in use.
//
// Cost: one Jev call for each user turn, no retry, nothing when no key is set.
// Jev's numbers are not tuned on momo's own data yet. Every threshold is a
// named constant, here and in server/route.ts.

/** A turn waits this long for Jev before it is answered without a route. A later answer still labels the records. */
export const READ_BUDGET_MS = 800
/** After this long the call is dropped. */
const READ_TIMEOUT_MS = 4000
const FEELING_AT = 0.6
const HISTORY_TURNS = 4

export const ROUTES = ['records', 'advice', 'story', 'chat'] as const
export type Route = (typeof ROUTES)[number]

/** The records momo's code can answer from, with no chat model (server/routine.ts). */
export const RECORDS = ['shelf', 'used', 'days', 'streak', 'watching'] as const
export type RecordKind = (typeof RECORDS)[number]

export const DAYS = ['today', 'yesterday', 'other'] as const
export const PLACES = ['home', 'trip', 'other'] as const

type Pick1<T extends string> = { value: T; p: number }

/** Jev's answers for one message. A field is missing when Jev gave no usable answer for it. */
export interface Read {
  route?: Pick1<Route>
  record?: Pick1<RecordKind | 'none'>
  day?: Pick1<(typeof DAYS)[number]>
  category?: Pick1<Category | 'none'>
  place?: Pick1<(typeof PLACES)[number]>
  /** 0..1: the person gives an opinion or a result for a product they used. */
  review?: number
  sentiment?: Sentiment
  trend?: Pick1<Trend | 'none'>
  feelings: Feeling[]
}

const CATEGORY_WORDS: Record<Category, string> = {
  cleanser: 'A cleanser or face wash.',
  toner: 'A toner, essence or mist.',
  serum: 'A serum or ampoule.',
  treatment: 'A treatment: an exfoliant, a retinol, or a spot treatment.',
  moisturizer: 'A moisturizer, cream or lotion.',
  sunscreen: 'A sunscreen.',
  eye: 'An eye product.',
  mask: 'A mask.',
}

const QUESTIONS: Record<string, JevQuestion> = {
  route: {
    type: 'choice',
    instructions: 'What does the person want from momo in `latest message`?',
    criteria: {
      records:
        'They ask a question that their own saved records answer: which products they own, what they used on a day, how their skin was on past days, how many days in a row they checked in, or what momo is watching.',
      advice: 'They ask which product to buy, try, bring or switch to, or whether a product would suit them.',
      story: 'They tell momo something: how their skin is, a product they use, a result, or what happened in their day. They do not ask momo to look anything up.',
      chat: 'A greeting, thanks, a joke, or anything else.',
    },
  },
  record: {
    type: 'choice',
    instructions: 'Which saved record answers the question in `latest message`?',
    criteria: {
      shelf: 'The list of products they own.',
      used: 'The products they used on one day.',
      days: 'How their skin was over the last days or the last week.',
      streak: 'How many days in a row they checked in.',
      watching: 'What momo is watching or warning about in their routine.',
      none: 'None of these, or the message is not a question about saved records.',
    },
  },
  day: {
    type: 'choice',
    instructions: 'Which day does the question in `latest message` ask about?',
    criteria: { today: 'Today, this morning or tonight.', yesterday: 'Yesterday or last night.', other: 'Another day, a longer period, or no day.' },
  },
  category: {
    type: 'choice',
    instructions: 'Which one type of skincare product does the person ask about in `latest message`?',
    criteria: { ...CATEGORY_WORDS, none: 'No product type, or more than one type.' },
  },
  place: {
    type: 'choice',
    instructions: 'Where will the person buy or use the product they ask about in `latest message`?',
    criteria: { home: 'At home, or no place is named.', trip: 'On the trip named in `next trip`.', other: 'Another named place.' },
  },
  review: { type: 'noul', instructions: 'In `latest message`, does the person give their own opinion or result for a skincare product after using it?' },
  sentiment: {
    type: 'score',
    instructions: 'How does the person feel overall about the skincare product they talk about most in `latest message`?',
    criteria: [
      'Very negative: it harmed their skin, or they will not use it again.',
      'Negative: more bad than good.',
      'Mixed: good and bad together, or no clear opinion.',
      'Positive: more good than bad.',
      'Very positive: they love it.',
    ],
  },
  trend: {
    type: 'choice',
    instructions: 'In `latest message`, does the person say their skin is changing over time?',
    criteria: {
      better: 'They say it is getting better, clearer, calmer or healthier.',
      worse: 'They say it is getting worse, or a problem keeps coming back.',
      same: 'They say nothing has changed.',
      none: 'They do not talk about a change over time.',
    },
  },
  ...Object.fromEntries(
    FEELINGS.map((f) => [`feel_${f}`, { type: 'noul', instructions: `In \`latest message\`, does the person say their skin feels ${FEELING_LABELS[f].toLowerCase()} right now (or a close synonym)?` } satisfies JevQuestion]),
  ),
}

export interface ReadInput {
  context: ContextPack
  history: ChatTurn[]
  message: string
}

/** The state Jev answers against: labelled lines, so each question can name the part it reads. */
export function readState({ context: p, history, message }: ReadInput): string {
  const trip = p.agent?.trip
  const turns = history.slice(-HISTORY_TURNS).map((t) => `${t.role === 'momo' ? 'momo' : 'person'}: ${t.text.slice(0, 300)}`)
  return [
    'A person talks with momo, a skincare diary companion.',
    `shelf: ${p.shelf.map((s) => `${s.brand ? `${s.brand} ` : ''}${s.name}`).join('; ') || '(empty)'}`,
    trip && `next trip: ${trip.city}${trip.when ? `, ${trip.when}` : ''}`,
    p.openQuestion && `momo's open question: ${p.openQuestion}`,
    turns.length && `earlier turns:\n${turns.join('\n')}`,
    `latest message: "${message}"`,
  ]
    .filter(Boolean)
    .join('\n')
}

/** Jev's raw answers as momo's types. A shape Jev did not follow leaves that field out. */
export function parseRead(answers: Record<string, Parameters<typeof noul>[0]>): Read {
  return {
    route: choiceOf(answers.route, ROUTES),
    record: choiceOf(answers.record, [...RECORDS, 'none'] as const),
    day: choiceOf(answers.day, DAYS),
    category: choiceOf(answers.category, [...CATEGORIES, 'none'] as const),
    place: choiceOf(answers.place, PLACES),
    review: noul(answers.review),
    sentiment: scoreLevel(answers.sentiment, SENTIMENTS),
    trend: choiceOf(answers.trend, [...TRENDS, 'none'] as const),
    feelings: FEELINGS.filter((f) => (noul(answers[`feel_${f}`]) ?? 0) >= FEELING_AT),
  }
}

/** Never rejects: a turn must not fail because Jev did. status 'sample' means the chat model's labels are used. */
export async function readTurn(input: ReadInput): Promise<{ read?: Read; meta: Meta }> {
  const t0 = performance.now()
  const ms = () => Math.round(performance.now() - t0)
  if (!jevKey()) return { meta: { tool: 'jev.read', status: 'sample', ms: 0, note: 'no key; chat model labels used' } }
  try {
    const r = await askJev(readState(input), QUESTIONS, READ_TIMEOUT_MS)
    return { read: parseRead(r.answers), meta: { tool: 'jev.read', status: 'live', ms: ms(), model: r.model } }
  } catch (err) {
    return { meta: { tool: 'jev.read', status: 'sample', ms: ms(), note: (err as Error).message.slice(0, 120) } }
  }
}

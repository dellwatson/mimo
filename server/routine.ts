import { FEELING_LABELS, type ContextPack, type Feeling, type Mood } from '../shared/types.ts'
import type { ChatBasis } from './chat/contract.ts'
import type { Plan } from './route.ts'

// Answers that momo's own code reads out from the user's records, with no chat
// model. They are for plain questions ("what is on my shelf", "what did I use
// yesterday"). Pure functions: the records arrive with the turn, and nothing
// here calls a model or a database.
//
// A function returns undefined when the records it needs did not come with the
// turn. The turn then goes to the chat model.

export interface RoutineAnswer {
  reply: string
  mood: Mood
  basis: ChatBasis[]
}

const MAX_NAMES = 4

/** "A", "A and B", "A, B and C", and "A, B, C, D and 2 more" past MAX_NAMES. */
function listOf(names: string[]): string {
  const shown = names.slice(0, MAX_NAMES)
  const more = names.length - shown.length
  if (more > 0) return `${shown.join(', ')} and ${more} more`
  return shown.length < 2 ? (shown[0] ?? '') : `${shown.slice(0, -1).join(', ')} and ${shown.at(-1)}`
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`

/** The day before a YYYY-MM-DD date. Noon avoids a daylight-saving step. */
function dayBefore(date: string): string {
  const d = new Date(`${date}T12:00:00`)
  d.setDate(d.getDate() - 1)
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
}

function shelf(p: ContextPack): RoutineAnswer {
  const names = p.shelf.map((s) => `${s.brand ? `${s.brand} ` : ''}${s.name}`)
  if (!names.length) return { reply: 'Your shelf is empty. Show me a product, or say its name, and I will add it.', mood: 'curious', basis: [] }
  return { reply: `You have ${plural(names.length, 'product')} on your shelf: ${listOf(names)}.`, mood: 'calm', basis: ['product'] }
}

function used(p: ContextPack, day: 'today' | 'yesterday'): RoutineAnswer | undefined {
  const m = p.agent
  if (!m) return undefined
  const date = day === 'today' ? p.today : dayBefore(p.today)
  // A product used in the morning and at night is in the day's list twice.
  const ids = [...new Set(m.days.find((d) => d.date === date)?.used)]
  const names = ids.map((id) => m.shelf.find((i) => i.id === id)?.name).filter((n): n is string => !!n)
  const when = day === 'today' ? 'Today' : 'Yesterday'
  if (!names.length) return { reply: `I have no record of what you used ${day}.`, mood: 'calm', basis: [] }
  return { reply: `${when} you used ${listOf(names)}.`, mood: 'calm', basis: ['diary'] }
}

function days(p: ContextPack): RoutineAnswer | undefined {
  const m = p.agent
  if (!m) return undefined
  const logged = m.days.filter((d) => d.score).slice(-7)
  if (!logged.length) return { reply: 'You have no check-ins yet. Tell me how your skin feels today, and I will start your diary.', mood: 'curious', basis: [] }
  const count = (score: number) => logged.filter((d) => d.score === score).length
  const parts = [count(3) && `${count(3)} great`, count(2) && `${count(2)} okay`, count(1) && `${count(1)} not great`].filter((x): x is string => !!x)
  const felt = new Map<Feeling, number>()
  for (const d of logged) for (const f of d.feelings ?? []) felt.set(f, (felt.get(f) ?? 0) + 1)
  const top = [...felt.entries()].sort((a, b) => b[1] - a[1]).slice(0, 2).map(([f]) => FEELING_LABELS[f].toLowerCase())
  const often = top.length ? ` You said ${top.join(' and ')} most often.` : ''
  return { reply: `In your last ${plural(logged.length, 'check-in')}: ${parts.join(', ')}.${often}`, mood: 'calm', basis: ['diary'] }
}

function streak(p: ContextPack): RoutineAnswer | undefined {
  const m = p.agent
  if (!m) return undefined
  const done = new Set(m.days.filter((d) => d.score).map((d) => d.date))
  // Today counts when it is done; if it is still open, the streak runs up to yesterday.
  let date = done.has(p.today) ? p.today : dayBefore(p.today)
  let n = 0
  while (done.has(date)) {
    n++
    date = dayBefore(date)
  }
  if (!n) return { reply: "No streak right now. Today's check-in starts a new one.", mood: 'calm', basis: [] }
  // The turn carries a limited number of days, so a streak that fills them all may be longer.
  const all = n >= m.days.length && m.days.length >= 30
  return { reply: all ? `You have checked in ${n} days in a row, or more.` : `You have checked in ${plural(n, 'day')} in a row.`, mood: 'happy', basis: ['diary'] }
}

function watching(p: ContextPack): RoutineAnswer {
  if (!p.watching.length) return { reply: 'Nothing right now. Your products get along.', mood: 'happy', basis: p.shelf.length ? ['product'] : [] }
  const rest = p.watching.length - 1
  return { reply: `${p.watching[0]}${rest ? ` I am watching ${plural(rest, 'more thing')}; they are on your Shelf page.` : ''}`, mood: 'concerned', basis: ['product'] }
}

export function answerRecord(record: NonNullable<Plan['record']>, pack: ContextPack): RoutineAnswer | undefined {
  switch (record.kind) {
    case 'shelf':
      return shelf(pack)
    case 'used':
      return used(pack, record.day)
    case 'days':
      return days(pack)
    case 'streak':
      return streak(pack)
    case 'watching':
      return watching(pack)
  }
}

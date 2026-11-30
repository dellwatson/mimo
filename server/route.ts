import type { Category, Lane } from '../shared/types.ts'
import type { Read, RecordKind } from './read.ts'

// Picks the lane for one turn from Jev's answers. A pure function: the same
// answers always give the same plan, so the thresholds can be tuned later by
// replaying saved answers, with no new Jev call.
//
// Without Jev (no key, a late answer, a failed call) the turn goes to the chat
// model with its tools, which is what momo did before.

/** Jev must be this sure before momo's code answers with no chat model. A wrong routine answer is worse than a slow one. */
const SURE = 0.8
const LIKELY = 0.65

export interface Plan {
  lane: Lane
  /** auto: the chat model may call momo's tools. none: one model call, or none at all. */
  tools: 'auto' | 'none'
  /** routine lane: the record momo's code reads out. */
  record?: { kind: RecordKind; day: 'today' | 'yesterday' }
  /** advice lane: the catalog search momo's code runs before the one model call. */
  find?: { category: Category; place: 'home' | 'trip' }
}

const TALK: Plan = { lane: 'talk', tools: 'auto' }

export function planTurn(read: Read | undefined): Plan {
  const route = read?.route
  if (!read || !route || route.p < LIKELY) return TALK

  if (route.value === 'records') {
    const { record, day } = read
    if (route.p < SURE || !record || record.value === 'none' || record.p < LIKELY) return TALK
    // "What did I use" needs a day momo's code can find. Any other day goes to the chat model.
    if (record.value === 'used' && (!day || day.value === 'other' || day.p < LIKELY)) return TALK
    return { lane: 'routine', tools: 'none', record: { kind: record.value, day: day?.value === 'yesterday' ? 'yesterday' : 'today' } }
  }

  if (route.value === 'advice') {
    const { category, place } = read
    const known = category && category.value !== 'none' && category.p >= LIKELY
    // A place Jev cannot map to home or the trip needs the model to name it for the search.
    if (known && place?.value !== 'other') return { lane: 'advice', tools: 'none', find: { category: category.value as Category, place: place?.value === 'trip' && place.p >= LIKELY ? 'trip' : 'home' } }
    return { lane: 'advice', tools: 'auto' }
  }

  // A story or small talk: one model call, no tools.
  return { lane: 'talk', tools: 'none' }
}

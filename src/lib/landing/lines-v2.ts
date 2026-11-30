// The words of the story landing page (/landing): what momo says, in which part
// of the story, and to which kind of card. /Users/Shared/momo/scripts/landing-voice.ts
// reads this file to record the voice clips.
//
// stage 1 calm, 2 short, 3 loud, 4 rapid (one word per card), 5 nonsense.
// The other stages are single scripted moments.

export type Kind = 'review' | 'ad' | 'ask' | 'brand'

export interface Line {
  stage: string
  text: string
  /** The kinds of card this line answers. None: it fits any card. */
  kinds?: Kind[]
  /** How to say it, for the voice recording. */
  style?: 'soft' | 'flat' | 'shout' | 'wild'
}

export const LINES: Record<string, Line> = {
  's1-thanks': { stage: '1', text: 'Thank you! Plus twenty points.', kinds: ['review'] },
  's1-weeks': { stage: '1', text: 'Eight weeks of use. That helps.', kinds: ['review'] },
  's1-saved': { stage: '1', text: 'Oh, good detail. Saved.', kinds: ['review'] },
  's1-check': { stage: '1', text: 'Good question. Let me check.', kinds: ['ask'] },
  's1-ad': { stage: '1', text: 'Hmm. Is this an ad?', kinds: ['ad'] },
  's1-sale': { stage: '1', text: 'No, thank you. Not for sale.', kinds: ['brand'] },
  's1-happy': { stage: '1', text: 'Sure, happy to help!' },
  'p1-sort': { stage: 'p1', text: 'Sort these by skin type, and show the weeks of use.' },

  's2-noted': { stage: '2', text: 'Noted.', kinds: ['review'], style: 'flat' },
  's2-filed': { stage: '2', text: 'Filed. Twenty points.', kinds: ['review'], style: 'flat' },
  's2-ad': { stage: '2', text: 'That is an ad.', kinds: ['ad'], style: 'flat' },
  's2-day': { stage: '2', text: 'One day is not a review.', kinds: ['ad'], style: 'flat' },
  's2-no': { stage: '2', text: 'No.', kinds: ['brand'], style: 'flat' },
  's2-read': { stage: '2', text: 'Read the reviews.', kinds: ['ask'], style: 'flat' },
  'p2-all': { stage: 'p2', text: 'File it. All of it.', style: 'flat' },

  's3-ad': { stage: '3', text: 'THAT IS AN AD!', kinds: ['ad'], style: 'shout' },
  's3-weeks': { stage: '3', text: 'HOW MANY WEEKS?!', kinds: ['ad', 'review'], style: 'shout' },
  's3-day': { stage: '3', text: 'ONE DAY IS NOT A REVIEW!', kinds: ['ad'], style: 'shout' },
  's3-stars': { stage: '3', text: 'FIVE STARS FOR WHAT?!', kinds: ['ad'], style: 'shout' },
  's3-sale': { stage: '3', text: 'I AM NOT FOR SALE!', kinds: ['brand'], style: 'shout' },
  's3-bio': { stage: '3', text: 'NO LINK IN BIO!', kinds: ['ad', 'ask'], style: 'shout' },
  's3-filed': { stage: '3', text: 'FILED! TWENTY POINTS!', kinds: ['review'], style: 'shout' },
  'p3-every': { stage: 'p3', text: 'FILE EVERY REVIEW! CHECK EVERY ONE!', style: 'shout' },

  's4-ad': { stage: '4', text: 'Ad! Ad! Real! Ad!', style: 'shout' },
  's4-filed': { stage: '4', text: 'Filed! Filed! Points! Next!', style: 'shout' },
  's4-paid': { stage: '4', text: 'Paid! Gifted! Paid! Out!', style: 'shout' },
  's4-weeks': { stage: '4', text: 'Weeks! Skin! City! Next!', style: 'shout' },
  's4-no': { stage: '4', text: 'No! No! Yes! Next!', style: 'shout' },
  'p4-nine': { stage: 'p4', text: 'Over nine thousand reviews! GO!', style: 'shout' },

  's5-serum': { stage: '5', text: 'SERUM-GLOW-BLORP!', style: 'wild' },
  's5-nia': { stage: '5', text: 'NIACINA-MIDE-GRAAH!', style: 'wild' },
  's5-hya': { stage: '5', text: 'HYALU-RONIC-SKREE!', style: 'wild' },
  's5-spf': { stage: '5', text: 'SPF-FIFTY-NNNGH!', style: 'wild' },

  powerup: { stage: 'powerup', text: 'Hnnnnngh... RRRAAAAAAAH!', style: 'wild' },
  windup: { stage: 'windup', text: 'Okay. Okay. That is IT. Hnnnng... RRRAAAAAAH!', style: 'wild' },
  'torrent-a': { stage: 'torrent', text: 'AD! AD! AD! FILED! GIFTED! PAID! OUT! OUT! NEXT! NEXT! NEXT!', style: 'wild' },
  'torrent-b': { stage: 'torrent', text: 'BRRRAP! WEEKS! SKIN! CITY! POINTS! REAL! FAKE! OUT! OUT! OUT!', style: 'wild' },
  stare: { stage: 'fourth', text: 'Hey. Are you still reading ads?', style: 'flat' },
  crack: { stage: 'fourth', text: 'NO! MORE! FAKE! FIVE! STAR! REVIEWS!', style: 'shout' },
  gone: { stage: 'fourth', text: 'Oops. I broke the page. One moment.', style: 'soft' },
  dizzy: { stage: 'dizzy', text: 'Whoa... okay. Only real reviews now.', style: 'soft' },
}

export interface Take {
  /** The clip, under /landing/voice/. None: the line plays with no sound. */
  file?: string
  dur: number
  /** Loudness, 50 values each second, 0 to 99. It moves momo's mouth. */
  env: number[]
  words: { text: string; t: number }[]
}

/** A take with no audio: word times and a mouth curve made from the text. The story uses it until a clip is recorded. */
export function synthTake(text: string, style: Line['style']): Take {
  const fast = style === 'shout' || style === 'wild'
  const words: Take['words'] = []
  const env: number[] = []
  let t = 0.06
  for (const w of text.split(/\s+/)) {
    words.push({ text: w, t })
    const letters = w.replace(/[^a-z]/gi, '').length || 1
    const d = (fast ? 0.13 : 0.16) + letters * (fast ? 0.045 : 0.055)
    const syll = Math.max(1, Math.round(letters / 3))
    const from = Math.round(t * 50)
    const n = Math.round(d * 50)
    for (let i = 0; i < n; i++) env[from + i] = Math.round((fast ? 99 : 80) * Math.abs(Math.sin((Math.PI * syll * (i + 0.5)) / n)))
    t += d + (/\.\.\.$/.test(w) ? 0.5 : /[.,!?]$/.test(w) ? (fast ? 0.1 : 0.24) : 0.02)
  }
  const dur = t + 0.25
  for (let i = 0; i < Math.round(dur * 50); i++) env[i] ??= 1
  return { dur, env, words }
}

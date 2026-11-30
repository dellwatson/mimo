// The words of the story landing page (/landing): what momo says, in order.
// /Users/Shared/momo/scripts/landing-voice.ts reads this file to record the
// voice clips. The lines of the earlier story are in lines-v2.ts.

export interface Line {
  text: string
  /** How to say it, for the voice recording. */
  style?: 'soft' | 'flat' | 'shout' | 'wild'
}

export const LINES: Record<string, Line> = {
  // 1. The question.
  'q-check': { text: 'Ooh, good question! Let me check the reviews.' },
  // 2. Three places, three answers.
  'r-yt1': { text: 'YouTube says yes. Ten out of ten!' },
  'r-ig1': { text: 'Instagram says... glass skin in three days?' },
  'r-x1': { text: 'X says no. After one day.', style: 'flat' },
  'r-yt2': { text: 'Wait. Now YouTube says no?' },
  'r-paid1': { text: 'That one is paid.', style: 'flat' },
  'r-paid2': { text: 'That one is paid too!' },
  // 3. Too much.
  'f-notyou': { text: 'Dry skin. Cold city. That is not you!', style: 'shout' },
  'f-yesno': { text: 'YES! NO! YES! NO! PAID!', style: 'shout' },
  'f-which': { text: 'WHICH ONE IS TRUE?!', style: 'shout' },
  'f-tired': { text: 'I... I cannot... there are so many...', style: 'soft' },
  // 4. The blast.
  bam: { text: 'Hnnnnng... ENOUGH!', style: 'wild' },
  // 5. The right question.
  't-wrong': { text: 'Wait. Wrong question.', style: 'soft' },
  't-you': { text: 'They are not you. What do I know about you?', style: 'soft' },
  'd-gym': { text: 'Monday. Your skin was tight after the gym.' },
  'd-city': { text: 'Your city is hot and humid.' },
  'd-skin': { text: 'Combination skin.' },
  'd-vitc': { text: 'In March, the vitamin C serum stung.' },
  'd-calm': { text: 'The gentle cleanser made it calm again.' },
  'd-sleep': { text: 'And you sleep five hours. Hmm.' },
  'c-dots': { text: 'Wait... wait... I see it!' },
  // 6. The answer.
  'a-yes': { text: 'For you: yes. But slowly. Three nights a week, not on gym days, and not with vitamin C.' },
  'a-end': { text: 'That is your answer. Not theirs.', style: 'soft' },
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

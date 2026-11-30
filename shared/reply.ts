// Reading momo's reply out of the JSON that a chat model writes.
// Used by the chat providers in /Users/Shared/momo/server/chat and by the app
// (/Users/Shared/momo/shared/hybrid-turn.ts) when the app runs the model itself.

/**
 * Reads the "reply" string from a JSON object that is still being written.
 * done is true once the closing quote arrived.
 */
export function partialReply(json: string): { text: string; done: boolean } | undefined {
  const head = /^\s*\{\s*(?:"ask"\s*:\s*"[a-z_]*"\s*,\s*)?"reply"\s*:\s*"/.exec(json)
  if (!head) return undefined
  let text = ''
  for (let i = head[0].length; i < json.length; i++) {
    const c = json[i]
    if (c === '"') return { text, done: true }
    if (c !== '\\') {
      text += c
      continue
    }
    const esc = json[++i]
    // The text stops in the middle of an escape: wait for the rest.
    if (esc === undefined) break
    if (esc === 'u') {
      const hex = json.slice(i + 1, i + 5)
      if (hex.length < 4) break
      text += String.fromCharCode(Number.parseInt(hex, 16))
      i += 4
    } else text += ESCAPES[esc] ?? esc
  }
  return { text, done: false }
}

const ESCAPES: Record<string, string> = { n: '\n', t: '\t', r: '\r', b: '\b', f: '\f' }

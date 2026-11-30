import { runHybridTurn, type TurnHooks } from '@shared/hybrid-turn.ts'
import type { ChatRequest, ChatResult } from '@shared/types.ts'
import { ai } from './ai'
import { checkDeviceModel } from './ai/device-model'
import { api } from './api'

// One chat turn for the app (/Users/Shared/momo/src/state/momo.ts calls it).
//
// Firebase AI Logic configured: the app runs the model, on the device when it can and in the
//   cloud when not, and the agent server does the reading, the routing and the records.
//   The steps, the fallbacks and the costs are in /Users/Shared/momo/shared/hybrid-turn.ts.
// Not configured: the whole turn runs on the agent server (POST /api/chat/stream), as before.

let configured: Promise<boolean> | undefined

/** Is Firebase AI Logic set up in this build? Asked once for each app start. It makes no model call. */
const hybridReady = () => (configured ??= ai.status().then((s) => s.configured, () => false))

/**
 * Two turns in a row that had to use the server's own chat model turn the hybrid path off until the
 * app starts again. A setup that cannot work (for example App Check not registered) would cost a failed
 * Firebase call and a second Jev call on every turn; this stops that after two turns.
 */
const MAX_FALLBACKS_IN_A_ROW = 2
let fallbacks = 0

export async function runChatTurn(req: ChatRequest, hooks: TurnHooks = {}): Promise<ChatResult> {
  if (!(await hybridReady())) return api.chatStream(req, hooks)
  // The on-device model: looked at one time for each app start. A download starts only after the person agrees
  // (/Users/Shared/momo/src/lib/ai/device-model.ts). Until the model is there, answers come from the cloud.
  checkDeviceModel()
  let fellBack = false
  const result = await runHybridTurn(
    {
      plan: api.chatPlan,
      generate: ai.generate,
      finish: api.chatFinish,
      serverTurn: (r, h) => {
        fellBack = true
        return api.chatStream(r, h)
      },
      warn: (message) => console.warn(message),
    },
    req,
    hooks,
  )
  if (!fellBack) fallbacks = 0
  else if (++fallbacks >= MAX_FALLBACKS_IN_A_ROW) {
    configured = Promise.resolve(false)
    console.warn('[chat] Firebase AI Logic gave no usable answer two turns in a row. The agent server answers until the app starts again.')
  }
  return result
}

import { createStore } from '@/lib/store'
import { ai } from './index.ts'

// Consent and progress for the on-device model download (Gemini Nano on the web and on Android).
//
// The download is large (some gigabytes), so the app asks first. Nothing here starts a download
// without a click or tap on Download: acceptDownload() is the only function that can start one.
// The Firebase SDK does not start one by itself in the prefer_on_device mode (checked in
// /Users/Shared/momo/node_modules/@firebase/ai, version 13.4: only initializeDeviceModel does).
//
// Network use: none from this file. The browser or the Android system does the download.
// Nothing runs on a timer: the check runs one time for each app start, with the first chat message.
//
// The card that shows this state is /Users/Shared/momo/src/components/device-model-card.tsx.

/** The person's answer. It is kept on this device, so the app asks one time only. */
const consent = createStore<{ answer?: 'yes' | 'no' }>('momo.ai.device-model', {})

export type DevicePhase = 'hidden' | 'offer' | 'downloading' | 'ready' | 'failed'

/** fraction: 0 to 1 while the download runs. Not set when the platform gives no progress (Android). */
export const deviceModelStore = createStore<{ phase: DevicePhase; fraction?: number }>(null, { phase: 'hidden' })
const ui = deviceModelStore.set

let checked = false

/**
 * Looks at the on-device model, one time for each app start. It never starts a download.
 * available: makes the model ready, which downloads nothing.
 * downloading: a download that the browser already runs. The card shows its progress.
 * downloadable: the card asks, unless the person said "Not now" before.
 */
export function checkDeviceModel() {
  if (checked) return
  checked = true
  void (async () => {
    const { device } = await ai.status()
    if (device === 'available') await ai.prepare()
    else if (device === 'downloading') await follow()
    else if (device === 'downloadable' && consent.get().answer !== 'no') ui({ phase: 'offer' })
  })().catch((err) => console.warn(`[ai] the on-device model is not ready: ${(err as Error).message}`))
}

/** Waits for the download and shows its progress. On the web, Chrome starts a new download only after a user action. */
async function follow() {
  ui({ phase: 'downloading', fraction: undefined })
  try {
    const device = await ai.prepare((fraction) => ui({ fraction }))
    ui(device === 'available' ? { phase: 'ready', fraction: 1 } : { phase: 'failed' })
  } catch (err) {
    console.warn(`[ai] the on-device model download failed: ${(err as Error).message}`)
    ui({ phase: 'failed' })
  }
}

/** The person agreed. Call it from the click or tap handler itself: Chrome needs the user action. */
export function acceptDownload() {
  consent.set({ answer: 'yes' })
  void follow()
}

/** The person said no. The app does not ask again. Answers come from the cloud. */
export function declineDownload() {
  consent.set({ answer: 'no' })
  ui({ phase: 'hidden' })
}

/** Closes the card. It does not change the person's answer. */
export const closeDeviceCard = () => ui({ phase: 'hidden' })

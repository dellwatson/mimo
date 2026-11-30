import type { AiMode } from '@shared/ai.ts'
import { firebaseApp } from '@/lib/firebase'
import { CLOUD_MODEL } from './config.ts'

// Firebase Remote Config for the web engine (/Users/Shared/momo/.claude/worktrees/mimo-firebase/src/lib/ai/web.ts).
//
// Two values can change in the Firebase console with no new build and no new deployment:
//   ai_cloud_model  the Gemini model for cloud answers, for example when Google retires a model
//   ai_mode         empty, or one of the four modes: it sends every answer to the cloud (or to the device),
//                   for example when the on-device model gives bad answers after a Chrome update
//
// The parameters do not have to exist in the console. Without them the defaults below apply.
//
// Network use: at most one fetch for each hour of use, on the first AI request after the app starts.
// The values are kept in the browser between visits. There is no timer and no realtime listener.

export interface AiRemote {
  cloudModel: string
  /** Replaces the mode of a request. Never applied to `only_on_device`. */
  mode?: AiMode
}

const DEFAULTS: AiRemote = { cloudModel: CLOUD_MODEL }
const MODES: AiMode[] = ['prefer_on_device', 'only_on_device', 'prefer_in_cloud', 'only_in_cloud']
const FETCH_INTERVAL_MS = 60 * 60 * 1000
/** A slow Remote Config must not delay momo's answer: after this time the defaults are used. */
const WAIT_MS = 2500

let loading: Promise<AiRemote> | undefined

async function read(): Promise<AiRemote> {
  const [{ app }, rc] = await Promise.all([firebaseApp(), import('firebase/remote-config')])
  const config = rc.getRemoteConfig(app)
  config.settings.minimumFetchIntervalMillis = FETCH_INTERVAL_MS
  config.settings.fetchTimeoutMillis = 10_000
  config.defaultConfig = { ai_cloud_model: CLOUD_MODEL, ai_mode: '' }
  await rc.fetchAndActivate(config)
  const mode = rc.getValue(config, 'ai_mode').asString().trim() as AiMode
  return {
    cloudModel: rc.getValue(config, 'ai_cloud_model').asString().trim() || CLOUD_MODEL,
    mode: MODES.includes(mode) ? mode : undefined,
  }
}

/** The remote values, read one time for each app start. It never rejects: on an error the defaults apply. */
export function aiRemote(): Promise<AiRemote> {
  return (loading ??= Promise.race([
    read().catch((err) => {
      console.warn('[remote-config]', (err as Error).message)
      return DEFAULTS
    }),
    new Promise<AiRemote>((resolve) => setTimeout(() => resolve(DEFAULTS), WAIT_MS)),
  ]))
}

/** The mode of a request after the remote override. A request that must stay on the device is not changed. */
export const remoteMode = (mode: AiMode, remote: AiRemote): AiMode => (mode === 'only_on_device' || !remote.mode ? mode : remote.mode)

import type { FirebaseApp } from 'firebase/app'
import { appCheckDebugToken, firebaseConfig, recaptchaSiteKey } from '@/lib/ai/config'

// The one Firebase app of the web build, with App Check. Two parts of mimo use it:
//   AI Logic        /Users/Shared/momo/.claude/worktrees/mimo-firebase/src/lib/ai/web.ts
//   Authentication  /Users/Shared/momo/.claude/worktrees/mimo-firebase/src/lib/auth/firebase-auth.tsx
//
// The SDK loads on first use, so a build with no Firebase config does not download it.
// App Check token auto refresh is off: a token is fetched when a request needs one, never on a timer.

type AppCheck = import('firebase/app-check').AppCheck

let starting: Promise<{ app: FirebaseApp; appCheck: boolean; check?: AppCheck; getToken?: typeof import('firebase/app-check').getToken }> | undefined

/** Starts the Firebase app one time. It rejects when the VITE_FIREBASE_* values are missing. */
export function firebaseApp() {
  return (starting ??= (async () => {
    const config = firebaseConfig()
    if (!config) throw new Error('the VITE_FIREBASE_* values are missing, see /Users/Shared/momo/.claude/worktrees/mimo-firebase/.env.app.example')
    const [{ initializeApp }, check] = await Promise.all([import('firebase/app'), import('firebase/app-check')])
    const app = initializeApp(config)
    const debug = appCheckDebugToken()
    const siteKey = recaptchaSiteKey()
    if (debug) (globalThis as { FIREBASE_APPCHECK_DEBUG_TOKEN?: string | boolean }).FIREBASE_APPCHECK_DEBUG_TOKEN = debug === 'true' ? true : debug
    let instance: AppCheck | undefined
    if (siteKey || debug) {
      instance = check.initializeAppCheck(app, {
        // With a debug token the SDK does not use the provider, but it still requires one.
        provider: siteKey
          ? new check.ReCaptchaEnterpriseProvider(siteKey)
          : new check.CustomProvider({ getToken: () => Promise.reject(new Error('App Check: no reCAPTCHA site key is set')) }),
        isTokenAutoRefreshEnabled: false,
      })
    }
    return { app, appCheck: !!(siteKey || debug), check: instance, getToken: check.getToken }
  })().catch((err) => {
    // Let a later call try again, for example after the config is fixed in development.
    starting = undefined
    throw err
  }))
}

/**
 * An App Check token for this app, or undefined when App Check is not set up.
 * The live camera gives it to the server, which sends it to Firebase AI Logic
 * (/Users/Shared/momo/.claude/worktrees/mimo-firebase/server/live.ts). The SDK keeps the token until it is near its end.
 */
export async function appCheckToken(): Promise<string | undefined> {
  const { check, getToken } = await firebaseApp()
  if (!check || !getToken) return undefined
  return (await getToken(check)).token
}

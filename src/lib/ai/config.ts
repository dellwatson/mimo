// Firebase project config for the web engine (/Users/Shared/momo/src/lib/ai/web.ts).
//
// The values come from VITE_FIREBASE_* variables, see /Users/Shared/momo/.env.app.example.
// They are public identifiers, not secrets: Firebase expects them inside the app, and
// App Check is what stops other apps from using the project.
//
// The iOS and Android apps do not read these. They read GoogleService-Info.plist and
// google-services.json, see /Users/Shared/momo/docs/firebase-hybrid-ai.md.

const env = import.meta.env as Record<string, string | undefined>

export interface FirebaseWebConfig {
  apiKey: string
  projectId: string
  appId: string
  authDomain?: string
  storageBucket?: string
  messagingSenderId?: string
}

/** The config, or undefined when a required value is missing. Then the web engine reports `not_configured`. */
export function firebaseConfig(): FirebaseWebConfig | undefined {
  const apiKey = env.VITE_FIREBASE_API_KEY
  const projectId = env.VITE_FIREBASE_PROJECT_ID
  const appId = env.VITE_FIREBASE_APP_ID
  if (!apiKey || !projectId || !appId) return undefined
  return {
    apiKey,
    projectId,
    appId,
    authDomain: env.VITE_FIREBASE_AUTH_DOMAIN,
    storageBucket: env.VITE_FIREBASE_STORAGE_BUCKET,
    messagingSenderId: env.VITE_FIREBASE_MESSAGING_SENDER_ID,
  }
}

/** App Check on the web: the reCAPTCHA Enterprise site key for production. */
export const recaptchaSiteKey = () => env.VITE_FIREBASE_RECAPTCHA_SITE_KEY || undefined

/**
 * App Check on the web, local development only: "true" makes the SDK print a new debug token
 * in the browser console; a token value reuses a token that is already registered in the Firebase console.
 * Keep it in a *.local env file. A production build ignores it.
 */
export const appCheckDebugToken = () => (import.meta.env.DEV ? env.VITE_FIREBASE_APPCHECK_DEBUG_TOKEN || undefined : undefined)

/**
 * The cloud model for every platform. The default is the default of the Firebase web SDK (2026-11).
 * Set VITE_AI_CLOUD_MODEL to change it, for example to gemini-3.8-flash.
 */
export const CLOUD_MODEL = env.VITE_AI_CLOUD_MODEL || 'gemini-3.5-flash-lite'

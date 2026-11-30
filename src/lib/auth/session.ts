import { firebaseConfig } from '@/lib/ai/config'
import { createStore, useStore } from '@/lib/store'

// Who is signed in. Two ways to sign in, behind one small adapter:
// - Firebase Authentication (the VITE_FIREBASE_* values are set): Google, or a guest account.
//   See /Users/Shared/momo/.claude/worktrees/mimo-firebase/src/lib/auth/firebase-auth.tsx.
// - A local test user (no Firebase config, development only): an id kept in this browser.
//   See /Users/Shared/momo/.claude/worktrees/mimo-firebase/src/lib/auth/dev-user.ts.
// The rest of the app reads only this file.

export const FIREBASE_AUTH = !!firebaseConfig()
/** The local test user works in development, or in a build made with VITE_MIMO_DEV_AUTH=1. */
export const DEV_USER = !FIREBASE_AUTH && (import.meta.env.DEV || import.meta.env.VITE_MIMO_DEV_AUTH === '1')
/** With no sign-in at all (a build with neither), the app opens with no gate. */
export const AUTH_ON = FIREBASE_AUTH || DEV_USER

export interface SessionUser {
  /** The Firebase user id, or dev:<id>. The user's memory is kept under this id. */
  id: string
  email?: string
  name?: string
  /** True for a guest (Firebase anonymous sign-in). */
  guest?: boolean
}

export interface Session {
  /** loading: the sign-in SDK is starting. */
  status: 'loading' | 'signed-out' | 'signed-in'
  user?: SessionUser
  via?: 'firebase' | 'dev'
  note?: string
  /** Sign-in cannot start (for example, the Firebase SDK did not load). Shown to the user, with a retry. */
  error?: string
}

export interface AuthAdapter {
  via: 'firebase' | 'dev'
  signIn: () => void
  signOut: () => Promise<void>
  /** The bearer token for the server (the Firebase ID token, or dev:<id>). */
  token: () => Promise<string | undefined>
  /** Tries the failed step again. */
  retry?: () => void
}

export const sessionStore = createStore<Session>(null, { status: AUTH_ON ? 'loading' : 'signed-out', note: AUTH_ON ? undefined : 'sign-in is not set up' })

/** The sign-in dialog. */
export const authUiStore = createStore<{ open: boolean }>(null, { open: false })

// A hint that this browser was signed in last time. While sign-in starts, it shows a splash
// instead of the landing page, so a returning user does not see the landing page flash.
const HINT = 'mimo.session-hint'
export function hadSession() {
  try {
    return localStorage.getItem(HINT) === '1'
  } catch {
    return false
  }
}
sessionStore.subscribe(() => {
  const { status } = sessionStore.get()
  try {
    if (status === 'signed-in') localStorage.setItem(HINT, '1')
    else if (status === 'signed-out') localStorage.removeItem(HINT)
  } catch {
    // No storage: the landing page may show for a moment.
  }
})

let adapter: AuthAdapter | undefined
export const setAdapter = (a: AuthAdapter | undefined) => {
  adapter = a
}

export const signIn = () => adapter?.signIn()
export const signOut = () => adapter?.signOut() ?? Promise.resolve()
export const authToken = () => adapter?.token() ?? Promise.resolve(undefined)
export const canSignIn = () => !!adapter
export const retrySignIn = () => adapter?.retry?.()

export const useSession = () => useStore(sessionStore, (s) => s)

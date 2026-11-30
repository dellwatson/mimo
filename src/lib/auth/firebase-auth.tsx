import { useEffect, useState } from 'react'
import type { Auth, User } from 'firebase/auth'
import { Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { authUiStore, sessionStore, setAdapter } from '@/lib/auth/session'
import { firebaseApp } from '@/lib/firebase'
import { MOBILE_APP } from '@/lib/platform'
import { useStore } from '@/lib/store'

// Sign-in with Firebase Authentication: Google only. mimo keeps a personal record, so it needs a real account.
// Google on the web: a popup. Google in the iOS and Android apps: the native sheet of the plugin momo-ai
// (src-tauri/plugins/momo-ai), which gives a Google ID token; Firebase signs in with that token.
// This module loads in its own chunk, beside the app: the landing page does not wait for it.
// It uses the same Firebase app as AI Logic (src/lib/firebase.ts).
//
// Firebase console, required: Authentication > Sign-in method > Google on;
// Authentication > Settings > Authorized domains lists the domain of the deployed app.
//
// The server checks the ID token: server/auth.ts.
// Network use: the SDK refreshes the ID token when a call asks for one and the old one is near its end
// (one hour). Nothing here runs on a timer.

type Sdk = typeof import('firebase/auth')
let ready: Promise<{ sdk: Sdk; auth: Auth }> | undefined
const load = () =>
  (ready ??= (async () => {
    const [{ app }, sdk] = await Promise.all([firebaseApp(), import('firebase/auth')])
    return { sdk, auth: sdk.getAuth(app) }
  })().catch((err) => {
    ready = undefined
    throw err
  }))

function show(user: User | null) {
  if (!user) return sessionStore.set({ status: 'signed-out', user: undefined, via: undefined, note: undefined, error: undefined })
  sessionStore.set({
    status: 'signed-in',
    via: 'firebase',
    note: undefined,
    error: undefined,
    user: { id: user.uid, email: user.email ?? undefined, name: user.displayName ?? (user.isAnonymous ? 'Guest' : undefined), guest: user.isAnonymous || undefined },
  })
}

/** Starts the SDK and follows the sign-in state. Returns the function that stops following. */
async function start(): Promise<() => void> {
  const { sdk, auth } = await load()
  return sdk.onAuthStateChanged(auth, show, (err) => sessionStore.set({ status: 'loading', error: `Sign-in did not start: ${err.message}` }))
}

/** Words for the person, for the errors that are likely. */
function words(err: unknown): string | undefined {
  // The native sheet rejects with "<code>: <reason>".
  const native = typeof err === 'string' ? err : ''
  if (native.startsWith('cancelled')) return undefined
  if (native.startsWith('not_configured')) return 'Google sign-in is not set up in this app yet.'
  if (native) return 'Google sign-in did not work. Try again.'
  const code = (err as { code?: string }).code ?? ''
  // The person closed the popup: not an error.
  if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request' || code === 'auth/user-cancelled') return undefined
  if (code === 'auth/popup-blocked') return 'The browser stopped the sign-in window. Allow pop-ups for this page, then try again.'
  // configuration-not-found: Authentication is not started in the Firebase project at all.
  if (code === 'auth/operation-not-allowed' || code === 'auth/admin-restricted-operation' || code === 'auth/configuration-not-found') return 'This way to sign in is not turned on yet.'
  if (code === 'auth/unauthorized-domain') return 'This web address is not on the list of sign-in domains yet.'
  if (code === 'auth/network-request-failed') return 'No connection. Try again.'
  return 'Sign-in did not work. Try again.'
}

export default function FirebaseAuth() {
  useEffect(() => {
    let stop: (() => void) | undefined
    let gone = false
    const begin = () => {
      sessionStore.set({ status: 'loading', error: undefined })
      start().then(
        (s) => (gone ? s() : (stop = s)),
        (err: Error) => sessionStore.set({ status: 'loading', error: `Sign-in did not start: ${err.message}` }),
      )
    }
    setAdapter({
      via: 'firebase',
      signIn: () => authUiStore.set({ open: true }),
      signOut: async () => {
        const { sdk, auth } = await load()
        await sdk.signOut(auth)
      },
      token: async () => {
        const { auth } = await load()
        return auth.currentUser?.getIdToken()
      },
      retry: begin,
    })
    begin()
    return () => {
      gone = true
      stop?.()
      setAdapter(undefined)
    }
  }, [])
  return <SignInDialog />
}

/** The Google ID token from the native sheet (iOS and Android). It rejects with "<code>: <reason>". */
async function nativeGoogleToken(): Promise<string> {
  const { invoke } = await import('@tauri-apps/api/core')
  const out = await invoke<{ idToken: string }>('plugin:momo-ai|google_sign_in')
  return out.idToken
}

function SignInDialog() {
  const open = useStore(authUiStore, (s) => s.open)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()
  const close = () => {
    authUiStore.set({ open: false })
    setError(undefined)
  }

  // The click starts the popup in the same task: browsers stop a popup that opens later.
  const run = () => {
    setBusy(true)
    setError(undefined)
    load()
      .then(({ sdk, auth }) => {
        if (!MOBILE_APP) return sdk.signInWithPopup(auth, new sdk.GoogleAuthProvider())
        return nativeGoogleToken().then((idToken) => sdk.signInWithCredential(auth, sdk.GoogleAuthProvider.credential(idToken)))
      })
      .then(close, (err) => {
        console.warn(`[auth] sign-in failed: ${typeof err === "string" ? err : ((err as { code?: string }).code ?? (err as Error).message)}`)
        setError(words(err))
      })
      .finally(() => setBusy(false))
  }

  return (
    <Dialog open={open} onOpenChange={(o) => !o && close()}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle className="font-heading text-2xl">Sign in to mimo</DialogTitle>
          <DialogDescription>Your stories and your shelf stay with your account.</DialogDescription>
        </DialogHeader>
        <div className="space-y-2">
          <Button type="button" className="h-11 w-full rounded-full" disabled={busy} onClick={run}>
            {busy && <Loader2 className="animate-spin" />} Continue with Google
          </Button>
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}

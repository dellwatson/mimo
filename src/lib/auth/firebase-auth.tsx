import { useEffect, useState } from 'react'
import type { Auth, User } from 'firebase/auth'
import { Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { authUiStore, sessionStore, setAdapter } from '@/lib/auth/session'
import { firebaseApp } from '@/lib/firebase'
import { useStore } from '@/lib/store'

// Sign-in with Firebase Authentication: Google (a popup), or a guest account (anonymous sign-in).
// This module loads in its own chunk, beside the app: the landing page does not wait for it.
// It uses the same Firebase app as AI Logic (/Users/Shared/momo/.claude/worktrees/mimo-firebase/src/lib/firebase.ts).
//
// Firebase console, required: Authentication > Sign-in method > Google on, Anonymous on;
// Authentication > Settings > Authorized domains lists the domain of the deployed app.
//
// The server checks the ID token: /Users/Shared/momo/.claude/worktrees/mimo-firebase/server/auth.ts.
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

function SignInDialog() {
  const open = useStore(authUiStore, (s) => s.open)
  const [busy, setBusy] = useState<'google' | 'guest'>()
  const [error, setError] = useState<string>()
  const close = () => {
    authUiStore.set({ open: false })
    setError(undefined)
  }

  // The click starts the popup in the same task: browsers stop a popup that opens later.
  const run = (way: 'google' | 'guest') => {
    setBusy(way)
    setError(undefined)
    load()
      .then(({ sdk, auth }) => (way === 'google' ? sdk.signInWithPopup(auth, new sdk.GoogleAuthProvider()) : sdk.signInAnonymously(auth)))
      .then(close, (err) => {
        console.warn(`[auth] sign-in failed: ${(err as { code?: string }).code ?? (err as Error).message}`)
        setError(words(err))
      })
      .finally(() => setBusy(undefined))
  }

  return (
    <Dialog open={open} onOpenChange={(o) => !o && close()}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle className="font-heading text-2xl">Sign in to mimo</DialogTitle>
          <DialogDescription>Your stories and your shelf stay with your account.</DialogDescription>
        </DialogHeader>
        <div className="space-y-2">
          <Button type="button" className="h-11 w-full rounded-full" disabled={!!busy} onClick={() => run('google')}>
            {busy === 'google' && <Loader2 className="animate-spin" />} Continue with Google
          </Button>
          <Button type="button" variant="outline" className="h-11 w-full rounded-full" disabled={!!busy} onClick={() => run('guest')}>
            {busy === 'guest' && <Loader2 className="animate-spin" />} Try as a guest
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

import { Suspense, lazy, useEffect, type ReactNode } from 'react'
import { DEV_USER, FIREBASE_AUTH, setAdapter } from '@/lib/auth/session'
import { devAdapter, restoreDevSession } from '@/lib/auth/dev-user'

// Puts the sign-in system beside the app: Firebase Authentication when Firebase is set up, else the local test user.
// Firebase loads in its own chunk and does not wrap the app, so the landing page shows at once.
const FirebaseAuth = lazy(() => import('@/lib/auth/firebase-auth'))

/** The same splash as index.html, while the session starts. */
export function Boot() {
  return (
    <div className="boot">
      <img src="/launch-logo.svg" alt="" />
      <span>mimo</span>
    </div>
  )
}

function DevAuth() {
  useEffect(() => {
    setAdapter(devAdapter())
    restoreDevSession()
  }, [])
  return null
}

export function AuthProvider({ children }: { children: ReactNode }) {
  return (
    <>
      {children}
      {FIREBASE_AUTH ? (
        <Suspense fallback={null}>
          <FirebaseAuth />
        </Suspense>
      ) : DEV_USER ? (
        <DevAuth />
      ) : null}
    </>
  )
}

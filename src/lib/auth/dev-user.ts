import { sessionStore, type AuthAdapter } from '@/lib/auth/session'

// A local test user for development, when no Firebase config is set.
// The id lives in this browser's localStorage. The server accepts it only from this machine,
// with MIMO_DEV_AUTH=1 (/Users/Shared/momo/.claude/worktrees/mimo-firebase/server/auth.ts).

const KEY = 'mimo.dev-user.v1'
const ON = 'mimo.dev-session'

function devId(create: boolean): string | undefined {
  try {
    const have = localStorage.getItem(KEY)
    if (have && /^[a-z0-9-]{8,64}$/.test(have)) return have
    if (!create) return undefined
    const id = crypto.randomUUID()
    localStorage.setItem(KEY, id)
    return id
  } catch {
    // No storage: the user lasts for this visit only.
    return create ? crypto.randomUUID() : undefined
  }
}

const signedIn = (id: string) => sessionStore.set({ status: 'signed-in', via: 'dev', note: undefined, user: { id: `dev:${id}`, name: 'Test user' } })

export function devAdapter(): AuthAdapter {
  return {
    via: 'dev',
    signIn: () => {
      const id = devId(true)!
      try {
        localStorage.setItem(ON, '1')
      } catch {
        // The session lasts for this visit only.
      }
      signedIn(id)
    },
    signOut: async () => {
      try {
        localStorage.removeItem(ON)
      } catch {
        // Nothing saved.
      }
      sessionStore.set({ status: 'signed-out', user: undefined, via: undefined })
    },
    token: async () => {
      const u = sessionStore.get().user
      return u ? u.id : undefined
    },
  }
}

/** Restores the test session from the last visit. */
export function restoreDevSession() {
  let on = false
  try {
    on = localStorage.getItem(ON) === '1'
  } catch {
    on = false
  }
  const id = on ? devId(false) : undefined
  if (id) signedIn(id)
  else sessionStore.set({ status: 'signed-out', user: undefined, via: undefined })
}

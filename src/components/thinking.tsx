import { ThinkingOrb, type OrbState } from 'thinking-orbs'
import { cn } from '@/lib/utils'

// momo's "busy" marks, from Thinking orbs (libraries.dev/orbs, npm thinking-orbs).
// The orb replaces the three bouncing dots. Each state is a different animation:
// - working: momo is answering.
// - searching: a slow agent call (history, stores, people like you).
// - listening: the mic is open.
//
// momo has no dark mode yet, so the libraries.dev effects are pinned to their
// light look. Their "auto" theme would follow the system setting instead.

export type { OrbState }

/** A small orb in a pill, on the top right of a momo avatar. */
export function ThinkingBadge({ state = 'working', className }: { state?: OrbState; className?: string }) {
  return (
    <span className={cn('absolute -right-1 top-2 flex items-center rounded-full border bg-card p-0.5 shadow-sm', className)}>
      <ThinkingOrb state={state} size={20} theme="light" aria-label="momo is thinking" />
    </span>
  )
}

/** An orb at text size, for a status line or a chat bubble. */
export function InlineOrb({ state = 'working', className }: { state?: OrbState; className?: string }) {
  return <ThinkingOrb state={state} size={20} theme="light" className={cn('inline-block shrink-0 align-middle', className)} aria-hidden />
}

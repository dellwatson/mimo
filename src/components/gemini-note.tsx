import { useEffect, useState } from 'react'
import { Sparkles, X } from 'lucide-react'
import { cn } from '@/lib/utils'

// A short note on the landing page: mimo runs its AI on the device when the browser has Gemini Nano
// (Chrome's built-in AI, the Prompt API). Elsewhere it uses Gemini in the cloud, which is slower.
// The note shows only when the on-device model is not ready, and the person can close it.
// It reads the browser only: no network call, no download.

type Need = 'chrome' | 'turn-on' | 'android'

const CLOSED_KEY = 'mimo.gemini-note.closed'
const HOW_URL = 'https://developer.chrome.com/docs/ai/get-started'

interface LanguageModelApi {
  availability?: () => Promise<string>
}

async function whatIsNeeded(): Promise<Need | undefined> {
  // The Android and iPhone apps bring their own on-device model.
  if ('__TAURI_INTERNALS__' in window) return undefined
  const lm = (globalThis as { LanguageModel?: LanguageModelApi }).LanguageModel
  if (lm?.availability) {
    try {
      if ((await lm.availability()) !== 'unavailable') return undefined
    } catch {
      // No answer: show the note.
    }
  }
  if (/Android/i.test(navigator.userAgent)) return 'android'
  const brands = (navigator as { userAgentData?: { brands?: { brand: string }[] } }).userAgentData?.brands ?? []
  return brands.some((b) => b.brand === 'Google Chrome') ? 'turn-on' : 'chrome'
}

const TEXT: Record<Need, string> = {
  chrome: 'mimo works best in Google Chrome with built-in Gemini AI.',
  'turn-on': 'Turn on Gemini Nano in Chrome: mimo then thinks on your device.',
  android: 'On Android, use Chrome on a phone with Gemini Nano, or the mimo app.',
}

function wasClosed() {
  try {
    return localStorage.getItem(CLOSED_KEY) === '1'
  } catch {
    return false
  }
}

/** One line, light or dark. Shows nothing when the device already has Gemini Nano. */
export function GeminiNote({ className, dark = false }: { className?: string; dark?: boolean }) {
  const [need, setNeed] = useState<Need>()
  const [closed, setClosed] = useState(wasClosed)

  useEffect(() => {
    if (closed) return
    let live = true
    void whatIsNeeded().then((n) => live && setNeed(n))
    return () => {
      live = false
    }
  }, [closed])

  if (closed || !need) return null
  const close = () => {
    setClosed(true)
    try {
      localStorage.setItem(CLOSED_KEY, '1')
    } catch {
      // Private mode: closed for this visit only.
    }
  }

  return (
    <div
      role="note"
      className={cn(
        'flex items-center gap-2 rounded-full py-1.5 pr-1.5 pl-3.5 text-xs shadow-sm backdrop-blur',
        dark ? 'bg-[#fbeee4]/90 text-[#2a0d1b]' : 'bg-white/80 text-[#0b1230]',
        className,
      )}
    >
      <Sparkles className="size-3.5 shrink-0 text-[#3b82f6]" />
      <span>
        {TEXT[need]}{' '}
        {need !== 'android' && (
          <a href={HOW_URL} target="_blank" rel="noopener" className="font-medium underline underline-offset-2">
            How
          </a>
        )}
      </span>
      <button type="button" onClick={close} aria-label="Close the note" className="grid size-6 shrink-0 place-items-center rounded-full opacity-60 hover:opacity-100">
        <X className="size-3.5" />
      </button>
    </div>
  )
}

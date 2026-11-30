import { useCallback, useEffect, useRef, useState } from 'react'
import { Camera, Lock, LockOpen, MessageCircle, Mic, ScanLine, Smile, Sparkles, Square, Video, Volume2, VolumeX } from 'lucide-react'
import { Link } from 'react-router'
import { VoiceBeam, useMicrophone } from 'voice-glow'
import { Chips } from '@/components/chips'
import { EvidenceChips } from '@/components/evidence'
import { InfoTip } from '@/components/info-tip'
import { Noted } from '@/components/noted'
import { TraceList } from '@/components/trace'
import { FullSheet } from '@/components/full-sheet'
import { Momo3D } from '@/components/momo-3d'
import { InlineOrb } from '@/components/thinking'
import { Button } from '@/components/ui/button'
import type { Message } from '@/lib/memory'
import { isLiveOn, openLive, useLive, useLiveOpen } from '@/lib/live/session'
import { liveDemoOn } from '@/lib/live/demo'
import { canListen, isMuted, setMuted } from '@/lib/speech'
import { useStore } from '@/lib/store'
import { cn } from '@/lib/utils'
import { mouthOpen } from '@/state/mascot'
import { HungryPanel } from '@/components/treats'
import { closeSheet, lastMomo, openSheet, uiStore, useMomo, useQuestion, useTalksLeft, wake } from '@/state/momo'
import { setLocked, startVoice, stopVoice, tapMic, useVoice, voiceStore } from '@/state/voice'

// Talking with momo. The loop itself is in src/state/voice.ts. Spoken answers
// are matched to the check-in chips on the device; anything else goes to the
// chat model. The chips stay on screen for anyone who would rather tap.
//
// Home shows this panel under a large momo. There the voice loop starts on the
// first tap of the mic, not on page load, and it pauses while a camera sheet
// is open on top.

function CameraMenu() {
  const [open, setOpen] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const close = (e: PointerEvent) => !box.current?.contains(e.target as Node) && setOpen(false)
    window.addEventListener('pointerdown', close)
    return () => window.removeEventListener('pointerdown', close)
  }, [open])
  const item = 'flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left text-sm hover:bg-accent disabled:opacity-50 disabled:hover:bg-transparent'
  return (
    <div ref={box} className="relative">
      <Button variant="outline" size="icon-lg" className="size-12 rounded-full" onClick={() => setOpen((o) => !o)} aria-label="Camera" aria-expanded={open}>
        <Camera />
      </Button>
      {open && (
        <div className="absolute bottom-14 right-0 z-10 w-60 rounded-2xl border bg-popover p-1.5 shadow-lg" role="menu">
          <button type="button" role="menuitem" className={item} onClick={() => (setOpen(false), openLive())}>
            <Video className="size-5 text-primary" />
            <span>
              <span className="block font-medium">{liveDemoOn() ? 'Live camera (demo clip)' : 'Live camera'}</span>
              <span className="block text-xs text-muted-foreground">Show me products while we talk</span>
            </span>
          </button>
          <button type="button" role="menuitem" className={item} onClick={() => (setOpen(false), openSheet('skin'))}>
            <Smile className="size-5 text-primary" />
            <span>
              <span className="block font-medium">Skin check</span>
              <span className="block text-xs text-muted-foreground">A selfie, compared with last time</span>
            </span>
          </button>
          <button type="button" role="menuitem" className={item} onClick={() => (setOpen(false), openSheet('scan'))}>
            <ScanLine className="size-5 text-primary" />
            <span>
              <span className="block font-medium">Scan a product</span>
              <span className="block text-xs text-muted-foreground">Will it suit you?</span>
            </span>
          </button>
          <button type="button" role="menuitem" className={item} disabled>
            <Sparkles className="size-5 text-primary" />
            <span>
              <span className="block font-medium">momo in AR</span>
              <span className="block text-xs text-muted-foreground">Coming in the mobile app</span>
            </span>
          </button>
        </div>
      )}
    </div>
  )
}

/** Long replies are clamped on Home; the full text is in the chat. */
const LONG = 120

/**
 * The voice glow behind the talk buttons (Voice, libraries.dev/voice, npm
 * voice-glow). While the user talks, Chromium gives it a second mic stream to
 * measure. Safari and the iOS app may stop speech recognition when a page opens
 * a second capture, so there the glow follows the words as they are heard.
 * While momo talks, it follows momo's mouth.
 */
const shareMic = typeof navigator !== 'undefined' && 'userAgentData' in navigator

/**
 * The glow's box: along the bottom of the panel, faded at the top and the sides
 * so no edge shows. A parent can let it run down past the panel with
 * --talk-glow-bleed (Home: down to the tab bar).
 */
const GLOW_BOX: React.CSSProperties = {
  position: 'absolute',
  insetInline: 0,
  bottom: 'calc(-1 * var(--talk-glow-bleed, 0px))',
  height: '12rem',
  pointerEvents: 'none',
  maskImage: 'linear-gradient(to right, transparent, #000 15%, #000 85%, transparent), linear-gradient(to top, #000 50%, transparent)',
  maskComposite: 'intersect',
  WebkitMaskComposite: 'source-in',
}

function useVoiceGlow() {
  const phase = useVoice((v) => v.phase)
  const partial = useVoice((v) => v.partial)
  const mic = useMicrophone({ constraints: {} })
  const micRef = useRef(mic)
  const heardAt = useRef(0)

  useEffect(() => {
    micRef.current = mic
  })

  useEffect(() => {
    if (partial) heardAt.current = performance.now()
  }, [partial])

  // The level meter has the mic only while momo listens.
  useEffect(() => {
    if (!shareMic) return
    const m = micRef.current
    // Denied once: speech recognition uses the same permission, so do not ask again.
    if (phase === 'listening') m.state !== 'denied' && m.state !== 'unsupported' && void m.start()
    else m.stop()
  }, [phase])

  const level = useCallback(() => {
    const p = voiceStore.get().phase
    if (p === 'speaking') return mouthOpen()
    if (p !== 'listening') return 0
    // A low glow while the mic is open, and a lift each time a new word is heard.
    const since = (performance.now() - heardAt.current) / 1000
    return 0.12 + 0.6 * Math.exp(-since * 4)
  }, [])

  return { stream: phase === 'listening' ? mic.stream : null, level }
}

/** momo beside the live camera on Home: turned toward it, looking at it. A constant, so the 3D pose is not rebuilt each render. */
const FACE_CAMERA_RIGHT = { turn: 0.32, lookX: 0.7, lookY: 0.15, tilt: 0.1 }
const FACE_CAMERA_UP = { lookX: 0.1, lookY: 0.85, tilt: 0.06 }

export function TalkPanel({ autoStart, size, paused, stage: isStage, className }: { autoStart?: boolean; size: number; paused?: boolean; /** Home: the live camera takes the centre and momo moves beside it. */ stage?: boolean; className?: string }) {
  const busy = useMomo((s) => s.busy)
  const mood = useMomo((s) => s.mood)
  const q = useQuestion()
  const phase = useVoice((v) => v.phase)
  const partial = useVoice((v) => v.partial)
  const caption = useVoice((v) => v.caption)
  const locked = useVoice((v) => v.locked)
  const said = useMomo(lastMomo)
  // momo's reply while the chat model still writes it. It is spoken once it is complete.
  const typing = useStore(uiStore, (u) => u.typing)
  const error = useVoice((v) => v.error)
  const [muted, setMute] = useState(isMuted)
  const [on, setOn] = useState(!!autoStart)
  const glow = useVoiceGlow()
  // The live camera has its own voice (Gemini Live): the browser voice loop waits while it is open.
  const liveOpen = useLiveOpen()
  const hungry = useTalksLeft() <= 0
  const live = useLive((s) => isLiveOn(s))
  const liveSays = useLive((s) => s.momoSays)
  const liveHeard = useLive((s) => s.heard)
  const liveTalking = useLive((s) => s.momoTalking)
  const since = useRef(uiStore.get().talkSince ?? new Date().toISOString())

  // Without the voice loop, momo still asks what is open, in writing.
  useEffect(() => {
    if (!autoStart) wake()
  }, [autoStart])

  useEffect(() => {
    if (!on || paused || liveOpen) return
    startVoice(since.current)
    return stopVoice
  }, [on, paused, liveOpen])

  const mic = () => (on ? tapMic() : setOn(true))
  const lock = () => {
    setOn(true)
    setLocked(!locked)
  }
  const line = (live && (liveSays || 'I can see you. Show me a product!')) || (busy && typing) || (on && caption) || said?.text || q?.text || 'Hi! How is your skin today?'
  const long = line.length > LONG
  // With the live camera open, momo shrinks; on a phone it also moves left, beside the camera window.
  // On Home the live camera takes the centre: momo stands beside it, smaller, turned toward it.
  const staged = !!isStage && liveOpen
  const wide = typeof window !== 'undefined' && window.matchMedia('(min-width: 768px)').matches
  const stage = staged ? (wide ? Math.min(size, 210) : Math.min(size, 120)) : liveOpen ? Math.round(size * 0.6) : q && !busy && q.chips.length > 6 ? Math.round(size * 0.65) : size

  // A product question takes the agent several seconds: say what it is doing.
  const [slow, setSlow] = useState(false)
  useEffect(() => {
    if (!busy) return setSlow(false)
    const t = setTimeout(() => setSlow(true), 2000)
    return () => clearTimeout(t)
  }, [busy])

  const status = live
    ? liveTalking
      ? 'momo is talking. Just talk to interrupt.'
      : 'Live: momo can see and hear you'
    : busy
      ? slow
      ? 'Checking your history and the stores…'
      : 'momo is thinking…'
    : phase === 'listening'
      ? locked
        ? 'Listening, mic stays open'
        : 'Listening…'
      : phase === 'speaking'
        ? 'Tap to skip'
        : canListen()
          ? 'Tap to talk'
          : 'Voice needs Chrome or Safari. Tap a chip or open the chat.'

  return (
    <div className={cn('relative flex flex-col', className)}>
      <div className="flex flex-1 flex-col items-center justify-center gap-3 text-center">
        <div
          className={cn(
            'relative',
            liveOpen && !staged && 'max-md:self-start',
            // Phone: in the mic's place under the camera, looking up at it (the live session listens by itself).
            // Computer: on the left of the camera, turned toward it.
            staged &&
              'fixed bottom-[calc(10rem+env(safe-area-inset-bottom))] left-1/2 z-30 -translate-x-1/2 md:bottom-auto md:left-[max(0.75rem,calc(50%-37rem))] md:top-[calc(50%-5rem)] md:translate-x-0',
          )}
        >
          {/* Many chips need the room: momo shrinks with a CSS scale, which does not rebuild the 3D model. */}
          <div className="transition-[width,height] duration-300" style={{ width: stage, height: stage }}>
            <div
              className={cn('origin-top-left rounded-full transition-[transform,box-shadow] duration-300', (phase === 'speaking' || (liveTalking && !staged)) && 'shadow-[0_0_0_12px_var(--color-accent)]')}
              style={{ transform: `scale(${stage / size})` }}
            >
              <Momo3D mood={mood} size={size} thinking={busy} paused={paused} pose={staged ? (wide ? FACE_CAMERA_RIGHT : FACE_CAMERA_UP) : undefined} />
            </div>
          </div>
          <Button
            variant="outline"
            size="icon"
            className={cn('absolute right-0 top-2 rounded-full bg-background/80 backdrop-blur', staged && 'hidden')}
            onClick={() => {
              setMuted(!muted)
              setMute(!muted)
            }}
            aria-label={muted ? 'Turn momo’s voice on' : 'Mute momo'}
            aria-pressed={!muted}
          >
            {muted ? <VolumeX /> : <Volume2 />}
          </Button>
        </div>
        {/* On the stage, momo's words and the person's words show under the camera instead. */}
        {!staged && (
          <>
            <p className={cn('max-w-md font-heading leading-snug', long ? 'line-clamp-3 text-xl' : 'text-2xl', liveOpen && 'max-md:max-w-[52%] max-md:self-start max-md:text-left max-md:text-lg')} aria-live="polite">
              {line}
            </p>
            {line === said?.text && <Sources m={said} more={long} />}
            <p className={cn('min-h-6 max-w-md text-base text-muted-foreground', (live ? liveHeard : partial) && 'italic text-foreground', liveOpen && 'max-md:max-w-[52%] max-md:self-start max-md:text-left max-md:text-sm')}>
              {live ? (liveHeard ? `“${liveHeard}”` : '') : partial ? `“${partial}”` : ''}
            </p>
          </>
        )}
        {error && <p className="text-sm text-rose-700">{error}</p>}
      </div>

      {/* The glow sits behind the buttons, so it never covers them or the status line. */}
      <VoiceBeam type="mobile" theme="light" stream={glow.stream} level={glow.level} active={on && !paused} style={GLOW_BOX} aria-hidden>
        <div className="size-full" />
      </VoiceBeam>
      <div className="relative z-10 space-y-3 pb-2">
        {hungry && <HungryPanel className="mx-auto max-w-md" />}
        {!hungry && q && !busy && !staged && <Chips key={q.key} q={q} className="justify-center" />}
        <div className={cn('flex items-center justify-center gap-5', hungry && 'hidden')}>
          <Button variant="outline" size="icon-lg" className="size-12 rounded-full" render={<Link to="/chat" />} nativeButton={false} aria-label="Chat and history">
            <MessageCircle />
          </Button>
          <button
            type="button"
            onClick={mic}
            disabled={live || busy || (!canListen() && phase !== 'speaking')}
            aria-label={phase === 'listening' ? 'Stop listening' : 'Talk to momo'}
            className={cn(
              'relative flex size-20 items-center justify-center rounded-full bg-primary text-primary-foreground shadow-lg transition-transform active:scale-95 disabled:opacity-40',
              staged && 'max-md:invisible',
              phase === 'listening' && 'bg-rose-500',
            )}
          >
            {phase === 'listening' && <span className="absolute inset-0 animate-ping rounded-full bg-rose-400/50" />}
            {phase === 'listening' ? <Square className="relative size-7" /> : <Mic className="relative size-8" />}
            {locked && (
              <span className="absolute -right-1 -top-1 flex size-6 items-center justify-center rounded-full border-2 border-background bg-foreground text-background">
                <Lock className="size-3" />
              </span>
            )}
          </button>
          <CameraMenu />
        </div>
        <div className="flex items-center justify-center gap-2 text-xs text-muted-foreground">
          {(busy || phase === 'listening') && <InlineOrb state={busy ? (slow ? 'searching' : 'working') : 'listening'} />}
          <span>{status}</span>
          {canListen() && !live && (
            <button
              type="button"
              onClick={lock}
              aria-pressed={locked}
              className={cn('flex items-center gap-1 rounded-full border px-2 py-0.5', locked ? 'border-foreground bg-foreground text-background' : 'hover:text-foreground')}
            >
              {locked ? <Lock className="size-3" /> : <LockOpen className="size-3" />}
              Keep mic open
            </button>
          )}
        </div>
      </div>
    </div>
  )
}

/** One small line under momo's words: what it noted, what it checked and where that comes from, in popovers. */
function Sources({ m, more }: { m: Message; more?: boolean }) {
  const { evidence, trace } = m
  const n = trace?.length || evidence?.length || 0
  const noted = m.noted?.length ?? 0
  if (!n && !more && !noted) return null
  return (
    <div className="-mt-1 flex items-center gap-3 text-xs text-muted-foreground">
      {!!noted && (
        <span className="inline-flex items-center gap-1">
          {`momo noted ${noted} thing${noted > 1 ? 's' : ''}`}
          <InfoTip label="What momo noted">
            <Noted m={m} />
          </InfoTip>
        </span>
      )}
      {!!n && (
        <span className="inline-flex items-center gap-1">
          {trace?.length ? `momo checked ${n} thing${n > 1 ? 's' : ''}` : `Based on ${n} source${n > 1 ? 's' : ''}`}
          <InfoTip label="Where this comes from">
            <EvidenceChips items={evidence} />
            <TraceList trace={trace} className="text-xs" />
          </InfoTip>
        </span>
      )}
      {more && (
        <Link to="/chat" className="font-medium text-primary hover:underline">
          Read all in chat
        </Link>
      )}
    </div>
  )
}

/** The voice check-in as a full-screen sheet, for flows that open it from another page. */
export function TalkSheet() {
  return (
    <FullSheet title="Talk with momo" onClose={closeSheet} className="flex flex-col">
      <TalkPanel autoStart size={200} className="flex-1" />
    </FullSheet>
  )
}

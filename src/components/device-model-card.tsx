import { Check, Download, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { acceptDownload, closeDeviceCard, declineDownload, deviceModelStore } from '@/lib/ai/device-model'
import { useStore } from '@/lib/store'

// Asks before the on-device model download starts, and shows its progress.
// The state and the rules are in /Users/Shared/momo/src/lib/ai/device-model.ts.

export function DeviceModelCard() {
  const { phase, fraction } = useStore(deviceModelStore, (s) => s)
  if (phase === 'hidden') return null

  if (phase === 'offer')
    return (
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-2xl border bg-card px-3.5 py-2.5 text-sm" role="group" aria-label="On-device answers">
        <div className="min-w-0 flex-1 basis-56">
          <p className="font-medium">Answer on this device?</p>
          <p className="text-xs text-muted-foreground">One large download (some GB). Then short chats stay on this device and work offline.</p>
        </div>
        <div className="flex gap-2">
          <Button type="button" size="sm" className="rounded-full" onClick={acceptDownload}>
            <Download /> Download
          </Button>
          <Button type="button" size="sm" variant="ghost" className="rounded-full" onClick={declineDownload}>
            Not now
          </Button>
        </div>
      </div>
    )

  if (phase === 'downloading') {
    const percent = fraction === undefined ? undefined : Math.round(fraction * 100)
    return (
      <div className="space-y-1.5 rounded-2xl border bg-card px-3.5 py-2.5 text-sm" role="status">
        <div className="flex justify-between gap-3">
          <p>Getting the on-device model</p>
          {percent !== undefined && <p className="tabular-nums text-muted-foreground">{percent}%</p>}
        </div>
        <div
          className="h-1.5 overflow-hidden rounded-full bg-muted"
          role="progressbar"
          aria-label="Download progress"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={percent}
        >
          {/* No number from the platform: a full bar that pulses. */}
          <div
            className={percent === undefined ? 'h-full w-full animate-pulse bg-primary/50' : 'h-full origin-left bg-primary transition-transform duration-300 ease-out'}
            style={percent === undefined ? undefined : { transform: `scaleX(${percent / 100})` }}
          />
        </div>
        <p className="text-xs text-muted-foreground">You can keep chatting. Answers come from the cloud until it ends.</p>
      </div>
    )
  }

  return (
    <div className="flex items-center gap-2 rounded-2xl border bg-card px-3.5 py-2 text-sm" role="status">
      {phase === 'ready' ? (
        <>
          <Check className="size-4 shrink-0 text-primary" aria-hidden />
          <p className="flex-1">On-device answers are ready.</p>
        </>
      ) : (
        <>
          <p className="flex-1">The download did not finish. Answers still come from the cloud.</p>
          <Button type="button" size="sm" variant="ghost" className="rounded-full" onClick={acceptDownload}>
            Try again
          </Button>
        </>
      )}
      <Button type="button" size="icon-sm" variant="ghost" className="rounded-full" onClick={closeDeviceCard} aria-label="Close">
        <X />
      </Button>
    </div>
  )
}

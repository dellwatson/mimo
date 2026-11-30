import { useState } from 'react'
import { toast } from 'sonner'
import { purchase } from '@/state/momo'

/** One purchase at a time, with one toast for the result. */
export function useBuy() {
  const [busy, setBusy] = useState<string>()
  async function buy(id: string, done: string): Promise<boolean> {
    if (busy) return false
    setBusy(id)
    const r = await purchase(id)
    setBusy(undefined)
    if (!r.ok) {
      toast.error(r.error)
      return false
    }
    toast.success(done)
    return true
  }
  return { busy, buy }
}

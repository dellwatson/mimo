// Demo mode for the live camera, for recording the demo video.
//
// Open the app with ?demo=live once: from then on, in this browser tab, "Live camera" plays a
// recorded clip instead of the camera. The clip's sound goes to momo as if it were the mic, and
// the detector and Gemini see its frames, so everything after that is the real live flow.
// ?demo=off turns it off again.
//
// The clip is /Users/Shared/momo/.claude/worktrees/mimo-firebase/public/demo/live-product-v1.mp4.
// It shows a real person, so it is not in git (see .gitignore). A new clip gets a new file name.

export const DEMO_VIDEO = '/demo/live-product-v1.mp4'

const KEY = 'mimo.liveDemo'

/** True when this tab plays the demo clip instead of the camera. */
export function liveDemoOn(): boolean {
  try {
    const want = new URLSearchParams(location.search).get('demo')
    if (want === 'live') sessionStorage.setItem(KEY, '1')
    else if (want === 'off') sessionStorage.removeItem(KEY)
    return sessionStorage.getItem(KEY) === '1'
  } catch {
    return false
  }
}

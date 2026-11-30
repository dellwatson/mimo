import { isTauri } from '@tauri-apps/api/core'
import { aiPlatform } from '@/lib/ai'

// Where this build runs. The iOS and Android apps are the web app inside Tauri (src-tauri/).
// They differ from the browser in two ways that the screens must know:
//   - sign-in: a web view cannot show Google's sign-in page, so the apps sign in natively;
//   - the front page: the landing page is the first-run onboarding, and ends at the sign-in screen.

/** true in the iOS and Android apps (and the Tauri desktop window). */
export const NATIVE = isTauri()

/** 'web', 'ios', 'android' or 'desktop'. */
export const PLATFORM = aiPlatform()

/** true in the iOS and Android apps. */
export const MOBILE_APP = PLATFORM === 'ios' || PLATFORM === 'android'

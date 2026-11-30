# mimo

mimo is an AI beauty companion. Its AI runs on your device when the device has a model, and in the cloud when it does not, through Firebase AI Logic hybrid inference. Built for the Firebase #BuildHybridAI 2026 hackathon.

## Try it

| Platform | Where | On-device model |
| --- | --- | --- |
| Web (Chrome) | https://mimo-firebase.up.railway.app | Gemini Nano, through the Chrome Prompt API |
| iOS | TestFlight: https://testflight.apple.com/join/hAEECakz | Apple Foundation Models |
| Android | APK file: [`artifacts/apk/mimo.apk`](artifacts/apk/) | Gemini Nano |

mimo keeps a personal record for each user, so you sign in first (Firebase Authentication). Select "Sign in", then "Continue with Google". Any Google account works, and its data stays apart from every other user. Chrome on a desktop computer gives on-device answers after the model download, which mimo asks for first. Every other browser gets cloud answers.

See [Hackathon entry](#hackathon-entry) for the Firebase products, the files that call them, and what was built during the submission period.

## Why we built mimo

### Beauty is the cash machine of retail

The global beauty industry is worth about $450 billion a year, and it grows about 5% a year to 2030 (McKinsey & Company, State of Beauty 2025). People do not buy skincare once. They buy it every month, for years, and they keep adding to it.

The reason is simple: almost everyone wants to look good and stay young for as long as possible, and they are willing to do a lot for it. For many women, skincare is not a luxury. It is a must: a long-term investment in themselves, often put before other needs.

And here is the fact: when we want to buy something expensive, we do a lot of research. We ask AI, we ask people, and we even ask a doctor if we can. All of that costs energy, time and more money. We made it simpler.

### But the investment runs blind

We can't trust beauty reviews anymore. Influencers are paid to praise products. "Holy grail, 10/10 #ad" tells you nothing. And most reviews are written on day one, before the product had time to work.

Nobody measures the result. People spend money on their skin for months, then cannot say if it worked. "I think my redness is better?" is a feeling, not a result. Memory is short, and the light in the bathroom mirror changes every day.

### So we built mimo

mimo is a beauty companion: a friend you can share your day with. It is a small blue cloud mascot. You interact in the simplest way: just open the camera, scan, and talk.

## What mimo does

mimo is an AI beauty companion with a mascot. You talk to it about your skincare: the products you use, how your skin feels, and what worked. mimo turns what you share into your own skin record, checks the products you name, and warns you when two products clash.

Honest reviews earn points, when the product is real. You spend them in the mimo store to feed the mascot, dress it up, or buy it a treat. Points never depend on what a review says.

This is a demo. Product lists and peer reviews are sample data, and the screens that show them say "sample".

## Contents

- [Try it](#try-it)
- [Why we built mimo](#why-we-built-mimo)
- [What mimo does](#what-mimo-does)
- [Folders](#folders)
- [Run](#run)
- [How it works](#how-it-works)
- [The agent](#the-agent)
- [Hackathon entry](#hackathon-entry)
- [Hybrid AI with Firebase AI Logic](#hybrid-ai-with-firebase-ai-logic)
- [Remote Config](#remote-config)
- [Cloud Firestore](#cloud-firestore)
- [Firebase setup](#firebase-setup)
- [Native apps with Tauri](#native-apps-with-tauri)
- [Points](#points)
- [Sign-in with Firebase Authentication](#sign-in-with-firebase-authentication)
- [Product check with Firecrawl](#product-check-with-firecrawl)
- [Voice with ElevenLabs](#voice-with-elevenlabs)
- [Database](#database)
- [Env files](#env-files)
- [Tests](#tests)
- [Cost](#cost)
- [Data and privacy](#data-and-privacy)

## Folders

| Folder | What it holds |
| --- | --- |
| `src/` | The web app (React, Vite). |
| `server/` | The API server (Hono): the agent turn, voice, product check, points, live camera relay, database. |
| `shared/` | Types and rules that the app and the server both use (shop, points, product match). |
| `public/` | Landing page media, logo. |
| `src-tauri/` | The iOS and Android apps (Tauri 2), and the plugin `momo-ai` that calls Firebase AI Logic for Swift and Kotlin. |
| `artifacts/apk/` | The Android test build. |
| `firestore.rules` | The Cloud Firestore security rules. |

## Run

One app port, one API port:

| What | Where |
| --- | --- |
| App | http://localhost:5175 |
| API | http://localhost:8788 (the app calls it through `/api`) |

1. Install the packages.
   ```bash
   npm install
   ```
2. Copy the env templates and fill them in. See [Env files](#env-files).
   ```bash
   cp .env.example .env
   ```
   ```bash
   cp .env.app.example .env.development.local
   ```
3. Start the app and the API together.
   ```bash
   npm run dev
   ```
4. Open http://localhost:5175 and sign in.

## How it works

- **Landing page first.** Signed out, the front page is the story landing page. After sign-in, the app opens.
- **Talk.** Tap the mic and tell mimo one answer or one story. mimo replies in its own voice and writes what it heard into your record: products you use, a review, how your skin is doing.
- **Live camera.** Show a product to the camera and talk. mimo sees the product, answers in its voice, and each exchange goes into the chat.
- **Shelf.** Your products. mimo watches them for clashes and says when and how a combination can still work. A product mimo does not know is looked up on the web (Firecrawl), and its ingredients are read, so the clash check covers it too.
- **Camera.** Scan a product label, or check your skin.
- **Explore.** Products ranked by reviews from people with your skin type.
- **mimo store.** Fur colors, accessories and eight treats, bought with points.
- **Food.** Each chat turn, spoken turn, live camera exchange and review eats one talk. mimo has 10 free talks a day. Treats add more talks (2 for a rice cracker, up to 22 for a party cake), and those carry over. When mimo is hungry, the snack panel replaces the chat input and the mic. Shelf warnings still show.

Your memory (stories, shelf, diary) stays in this browser, kept apart for each account. The server keeps a copy of what mimo heard (see [Database](#database)).

## The agent

Each message is one turn. A turn goes through these steps:

1. **Read.** TypeSafe Jev reads the message (`server/read.ts`) and labels it: the subject, the products, the feeling. It has a time budget; when it is late or has no key, the turn continues without it.
2. **Route.** The labels pick a lane (`server/route.ts`):
   - `routine`: mimo's code reads the answer from your records. No model call.
   - `advice`: mimo's code searches the catalog first, then one model call writes the reply.
   - `talk`: one model call. The model can use tools: `find_products`, `peer_reviews`, `check_shelf`, `my_history`, `read_link`.
3. **Reply.** The chat model writes the reply in one fixed shape (`server/chat/contract.ts`): the words, a mood, an optional question with answer chips, and the evidence it used.
4. **Record.** What mimo heard becomes records (`server/observe.ts`): products used, reviews, progress. New products go to your shelf. A review is offered to you before it is shared.

**Where the model runs.** The app runs the chat model itself with Firebase AI Logic (`src/lib/ai/`): Gemini on the device when the device has a model (Gemini Nano in Chrome, the Android on-device model), and Gemini in the cloud when it does not. The server then does steps 1, 2 and 4, and the app does step 3. When the app has no Firebase set up, the server runs the whole turn. It tries the model in `CHAT_PROVIDER` first, then every other model that has a key (OpenAI, Gemini, Claude), once each, with no retries. Only when all of them fail does mimo give a sample reply.

**Live camera.** The server relays the camera and the mic to a Gemini Live model through Firebase AI Logic (`server/live.ts`), with the App Check token of the app. A live stream cannot run on the device, so this part is always in the cloud. Live models answer only in audio, in Gemini's own voice. The app does not play that audio. It takes the text of each reply, speaks it in mimo's ElevenLabs voice sentence by sentence, and stops when you talk over it. Each exchange goes into the chat and through the same record step as a typed story. Limits per session, per user and per day are in `server/live-guard.ts`.

**Judgment rules.** mimo uses neutral words about skin and never judges how skin looks. A product clash is a warning with a plan that still works, not a "no". Every claim shows its source.

## Hackathon entry

Firebase #BuildHybridAI 2026. Platforms: Web (Chrome), iOS, Android.

### Firebase products in use

| Product | What mimo does with it | Code |
| --- | --- | --- |
| Firebase AI Logic | Hybrid inference for chat and for the photo scan. The live camera stream. | `src/lib/ai/web.ts`, `src/lib/chat-turn.ts`, `src/lib/scan-turn.ts`, `server/live.ts` |
| App Check | Protects every cloud request. reCAPTCHA Enterprise in production, a debug token in development. | `src/lib/firebase.ts` |
| Authentication | Google sign-in on the web and in the apps. The server checks the ID token. | `src/lib/auth/firebase-auth.tsx`, `server/auth.ts` |
| Cloud Firestore | The signed-in user's reviews and points, so they come back on a new device. | `src/lib/cloud-store.ts`, `firestore.rules` |
| Remote Config | The cloud model name and a mode override, changed with no new build. | `src/lib/ai/remote.ts` |

### Where Firebase AI Logic is called at runtime

- `src/lib/ai/web.ts`: `getAI`, `getGenerativeModel` with a hybrid `mode`, `generateContent` and `generateContentStream` from `firebase/ai`. This is the one place the web app calls a model.
- `src/lib/chat-turn.ts`: each chat reply goes through it.
- `src/lib/scan-turn.ts`: each product photo goes through it.
- `server/live.ts`: the live camera opens a Firebase AI Logic live session.
- `src/lib/ai/native.ts`: the iOS and Android apps call the Tauri plugin `momo-ai`.
- `src-tauri/plugins/momo-ai/ios/Sources/MomoAiPlugin.swift`: Firebase AI Logic for Swift. On the device: Apple Foundation Models. In the cloud: Gemini.
- `src-tauri/plugins/momo-ai/android/src/main/java/MomoAiPlugin.kt`: Firebase AI Logic for Kotlin. On the device: Gemini Nano. In the cloud: Gemini.

### What was built during the submission period

mimo existed before the hackathon as a prototype: the mascot, the chat screens, and a server that ran every model call with a secret key.

Built from 11 November to 30 November 2026:

- The hybrid AI layer (`src/lib/ai/`, `shared/ai.ts`, `shared/hybrid-turn.ts`): one API for on-device and cloud answers.
- The chat turn moved from the server to the app, with on-device first and three fallbacks.
- The consent card and progress bar for the Gemini Nano download.
- The photo scan on the device first, then in the cloud.
- The live camera through Firebase AI Logic.
- App Check, Firebase Authentication, Cloud Firestore and Remote Config.
- The product check with Firecrawl, the voice with ElevenLabs, and the landing page.

## Hybrid AI with Firebase AI Logic

The app runs the chat model itself, through Firebase AI Logic hybrid inference (`src/lib/ai/`, `shared/hybrid-turn.ts`).

| Where the answer runs | Model | When |
| --- | --- | --- |
| On the device | Gemini Nano, through the Chrome Prompt API | Chrome 139 or later on a desktop computer, after the model is downloaded |
| In the cloud | Gemini, through Firebase AI Logic (Gemini Developer API) | Every other browser, and long or advice turns |

- **Which turn goes where.** A story, a feeling or small talk is short, single-turn work on your own words: on the device first (`prefer_on_device`). An advice turn needs the catalog results: the cloud first (`prefer_in_cloud`). The rule is `modeForTurn` in `shared/hybrid-turn.ts`.
- **Photo scan.** A product photo goes to the on-device model first. When that model finds no product, one cloud request checks again. The result says "Read on this device" or "Read in the cloud" (`src/lib/scan-turn.ts`).
- **The download asks first.** Gemini Nano is a large download. The chat shows a card that asks, and then the progress (`src/components/device-model-card.tsx`). Nothing downloads without a click.
- **Private and free on the device.** An on-device answer makes no network request: your words do not leave the device, and the answer costs nothing.
- **Fallbacks, once each.** The on-device answer, then one cloud answer, then the server's own chat model. No timers and no retry loops.
- **App Check.** Cloud requests are protected by Firebase App Check (reCAPTCHA Enterprise on the web).
- **The answer says where it ran.** Each reply shows the model, the time, and "on device" or "in cloud".

## Remote Config

Two values can change in the Firebase console with no new build and no new deployment (`src/lib/ai/remote.ts`):

| Parameter | Use | Default |
| --- | --- | --- |
| `ai_cloud_model` | The Gemini model for cloud answers. | `gemini-3.5-flash-lite` |
| `ai_mode` | Empty, or `prefer_on_device`, `prefer_in_cloud`, `only_in_cloud`: it replaces the mode of every request. A request that must stay on the device is never changed. | empty |

The parameters do not have to exist in the console. The app fetches them at most one time for each hour of use, with the first AI request. A slow fetch does not delay the answer: after 2.5 seconds the defaults apply.

## Cloud Firestore

The browser talks to Firestore directly (`src/lib/cloud-store.ts`). The server has no part in it.

| Path | Holds |
| --- | --- |
| `users/{uid}` | handle, points, time of the last change |
| `users/{uid}/reviews/{id}` | one review: brand, name, rating, text, date, points, check status |

- **Rules.** A signed-in user reads and writes only their own documents, and field sizes are checked (`firestore.rules`).
- **Requests.** One write when a review is shared. One step of two reads after sign-in, only on a device that has no reviews yet. No realtime listener and no timer.

## Firebase setup

To run your own copy, make a Firebase project and do these steps in the Firebase console:

1. Add a web app. Put its config in `.env.development.local` (see [Env files](#env-files)).
2. AI Logic: enable the Gemini Developer API.
3. App Check: register the web app with a reCAPTCHA Enterprise site key, and list your domain on that key. For local work, add a debug token and set `VITE_FIREBASE_APPCHECK_DEBUG_TOKEN`.
4. Authentication: enable the Google provider. Add your domain to the authorized domains.
5. Firestore: create the default database in production mode. Publish the rules from `firestore.rules`.
6. Remote Config: optional. Add `ai_cloud_model` or `ai_mode` only when you want to change a default.

The server needs `FIREBASE_PROJECT_ID`, `FIREBASE_API_KEY` and `FIREBASE_APP_ID` in `.env`. These are public identifiers of the Firebase project, not secrets.

## Native apps with Tauri

The iOS and Android apps are the same web app inside a Tauri 2 shell (`src-tauri/`). A web view inside an app has no Chrome Prompt API, so the apps reach the on-device model through the plugin `momo-ai` (`src-tauri/plugins/momo-ai/`). The app code calls one API for all three platforms (`src/lib/ai/index.ts`).

| Platform | On the device | In the cloud | Plugin source |
| --- | --- | --- | --- |
| iOS | Apple Foundation Models | Gemini, through Firebase AI Logic for Swift | `ios/Sources/MomoAiPlugin.swift` |
| Android | Gemini Nano | Gemini, through Firebase AI Logic for Kotlin | `android/src/main/java/MomoAiPlugin.kt` |

**First run.** In the apps the landing page is the onboarding. "Get started", or the end of the story, opens the sign-in screen. On a phone browser the same "Get started" button shows (`src/pages/landing.tsx`). Screens tell the apps from the browser with `src/lib/platform.ts`.

**Sign-in in the apps.** Google does not allow its sign-in page inside a web view, so the plugin `momo-ai` signs in natively and gives the Google ID token to Firebase Authentication (`signInWithCredential`, in `src/lib/auth/firebase-auth.tsx`):

- iOS: the system sign-in sheet (`ASWebAuthenticationSession`, OAuth 2.0 with PKCE). It uses the iOS OAuth client (`CLIENT_ID`) in `GoogleService-Info.plist`.
- Android: Credential Manager. It uses the web OAuth client (`default_web_client_id`) from `google-services.json`. Firebase needs the SHA-1 of the signing key on the Android app.

**App Check in the apps.** Debug builds use the App Check debug provider: the app prints a debug token in the Xcode console or in Logcat, and you register it in the Firebase console. Release builds use App Attest (iOS) and Play Integrity (Android).

**API address.** The apps load the web app from the device, so they call the server by its full address. Set it before a build:

```bash
echo "VITE_API_BASE=https://mimo-firebase.up.railway.app" >> .env.production.local
```

Before a build, add the Firebase config file of each app from the Firebase console. They are not in this repository:

- iOS: `src-tauri/gen/apple/GoogleService-Info.plist`. A build step copies it into the app.
- Android: `src-tauri/firebase/google-services.json`. Copy it to `src-tauri/gen/android/app/` after `tauri android init`.

Both files are in `.gitignore`. They hold public project identifiers, not secrets, but they are kept out of the public repository. The Android signing keys (`*.keystore`, `*.jks`) are ignored too. A SHA-1 fingerprint is public: it goes into the Firebase console, not into a file.

Build steps:

1. Install Rust, Xcode (iOS) and Android Studio (Android). See the Tauri 2 prerequisites.
2. iOS: build and open the project.
   ```bash
   npm run tauri ios build
   ```
3. Android: the Android project is in `src-tauri/gen/android`. Install the Android SDK command-line tools, then the parts it needs (no emulator is needed):
   ```bash
   sdkmanager "platform-tools" "platforms;android-37.0" "build-tools;37.0.0" "ndk;27.3.13750724"
   ```
   Copy `google-services.json` to `src-tauri/gen/android/app/`. Then build one universal APK for 64-bit and 32-bit ARM phones:
   ```bash
   npm run tauri android build -- --apk --target aarch64 --target armv7
   ```
   The test APK is signed with the Android debug key of the build machine (`src-tauri/gen/android/app/build.gradle.kts`). Add that key's SHA-1 to the Android app in the Firebase console, or Google sign-in fails. The test APK uses the App Check debug provider (`src-tauri/gen/android/app/src/release/res/values/mimo.xml`), because an APK that is not from Google Play cannot pass Play Integrity.
4. Copy the APK to `artifacts/apk/mimo.apk`.

## Points

Points are kept with your memory, in this browser, for each account (`src/state/momo.ts`). A signed-in user's reviews and points total are also copied to [Cloud Firestore](#cloud-firestore).

- **Earn.** A review earns 20 points when the product is real: the server checks mimo's catalog first, then the web with Firecrawl. A story with skin or product news earns 10 points. Points never depend on the stars or the words.
- **Spend.** The mimo store sells fur colors, accessories and treats (`shared/shop.ts`).

## Sign-in with Firebase Authentication

Google only, in mimo's own dialog (`src/lib/auth/firebase-auth.tsx`). The app sends the Firebase ID token with each call. The server checks the token itself (`server/auth.ts`): the signature against Google's public keys, the issuer and the audience against the Firebase project id, and the expiry. It needs no service account and no secret.

The console settings are in [Firebase setup](#firebase-setup).

## Product check with Firecrawl

Firecrawl is a web search and page reading service. mimo uses it from the server only; the key never goes to the app.

- **Is the product real?** Before a review earns points, the server looks for the product in mimo's catalog. When it is not there, the server sends one Firecrawl search (`/v2/search`) for the brand and product name. A result page that names the product counts as proof. Results are cached for a day.
- **What is in it?** When a product mimo does not know joins your shelf, Firecrawl reads up to two ingredient pages (`/v2/scrape`, as markdown). The server finds the ingredient list (INCI), and maps it to actives (retinoids, AHA and BHA acids, niacinamide and more, in `shared/match.ts`). The shelf keeps the list, so the clash check covers the product and the app asks only once.
- **Privacy.** Only the brand and product name leave the server. Never your words or your name.
- **Limits.** 40 product lookups a day per user (`POST /api/products/lookup`).

Without a key, the web check is skipped and the review is marked "sample".

## Voice with ElevenLabs

- **One voice everywhere.** The landing page clips and every spoken reply in the app use the same ElevenLabs voice (`ELEVENLABS_VOICE_ID`), the same model (`eleven_multilingual_v2`) and the same voice settings. The server speaks with timestamps (`POST /api/voice/speak`), so the mascot's mouth follows the words. The app plays the audio through Web Audio.
- **Listening.** The browser's own speech recognition where it works (Chrome, Safari). Where it does not (Brave, for example), mimo records the turn and the server transcribes it with ElevenLabs Scribe (`POST /api/voice/listen`). The key needs the "Speech to Text" permission for that.
- **Live camera.** A Gemini Live model, through Firebase AI Logic, hears you and writes the reply; ElevenLabs speaks it in mimo's voice.
- **Limits.** Spoken lines are cached. Each user has a daily limit of characters and transcriptions, so one account cannot spend all the credits.

When the voice is not available, the app shows why on the screen. It does not switch to another voice in silence.

## Database

Optional. The hackathon deployment runs without it: there, reviews and points are in [Cloud Firestore](#cloud-firestore) and the memory is in the browser. With `DATABASE_URL` set, Postgres keeps what mimo hears, for each signed-in user:

- `turns`: one row per chat turn that heard something: your words, the reply, the products, feelings, facts and events.
- `observations`: one row per product used, review, or progress in that turn.

This is the data that mimo learns from over time: which products people use, how they feel about them, and what changed. Today the product facts come from Firecrawl; over time they come from this history.

The user is stored as a hash of the sign-in id, never the email.

One statement per turn, sent after the reply. Nothing runs when nobody talks: no timers, no polling, no retries.

## Env files

| File | For | Keys |
| --- | --- | --- |
| `.env` | server (secret) | `FIREBASE_PROJECT_ID`, `FIREBASE_API_KEY`, `FIREBASE_APP_ID`, `FIRECRAWL_API_KEY`, `ELEVENLABS_API_KEY`, `ELEVENLABS_VOICE_ID`, `GEMINI_API_KEY`, `DATABASE_URL`, fallback chat model keys, `TYPESAFE_API_KEY` |
| `.env.development.local` | app (public ids) | `VITE_FIREBASE_*` |

Templates with notes for each key: `.env.example` (server) and `.env.app.example` (app). A missing key turns its part off, and the app says so. Never commit `.env`.

## Tests

```bash
npm test
```

## Cost

- No timers and no polling. Each request makes a fixed, small number of calls.
- Postgres, when it is set: one write per chat turn that heard something.
- Firebase AI Logic: an on-device answer costs nothing. A cloud answer is one Gemini request.
- Firestore: one write per shared review, two reads after a sign-in on a new device.
- Remote Config: at most one fetch per hour of use.
- Firecrawl: 2 credits per new product search, plus 1 per ingredient page.
- ElevenLabs: characters for each spoken line (cached), and one transcription for each spoken turn when the browser cannot listen.
- Gemini Live: billed while a live session is open; sessions have time limits.

## Data and privacy

- Your memory stays in the browser. The server keeps what mimo heard under a hash of your sign-in id.
- A chat turn that runs on the device does not send your words to a model in the cloud.
- Reviews are anonymous to other users.
- mimo is a skincare companion, not medical advice.

## License

MIT. See [LICENSE](LICENSE).

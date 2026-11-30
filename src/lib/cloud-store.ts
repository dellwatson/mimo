import type { MyReview } from '@/lib/memory'
import { firebaseApp } from '@/lib/firebase'

// Cloud Firestore copy of the signed-in user's reviews and points, so they come back on a new device.
// The browser talks to Firestore directly. The mimo server (Railway) has no part in it.
//
//   users/{uid}                 { handle, points, updatedAt }
//   users/{uid}/reviews/{id}    one review
//
// The security rules let a user read and write only their own documents:
//   /Users/Shared/momo/.claude/worktrees/mimo-firebase/firestore.rules
//
// Round trips (firebase/firestore/lite: plain requests, no open connection, no realtime listener, no timer):
//   saveReview   1 write (one batch: the review and the points), after the user shares a review
//   loadCloud    1 step of 2 reads in parallel, one time after a sign-in on a device with no reviews yet
// An open page that does nothing makes no Firestore request.

const MAX_RESTORE = 50

type Lite = typeof import('firebase/firestore/lite')
let loading: Promise<{ fs: Lite; db: ReturnType<Lite['getFirestore']> }> | undefined

function load() {
  return (loading ??= (async () => {
    const [{ app }, fs] = await Promise.all([firebaseApp(), import('firebase/firestore/lite')])
    return { fs, db: fs.getFirestore(app) }
  })().catch((err) => {
    loading = undefined
    throw err
  }))
}

/** The fields of a review that go to Firestore. The product check result stays on the device, only its status goes. */
function reviewDoc(r: MyReview) {
  return {
    brand: r.brand.slice(0, 80),
    name: r.name.slice(0, 80),
    rating: r.rating,
    text: r.text.slice(0, 2000),
    at: r.at,
    points: r.points,
    ...(r.productId ? { productId: r.productId } : {}),
    ...(r.checked ? { status: r.checked.status } : {}),
  }
}

/** Saves one review and the user's points total in one write. */
export async function saveReview(userId: string, review: MyReview, account: { handle: string; points: number }): Promise<void> {
  const { fs, db } = await load()
  const batch = fs.writeBatch(db)
  batch.set(fs.doc(db, 'users', userId, 'reviews', review.id), reviewDoc(review))
  batch.set(fs.doc(db, 'users', userId), { handle: account.handle, points: account.points, updatedAt: fs.serverTimestamp() }, { merge: true })
  await batch.commit()
}

export interface CloudCopy {
  points?: number
  reviews: MyReview[]
}

/** Reads the user's points and their newest reviews. Undefined when the user has nothing in Firestore. */
export async function loadCloud(userId: string): Promise<CloudCopy | undefined> {
  const { fs, db } = await load()
  const [user, reviews] = await Promise.all([
    fs.getDoc(fs.doc(db, 'users', userId)),
    fs.getDocs(fs.query(fs.collection(db, 'users', userId, 'reviews'), fs.orderBy('at', 'desc'), fs.limit(MAX_RESTORE))),
  ])
  if (!user.exists() && reviews.empty) return undefined
  const points = user.data()?.points
  return {
    points: typeof points === 'number' ? points : undefined,
    reviews: reviews.docs.map((d) => {
      const v = d.data()
      const status = v.status as NonNullable<MyReview['checked']>['status'] | undefined
      return {
        id: d.id,
        brand: String(v.brand ?? ''),
        name: String(v.name ?? ''),
        rating: (Math.min(5, Math.max(1, Math.round(Number(v.rating) || 3))) as MyReview['rating']),
        text: String(v.text ?? ''),
        at: String(v.at ?? ''),
        points: Number(v.points) || 0,
        ...(v.productId ? { productId: String(v.productId) } : {}),
        // A check that was still running when it was saved is shown as kept.
        ...(status ? { checked: { status: status === 'checking' ? 'kept' : status } } : {}),
      }
    }),
  }
}

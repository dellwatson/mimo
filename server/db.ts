import { createHash } from 'node:crypto'
import postgres from 'postgres'
import type { ChatResult } from '../shared/types.ts'

// The server's record of what mimo heard: one row per chat turn, and one row per observation in it
// (a product used, a review, progress). Postgres on Railway (project momo, service Postgres),
// connection string in DATABASE_URL. The tables are made by scripts/db-migrate.ts.
//
// Cost: one statement per chat turn that heard something, sent after the reply, so no one waits on it.
// Nothing when idle: no timers, no polling, no retries (a failed write is logged and dropped).
// Identity: the user is stored as a hash of the sign-in id. Never the email.

const url = () => process.env.DATABASE_URL?.trim() || undefined

let client: postgres.Sql | null | undefined
function db(): postgres.Sql | null {
  if (client !== undefined) return client
  const u = url()
  client = u ? postgres(u, { max: 3, idle_timeout: 30, connect_timeout: 10, onnotice: () => {} }) : null
  return client
}

export const dbLive = () => !!url()

/** The stored id of a user: a hash of the sign-in id (Firebase user id, or dev:<id>). */
export const userKey = (id: string) => createHash('sha256').update(`mimo.user.v1|${id}`).digest('hex').slice(0, 32)

/** One observation, flat, as the observations table stores it. */
export function observationRows(result: ChatResult) {
  return result.extract.observations.map((o) => ({
    kind: o.kind,
    product_name: o.kind === 'progress' ? null : o.product.name,
    product_brand: o.kind === 'progress' ? null : (o.product.brand ?? null),
    product_id: o.kind === 'progress' ? null : (o.product.productId ?? null),
    change: o.kind === 'product_use' ? o.change : null,
    sentiment: o.kind === 'review' ? o.sentiment : null,
    quote: o.kind === 'review' ? o.quote : null,
    what: o.kind === 'progress' ? o.what : null,
    trend: o.kind === 'progress' ? o.trend : null,
  }))
}

/** True when the turn heard something worth keeping. Small talk writes nothing. */
export function heardSomething(result: ChatResult) {
  const x = result.extract
  return !!(x.observations.length || x.products.length || x.feelings.length || x.facts.length || x.events.length)
}

/** Saves one turn and its observations in one statement. One round trip. */
export async function saveTurn(a: { user: string; message?: string; result: ChatResult; path: 'hybrid' | 'server' }): Promise<void> {
  const sql = db()
  if (!sql || !heardSomething(a.result)) return
  const x = a.result.extract
  await sql`
    with t as (
      insert into turns (user_key, message, reply, lane, model, path, products, feelings, facts, events)
      values (${userKey(a.user)}, ${a.message?.slice(0, 2000) ?? null}, ${a.result.reply.slice(0, 4000)}, ${a.result.meta.lane}, ${a.result.meta.chat.model ?? null}, ${a.path},
        ${sql.json(x.products)}, ${sql.json(x.feelings)}, ${sql.json(x.facts)}, ${sql.json(x.events)})
      returning id, user_key
    )
    insert into observations (turn_id, user_key, kind, product_name, product_brand, product_id, change, sentiment, quote, what, trend)
    select t.id, t.user_key, o.kind, o.product_name, o.product_brand, o.product_id, o.change, o.sentiment, o.quote, o.what, o.trend
    from t, jsonb_to_recordset(${sql.json(observationRows(a.result))}) as o(kind text, product_name text, product_brand text, product_id text, change text, sentiment text, quote text, what text, trend text)
  `
}

/** Saves after the response is sent. A failure is logged once and dropped: the browser keeps its own copy. */
export function saveTurnLater(a: Parameters<typeof saveTurn>[0]) {
  void saveTurn(a).catch((err) => console.warn('[db] the turn was not saved:', (err as Error).message))
}

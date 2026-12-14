import {
  openDB,
  type DBSchema,
  type IDBPDatabase,
  type IDBPTransaction,
} from 'idb'
import type { CaptureItem } from '../shared/types'
import {
  parseLegacy,
  surfaces,
  type ImportCounts,
  type Surface,
} from './migrations/legacy'

interface State {
  paused: boolean
  generation: number
}
interface Metadata extends State {
  legacy?: ImportCounts
}
interface Schema extends DBSchema {
  settings: { key: 'capture'; value: Metadata }
  // Each bounded array preserves card order even when all observation times tie.
  history: { key: Surface; value: CaptureItem[] }
}

const limit = 200
const initial: Metadata = { paused: false, generation: 0 }
const emptyImport: ImportCounts = { imported: 0, skipped: 0, collisions: 0 }
let connection: Promise<IDBPDatabase<Schema>> | undefined

function database() {
  if (!connection) {
    connection = openDB<Schema>('recsaver-next', 1, {
      upgrade(db) {
        db.createObjectStore('settings')
        db.createObjectStore('history')
      },
      blocking(_current, _next, event) {
        ;(event.target as IDBDatabase).close()
        connection = undefined
      },
      terminated() {
        connection = undefined
      },
    }).catch((error) => {
      connection = undefined
      throw error
    })
  }
  return connection
}

type Write = IDBPTransaction<Schema, ['settings', 'history'], 'readwrite'>

// All mutations lock both stores. A delayed save cannot race a pause or clear.
// Inside an operation await only IDB requests so the transaction stays active.
async function write<T>(
  operation: (tx: Write, meta: Metadata) => Promise<T>,
): Promise<T> {
  const db = await database()
  const tx = db.transaction(['settings', 'history'], 'readwrite')
  try {
    const meta = (await tx.objectStore('settings').get('capture')) ?? {
      ...initial,
    }
    const result = await operation(tx, meta)
    await tx.done
    return result
  } catch (error) {
    try {
      tx.abort()
    } catch {
      /* IDB may have already aborted the transaction. */
    }
    await tx.done.catch(() => {})
    throw error
  }
}

function snapshot({ paused, generation }: State): State {
  return { paused, generation }
}

export async function state(): Promise<State> {
  const db = await database()
  return snapshot((await db.get('settings', 'capture')) ?? initial)
}

export async function list(): Promise<CaptureItem[]> {
  const db = await database()
  return (await db.getAll('history')).flat().sort(newestFirst)
}

function newestFirst(a: CaptureItem, b: CaptureItem) {
  return b.capturedAt - a.capturedAt
}

export async function save(
  items: CaptureItem[],
  generation: number,
): Promise<boolean> {
  return write(async (tx, meta) => {
    if (meta.paused || generation !== meta.generation) return false
    const history = tx.objectStore('history')
    for (const surface of surfaces) {
      const batch = items.filter((item) => item.surface === surface)
      if (!batch.length) continue
      const current = (await history.get(surface)) ?? []
      // Sort before deduplicating so a delayed observation cannot replace a newer one.
      const ordered = [...batch, ...current].sort(newestFirst)
      const unique = new Map<string, CaptureItem>()
      for (const item of ordered) {
        if (!unique.has(item.videoId)) unique.set(item.videoId, item)
        if (unique.size === limit) break
      }
      await history.put([...unique.values()], surface)
    }
    return true
  })
}

export async function setPaused(paused: boolean): Promise<State> {
  return write(async (tx, meta) => {
    if (meta.paused !== paused) {
      meta.paused = paused
      meta.generation++
      await tx.objectStore('settings').put(meta, 'capture')
    }
    return snapshot(meta)
  })
}

async function erase(videoId?: string): Promise<State> {
  return write(async (tx, meta) => {
    const history = tx.objectStore('history')
    if (videoId === undefined) {
      await history.clear()
    } else {
      for (const surface of surfaces) {
        const current = await history.get(surface)
        if (current?.some((item) => item.videoId === videoId)) {
          await history.put(
            current.filter((item) => item.videoId !== videoId),
            surface,
          )
        }
      }
    }
    meta.generation++
    // Fence a stale v1 snapshot even if the worker dies before removing its source.
    if (videoId === undefined || !meta.legacy) meta.legacy = emptyImport
    await tx.objectStore('settings').put(meta, 'capture')
    return snapshot(meta)
  })
}

export function clear() {
  return erase()
}

export function remove(videoId: string) {
  if (!videoId) throw new TypeError('A video ID is required')
  return erase(videoId)
}

export type MigrationResult = ImportCounts & {
  status: 'absent' | 'invalid' | 'imported' | 'already-imported'
}

/** Caller may discard v1 only after a successful import with zero skipped rows. */
export async function migrate(legacy: unknown): Promise<MigrationResult> {
  if (legacy === undefined) return { status: 'absent', ...emptyImport }
  const parsed = parseLegacy(legacy)
  if (!parsed) return { status: 'invalid', ...emptyImport }
  return write<MigrationResult>(async (tx, meta) => {
    if (meta.legacy) return { status: 'already-imported', ...meta.legacy }
    const counts = {
      imported: 0,
      skipped: parsed.skipped,
      collisions: parsed.collisions,
    }
    const history = tx.objectStore('history')
    for (const surface of surfaces) {
      const rows = (await history.get(surface)) ?? []
      const existing = new Set(rows.map((item) => item.videoId))
      for (const item of parsed.items) {
        if (item.surface !== surface) continue
        if (existing.has(item.videoId)) counts.collisions++
        else if (rows.length >= limit) counts.skipped++
        else {
          rows.push(item)
          counts.imported++
        }
      }
      await history.put(rows, surface)
      const saved = await history.get(surface)
      if (
        !saved ||
        saved.length !== rows.length ||
        saved.some((item, i) => item.videoId !== rows[i]?.videoId)
      ) {
        throw new Error('Legacy history verification failed')
      }
    }
    meta.legacy = counts
    await tx.objectStore('settings').put(meta, 'capture')
    return { status: 'imported', ...counts }
  })
}
export { withoutLegacyVideo } from './migrations/legacy'

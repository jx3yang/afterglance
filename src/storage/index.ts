import { parseBackup, parseWatched, type Backup } from './backup'
import {
  openDB,
  type DBSchema,
  type IDBPDatabase,
  type IDBPTransaction,
} from 'idb'
import type { CaptureItem, Watched } from '../shared/types'
import { parseViewport, maxMoments, type Moment } from './timeline'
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
type Retention = 200 | 500 | 1000
type Missed = { ids: string[]; clickedAt: number }
interface Metadata extends State {
  retention?: Retention
  missed?: Missed
  legacy?: ImportCounts
}
interface Schema extends DBSchema {
  settings: {
    key: 'capture' | 'timeline' | 'watched'
    value: Metadata | Moment[] | Watched[]
  }
  // Each bounded array preserves card order even when all observation times tie.
  history: { key: Surface; value: CaptureItem[] }
}

// Older databases have no retention field and retain their original cap.
function retention(meta: Metadata): Retention {
  return meta.retention === 500 || meta.retention === 1000
    ? meta.retention
    : 200
}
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
    const meta = metadata(await tx.objectStore('settings').get('capture'))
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

// Separate keys let v1 databases keep their existing stores. Content-side
// state checks and ordinary library reads never deserialize the timeline.
function metadata(
  value: Metadata | Moment[] | Watched[] | undefined,
): Metadata {
  if (Array.isArray(value)) throw new Error('Invalid capture metadata')
  return value ?? { ...initial }
}

function moments(value: Schema['settings']['value'] | undefined): Moment[] {
  return Array.isArray(value) ? (value as Moment[]) : []
}

function watchedRows(
  value: Schema['settings']['value'] | undefined,
): Watched[] {
  return Array.isArray(value) ? (value as Watched[]) : []
}

export async function watched() {
  return watchedRows(await (await database()).get('settings', 'watched'))
}

export function saveWatched(input: Watched, generation: number) {
  const item = parseWatched(input)
  return write(async (tx, meta) => {
    if (meta.paused || generation !== meta.generation) return false
    const store = tx.objectStore('settings')
    const rows = watchedRows(await store.get('watched'))
    if (
      rows.some(
        (r) => r.videoId === item.videoId && r.capturedAt >= item.capturedAt,
      )
    )
      return false
    await store.put(
      [item, ...rows.filter((r) => r.videoId !== item.videoId)]
        .sort(newestFirst)
        .slice(0, retention(meta)),
      'watched',
    )
    return true
  })
}

export function eraseWatched(id?: string) {
  return write(async (tx, meta) => {
    const store = tx.objectStore('settings')
    if (id)
      await store.put(
        watchedRows(await store.get('watched')).filter((r) => r.videoId !== id),
        'watched',
      )
    else await store.delete('watched')
    meta.generation++
    await store.put(meta, 'capture')
  })
}

export async function timeline() {
  return moments(await (await database()).get('settings', 'timeline'))
}

export async function saveViewport(value: unknown, generation: number) {
  const frame = parseViewport(value)
  return write(async (tx, meta) => {
    if (meta.paused || meta.generation !== generation) return false
    const cards = (await tx.objectStore('history').get(frame.surface)) ?? []
    const saved = new Set(cards.map((card) => card.videoId))
    frame.ids = frame.ids.filter((id) => saved.has(id))
    if (!frame.ids.length) return false
    const settings = tx.objectStore('settings')
    const previous = moments(await settings.get('timeline'))
    const last = previous.find((m) => m.surface === frame.surface)
    if (
      last &&
      Math.abs(last.at - frame.at) < 5000 &&
      last.ids.length === frame.ids.length &&
      last.ids.every((id, i) => id === frame.ids[i])
    )
      return false
    const next = [{ ...frame, id: crypto.randomUUID() }, ...previous]
      .sort((a, b) => b.at - a.at)
      .slice(0, maxMoments)
    await settings.put(next, 'timeline')
    return true
  })
}

// Only retain references to cards that still exist on the original surface.
// Re-saving a previously removed video must never restore an earlier moment.
async function pruneMoments(
  tx: Write,
  surface: Surface,
  keep: (id: string) => boolean,
) {
  const settings = tx.objectStore('settings')
  const frames = moments(await settings.get('timeline'))
  let changed = false
  for (const frame of frames) {
    if (frame.surface !== surface) continue
    const next = frame.ids.filter(keep)
    if (next.length !== frame.ids.length) changed = true
    frame.ids = next
  }
  if (changed)
    await settings.put(
      frames.filter((frame) => frame.ids.length),
      'timeline',
    )
}

export async function clearTimeline() {
  return write(async (tx, meta) => {
    meta.generation++
    const settings = tx.objectStore('settings')
    await settings.delete('timeline')
    await settings.put(meta, 'capture')
  })
}

function snapshot({ paused, generation }: State): State {
  return { paused, generation }
}

export async function state(): Promise<State> {
  const db = await database()
  return snapshot(metadata(await db.get('settings', 'capture')))
}

// Read both stores in a single snapshot for the extension UI. The capture
// script only receives state(), never saved IDs or preferences.
export async function library() {
  const db = await database()
  const tx = db.transaction(['settings', 'history'])
  const [settings, rows] = await Promise.all([
    tx.objectStore('settings').get('capture'),
    tx.objectStore('history').getAll(),
    tx.done,
  ])
  const meta = metadata(settings)
  const items = rows.flat().sort(newestFirst)
  let missed: Missed | undefined
  if (meta.missed) {
    const saved = new Set(items.map((item) => item.videoId))
    missed = {
      ...meta.missed,
      ids: meta.missed.ids.filter((id) => saved.has(id)),
    }
  }
  return { items, ...snapshot(meta), retention: retention(meta), missed }
}

export async function list(): Promise<CaptureItem[]> {
  return (await library()).items
}

export async function saveMissed(
  ids: unknown,
  clickedAt: unknown,
  generation: number,
): Promise<boolean> {
  if (
    !Array.isArray(ids) ||
    ids.length > 50 ||
    !ids.every((id) => typeof id === 'string' && /^[\w-]{11}$/.test(id)) ||
    new Set(ids).size !== ids.length ||
    typeof clickedAt !== 'number' ||
    !Number.isSafeInteger(clickedAt) ||
    clickedAt <= 0 ||
    clickedAt > Date.now() + 60000
  )
    throw new TypeError('Invalid navigation snapshot')
  const next = { ids: [...ids], clickedAt }
  return write(async (tx, meta) => {
    if (
      meta.paused ||
      generation !== meta.generation ||
      (meta.missed &&
        (clickedAt < meta.missed.clickedAt ||
          (clickedAt === meta.missed.clickedAt &&
            next.ids.length < meta.missed.ids.length)))
    )
      return false
    // An empty selection supersedes the previous click too. The same click
    // may receive updated IDs until the outgoing view disappears.
    meta.missed = next
    await tx.objectStore('settings').put(meta, 'capture')
    return true
  })
}

// Keep a reference when another surface still holds the video. Drop only
// evicted IDs because capture messages for a new click can still be in flight.
async function pruneMissed(tx: Write, meta: Metadata, evicted: Set<string>) {
  const missed = meta.missed
  if (!evicted.size || !missed?.ids.some((id) => evicted.has(id))) return false
  const rows = await tx.objectStore('history').getAll()
  for (const row of rows.flat()) evicted.delete(row.videoId)
  missed.ids = missed.ids.filter((id) => !evicted.has(id))
  return true
}

export async function setRetention(value: unknown, confirmed = false) {
  if (value !== 200 && value !== 500 && value !== 1000)
    throw new TypeError('Invalid history limit')
  return write(async (tx, meta) => {
    const previous = retention(meta)
    if (value === previous) return
    if (value < previous) {
      if (confirmed !== true) throw new Error('Confirm history reduction')
      const history = tx.objectStore('history')
      const evicted = new Set<string>()
      for (const surface of surfaces) {
        const rows = await history.get(surface)
        if (!rows || rows.length <= value) continue
        for (const item of rows.slice(value)) evicted.add(item.videoId)
        const retained = rows.slice(0, value)
        const ids = new Set(retained.map((item) => item.videoId))
        await pruneMoments(tx, surface, (id) => ids.has(id))
        await history.put(retained, surface)
      }
      const store = tx.objectStore('settings')
      await store.put(
        watchedRows(await store.get('watched')).slice(0, value),
        'watched',
      )
      await pruneMissed(tx, meta, evicted)
      meta.generation++
    }
    meta.retention = value
    await tx.objectStore('settings').put(meta, 'capture')
  })
}

function newestFirst(a: Watched, b: Watched) {
  return b.capturedAt - a.capturedAt
}

export async function save(
  items: CaptureItem[],
  generation: number,
): Promise<boolean> {
  return write(async (tx, meta) => {
    if (meta.paused || generation !== meta.generation) return false
    const limit = retention(meta)
    const evicted = new Set<string>()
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
      if (
        unique.size === limit &&
        current.some((item) => !unique.has(item.videoId))
      )
        await pruneMoments(tx, surface, (id) => unique.has(id))
      if (meta.missed && unique.size === limit) {
        for (const item of current) {
          if (!unique.has(item.videoId)) evicted.add(item.videoId)
        }
      }
      await history.put([...unique.values()], surface)
    }
    if (await pruneMissed(tx, meta, evicted))
      await tx.objectStore('settings').put(meta, 'capture')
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
      await tx.objectStore('settings').delete('watched')
      await tx.objectStore('settings').delete('timeline')
      delete meta.missed
    } else {
      if (meta.missed)
        meta.missed.ids = meta.missed.ids.filter((id) => id !== videoId)
      for (const surface of surfaces) {
        const current = await history.get(surface)
        if (current?.some((item) => item.videoId === videoId)) {
          await pruneMoments(tx, surface, (id) => id !== videoId)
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
    const limit = retention(meta)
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

// Capture history and all references in one consistent read.
export async function exportHistory(): Promise<Backup> {
  const db = await database()
  const tx = db.transaction(['settings', 'history'])
  const [settings, rows, frames, plays] = await Promise.all([
    tx.objectStore('settings').get('capture'),
    tx.objectStore('history').getAll(),
    tx.objectStore('settings').get('timeline'),
    tx.objectStore('settings').get('watched'),
    tx.done,
  ])
  const meta = metadata(settings)
  const items = rows.flat()
  const ids = new Set(items.map((item) => item.videoId))
  const missed = meta.missed
  return parseBackup({
    format: 'afterglance-history',
    version: 1,
    savedAt: Date.now(),
    retention: retention(meta),
    items,
    moments: moments(frames),
    watched: watchedRows(plays),
    missed: missed && {
      clickedAt: missed.clickedAt,
      ids: missed.ids.filter((id) => ids.has(id)),
    },
  })
}

export async function restoreHistory(input: unknown) {
  const backup = parseBackup(input)
  return write(async (tx, meta) => {
    // Keep every current row. A full surface skips excess backup entries.
    const limit = Math.max(retention(meta), backup.retention) as Retention
    const history = tx.objectStore('history')
    let added = 0
    const retained = new Set<string>()
    for (const surface of surfaces) {
      const rows = (await history.get(surface)) ?? []
      const ids = new Set(rows.map((row) => row.videoId))
      for (const item of backup.items
        .filter((i) => i.surface === surface)
        .sort(newestFirst)) {
        if (rows.length >= limit) break
        if (ids.has(item.videoId)) continue
        ids.add(item.videoId)
        rows.push(item)
        added++
      }
      for (const id of ids) retained.add(surface + '/' + id)
      await history.put(rows.sort(newestFirst), surface)
    }
    const settings = tx.objectStore('settings')
    if (backup.watched?.length) {
      const rows = watchedRows(await settings.get('watched'))
      const ids = new Set(rows.map((row) => row.videoId))
      for (const row of backup.watched.sort(newestFirst)) {
        if (rows.length >= limit) break
        if (!ids.has(row.videoId)) {
          rows.push(row)
          added++
        }
      }
      await settings.put(rows.sort(newestFirst), 'watched')
    }
    const frames = moments(await settings.get('timeline'))
    const existing = new Set(frames.map((frame) => frame.id))
    const before = frames.length
    for (const frame of backup.moments.sort((a, b) => b.at - a.at)) {
      if (frames.length >= maxMoments) break
      if (existing.has(frame.id)) continue
      const ids = frame.ids.filter((id) =>
        retained.has(frame.surface + '/' + id),
      )
      if (ids.length) frames.push({ ...frame, ids })
    }
    if (
      backup.missed &&
      (!meta.missed || backup.missed.clickedAt > meta.missed.clickedAt)
    ) {
      meta.missed = {
        clickedAt: backup.missed.clickedAt,
        ids: backup.missed.ids.filter((id) =>
          surfaces.some((s) => retained.has(s + '/' + id)),
        ),
      }
    }
    meta.retention = limit
    meta.generation++
    await settings.put(
      frames.sort((a, b) => b.at - a.at),
      'timeline',
    )
    await settings.put(meta, 'capture')
    return { added, moments: frames.length - before }
  })
}

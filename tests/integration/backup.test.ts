import 'fake-indexeddb/auto'
import { IDBFactory } from 'fake-indexeddb'
import { beforeEach, afterEach, expect, it, vi } from 'vitest'
import { parseBackup } from '../../src/storage/backup'

let db: typeof import('../../src/storage')
const card = (n: number) => ({
  videoId: String(n).padStart(11, '0'),
  title: 'Saved ' + n,
  channel: 'Scenic',
  surface: 'home' as const,
  capturedAt: n,
})
beforeEach(async () => {
  vi.stubGlobal('indexedDB', new IDBFactory())
  vi.resetModules()
  db = await import('../../src/storage')
})
afterEach(() => vi.unstubAllGlobals())

it('round trips multiple surfaces, original card order, legacy times, missed and retention without restoring settings', async () => {
  const first = { ...card(1), isShort: true }
  const second = card(2)
  await db.setRetention(500)
  await db.save(
    [
      { ...first, extra: 'private' },
      second,
      { ...second, surface: 'sidebar', capturedAt: 0 },
    ] as (typeof first)[],
    0,
  )
  await db.saveMissed([first.videoId, card(5).videoId], 10, 0)
  await db.saveViewport(
    { surface: 'home', ids: [second.videoId, first.videoId], at: 100 },
    0,
  )
  const snapshot = await db.exportHistory()
  expect(JSON.stringify(snapshot)).not.toContain('private')
  expect(snapshot.missed?.ids).toEqual([first.videoId])
  const expected = [
    second,
    first,
    { ...second, surface: 'sidebar', capturedAt: 0 },
  ]
  await db.clear()
  await db.setRetention(200, true)
  await db.setPaused(true)
  const before = await db.state()
  expect(await db.restoreHistory(snapshot)).toEqual({ added: 3, moments: 1 })
  expect(await db.library()).toMatchObject({
    items: expected,
    paused: true,
    retention: 500,
    missed: snapshot.missed,
    generation: before.generation + 1,
  })
  expect(await db.timeline()).toEqual(snapshot.moments)
  expect(await db.restoreHistory(snapshot)).toEqual({ added: 0, moments: 0 })
})

it('protects existing cards at capacity and removes dangling references', async () => {
  const base = await db.exportHistory()
  await db.save(
    Array.from({ length: 199 }, (_, i) => card(i + 1)),
    0,
  )
  const ids = [card(201).videoId, card(200).videoId]
  const backup = {
    ...base,
    items: [{ ...card(1), title: 'duplicate' }, card(200), card(201)],
    missed: { ids, clickedAt: 5 },
    moments: [{ surface: 'home', id: crypto.randomUUID(), at: 3, ids }],
  }
  expect(await db.restoreHistory(backup)).toEqual({ added: 1, moments: 1 })
  const restored = await db.library()
  expect(restored.items).toHaveLength(200)
  expect(restored.items.at(-1)).toEqual(card(1))
  expect(restored.missed?.ids).toEqual(ids.slice(0, 1))
  expect((await db.timeline())[0].ids).toEqual(ids.slice(0, 1))
  expect(await db.save([card(999)], 0)).toBe(false)
})

it('rejects malformed files atomically and strips unrecognized fields', async () => {
  await db.save([card(1)], 0)
  const file = await db.exportHistory()
  const current = await db.library()
  for (const invalid of [
    { version: 2 },
    { format: 'other' },
    { retention: 9999 },
    { items: [card(1), card(1)] },
    { items: [card(2), { ...card(3), videoId: 'bad' }] },
    { items: [{ ...card(1), surface: 'other' }] },
    { items: [{ ...card(1), title: 'x'.repeat(1025) }] },
    { missed: { clickedAt: 10, ids: [card(2).videoId] } },
    {
      moments: [
        {
          id: crypto.randomUUID(),
          surface: 'sidebar',
          at: 5,
          ids: [card(1).videoId],
        },
      ],
    },
  ])
    await expect(db.restoreHistory({ ...file, ...invalid })).rejects.toThrow()
  expect(await db.library()).toEqual(current)
  expect(
    parseBackup({
      ...file,
      account: 'unknown',
      items: [{ ...card(1), url: 'unknown' }],
    }),
  ).toEqual(file)
})

it('keeps watched playback independent, deduplicated and fenced across deletion and restore', async () => {
  const row = card(1)
  const play = {
    videoId: row.videoId,
    title: row.title,
    channel: '',
    capturedAt: 1,
    isShort: true,
  }
  await db.save([row], 0)
  await db.saveWatched(play, 0)
  await db.saveWatched({ ...play, capturedAt: 2 }, 0)
  const snapshot = await db.exportHistory()
  expect(snapshot.watched).toEqual([{ ...play, capturedAt: 2 }])
  await db.eraseWatched(row.videoId)
  expect(await db.list()).toEqual([row])
  expect(await db.saveWatched(play, 0)).toBe(false)
  await db.restoreHistory(snapshot)
  expect(await db.watched()).toEqual(snapshot.watched)
  await db.clear()
  expect(await db.watched()).toEqual([])
  const state = await db.setPaused(true)
  expect(await db.saveWatched(play, state.generation)).toBe(false)
})

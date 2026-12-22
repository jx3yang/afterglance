import 'fake-indexeddb/auto'
import { IDBFactory } from 'fake-indexeddb'
import { beforeEach, afterEach, expect, it, vi } from 'vitest'
import type { CaptureItem } from '../../src/shared/types'
import { maxMoments, maxVisible } from '../../src/storage/timeline'

let db: typeof import('../../src/storage')
beforeEach(async () => {
  vi.stubGlobal('indexedDB', new IDBFactory())
  vi.resetModules()
  db = await import('../../src/storage')
})
afterEach(() => vi.unstubAllGlobals())

const id = (i: number) => String(i).padStart(11, '0')
const card = (
  n: number,
  surface: CaptureItem['surface'] = 'home',
): CaptureItem => ({
  videoId: id(n),
  capturedAt: n,
  title: 'Story ' + n,
  channel: 'Channel',
  surface,
})
const frame = (at: number, ...ids: number[]) => ({
  surface: 'home',
  at,
  ids: ids.map(id),
})

it('keeps real surface order and chronology across restarts without storing a second copy of titles', async () => {
  await db.save([card(1), card(2), card(3, 'sidebar')], 0)
  expect(
    await db.saveViewport({ ...frame(50, 2, 1, 3), url: 'ignored' }, 0),
  ).toBe(true)
  expect(await db.saveViewport(frame(51, 2, 1), 0)).toBe(false)
  expect(await db.saveViewport(frame(20, 1), 0)).toBe(true)
  expect(await db.saveViewport(frame(60, 1, 2), 0)).toBe(true)
  vi.resetModules()
  db = await import('../../src/storage')
  expect(await db.timeline()).toEqual(
    [frame(60, 1, 2), frame(50, 2, 1), frame(20, 1)].map((f) => ({
      ...f,
      id: expect.any(String),
    })),
  )
  expect(await db.library()).not.toHaveProperty('timeline')
})

it('bounds frame count, validates inputs and ignores references outside history', async () => {
  await db.save([card(1), card(2)], 0)
  expect(await db.saveViewport(frame(2, 80), 0)).toBe(false)
  for (const value of [
    null,
    frame(0, 1),
    frame(Date.now() + 70000, 1),
    frame(4),
    frame(2, 1, 1),
    frame(3, ...Array.from({ length: maxVisible + 1 }, (_, i) => i)),
    { ...frame(9, 1), surface: 'feed' },
    { ...frame(10), ids: ['bad'] },
  ]) {
    await expect(db.saveViewport(value, 0)).rejects.toThrow('Invalid')
  }
  for (let i = 1; i <= maxMoments + 1; i++)
    await db.saveViewport(frame(i, (i % 2) + 1), 0)
  const moments = await db.timeline()
  expect(moments).toHaveLength(maxMoments)
  expect(moments.at(-1)?.at).toBe(2)
})

it('prunes by surface on eviction and shrinking, and does not restore deleted moments on recapture', async () => {
  await db.setRetention(500)
  await db.save(
    [...Array.from({ length: 201 }, (_, i) => card(i + 1)), card(1, 'sidebar')],
    0,
  )
  await db.saveViewport(frame(50, 1, 2), 0)
  await db.saveViewport({ ...frame(45, 1), surface: 'sidebar' }, 0)
  await db.setRetention(200, true)
  expect((await db.timeline()).map((m) => m.ids)).toEqual([[id(2)], [id(1)]])
  await db.save([card(202)], 1)
  expect((await db.timeline()).map((m) => m.ids)).toEqual([[id(1)]])
  await db.remove(id(1))
  await db.save([card(1, 'sidebar')], 2)
  expect(await db.timeline()).toEqual([])
})

it('fences in-flight snapshots on pause and both types of clear', async () => {
  await db.save([card(1)], 0)
  await db.saveViewport(frame(20, 1), 0)
  await db.setPaused(true)
  expect(await db.saveViewport(frame(30, 1), 1)).toBe(false)
  await db.setPaused(false)
  await db.clearTimeline()
  expect(await db.saveViewport(frame(31, 1), 2)).toBe(false)
  expect(await db.timeline()).toEqual([])
  expect(await db.list()).toEqual([card(1)])
  await db.saveViewport(frame(40, 1), 3)
  await db.clear()
  expect(await db.timeline()).toEqual([])
  expect(await db.list()).toEqual([])
})

it('allows viewport writes from YouTube and reserves timeline reads and deletion for the UI', async () => {
  const extension = 'a'.repeat(32)
  const sender = (origin: string) => ({
    id: extension,
    origin,
    url: origin + '/library.html',
    frameId: 0,
  })
  const ui = sender('chrome-extension://' + extension)
  const capture = sender('https://www.youtube.com')
  const addListener = vi.fn()
  vi.stubGlobal('chrome', {
    runtime: {
      id: extension,
      onMessage: { addListener },
      onStartup: { addListener: vi.fn() },
      sendMessage: vi.fn().mockResolvedValue(undefined),
    },
    tabs: { query: async () => [] },
    storage: { local: { get: async () => ({}) } },
  })
  await import('../../src/worker')
  const handler = addListener.mock.calls[0][0]
  const send = (who: object, type: string) =>
    new Promise((resolve) =>
      handler({ type, generation: 0, frame: frame(10, 1) }, who, resolve),
    )
  await db.save([card(1)], 0)
  expect(await send(capture, 'viewport')).toEqual({ value: true })
  for (const type of ['timeline', 'clearTimeline'])
    expect(await send(capture, type)).toEqual({ error: expect.any(String) })
  expect(await send(ui, 'timeline')).toMatchObject({ value: [frame(10, 1)] })
  await send(ui, 'clearTimeline')
  expect(await send(ui, 'timeline')).toEqual({ value: [] })
})

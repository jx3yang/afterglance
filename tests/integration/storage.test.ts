import 'fake-indexeddb/auto'
import { IDBFactory } from 'fake-indexeddb'
import { beforeEach, expect, it, vi } from 'vitest'
import type { CaptureItem } from '../../src/shared/types'

let store: typeof import('../../src/storage')

async function restart() {
  vi.resetModules()
  store = await import('../../src/storage')
}

beforeEach(async () => {
  vi.restoreAllMocks()
  vi.stubGlobal('indexedDB', new IDBFactory())
  await restart()
})

function card(
  n: number,
  surface: CaptureItem['surface'] = 'home',
  capturedAt = n,
): CaptureItem {
  return {
    videoId: String(n).padStart(11, '0'),
    title: 'Title ' + n,
    channel: 'Studio',
    surface,
    capturedAt,
  }
}

function old(n: number) {
  return {
    videoUrl: '/watch?v=' + card(n).videoId,
    videoTitle: 'Title ' + n,
    channelName: 'Studio',
    uploadedTime: 'Yesterday',
  }
}

function legacy(home: unknown[] = [old(3), old(1)]) {
  return {
    metadata: { version: 1 },
    data: {
      rootRecommendations: home,
      sideBarRecommendations: [old(2)],
      endScreenRecommendations: [old(1)],
    },
  }
}

it('serializes simultaneous tabs and persists each surface across worker restarts', async () => {
  const surfaces = ['home', 'sidebar', 'endscreen'] as const
  await Promise.all(
    surfaces.flatMap((surface) => [
      store.save([card(201, surface)], 0),
      store.save(
        Array.from({ length: 200 }, (_, i) => card(i + 1, surface)),
        0,
      ),
    ]),
  )
  await restart()
  const all = await store.list()
  expect(all).toHaveLength(600)
  for (const surface of surfaces) {
    const rows = all.filter((row) => row.surface === surface)
    expect(rows).toEqual(
      Array.from({ length: 200 }, (_, i) => card(201 - i, surface)),
    )
  }
})

it('keeps input order within a batch and rejects stale metadata after a newer observation', async () => {
  const batch = [card(4, 'home', 10), card(2, 'home', 10), card(4, 'home', 10)]
  await store.save(batch, 0)
  await store.save(batch, 0)
  expect(await store.list()).toEqual(batch.slice(0, 2))
  const latest = { ...card(2, 'home', 20), title: 'Latest title' }
  await store.save([latest], 0)
  await store.save(batch, 0)
  expect(await store.list()).toEqual([latest, batch[0]])
})

it('pauses across restarts and rejects stale batches even after resuming', async () => {
  expect(await store.state()).toEqual({ paused: false, generation: 0 })
  await store.save([card(1)], 0)
  await store.setPaused(true)
  await restart()
  expect(await store.state()).toEqual({ paused: true, generation: 1 })
  expect(await store.save([card(2)], 1)).toBe(false)
  expect(await store.setPaused(true)).toEqual({ paused: true, generation: 1 })
  const resumed = await store.setPaused(false)
  expect(await store.save([card(2)], 0)).toBe(false)
  expect(await store.save([card(3)], resumed.generation)).toBe(true)
  expect(await store.list()).toEqual([card(3), card(1)])
})

it('removes a video from all surfaces and fences stale writes on delete and clear', async () => {
  await store.save([card(1), card(1, 'sidebar'), card(2)], 0)
  const afterRemove = await store.remove(card(1).videoId)
  expect(await store.save([card(1)], 0)).toBe(false)
  expect(await store.list()).toEqual([card(2)])
  await store.clear()
  expect(await store.save([card(3)], afterRemove.generation)).toBe(false)
  await restart()
  expect((await store.migrate(legacy())).status).toBe('already-imported')
  expect(await store.list()).toEqual([])
})

it('imports all surfaces once while preserving v1 order and unknown dates', async () => {
  const data = legacy([
    old(3),
    { ...old(3), videoUrl: 'https://youtu.be/' + card(3).videoId },
    old(1),
  ])
  expect(await store.migrate(data)).toEqual({
    status: 'imported',
    imported: 4,
    skipped: 0,
    collisions: 1,
  })
  const rows = await store.list()
  expect(rows.filter((i) => i.surface === 'home')).toEqual([
    card(3, 'home', 0),
    card(1, 'home', 0),
  ])
  expect(rows).toContainEqual(card(2, 'sidebar', 0))
  expect(rows).toContainEqual(card(1, 'endscreen', 0))
  await restart()
  expect((await store.migrate(data)).status).toBe('already-imported')
  expect(await store.list()).toEqual(rows)
})

it('retains newer records while importing over a partially populated database', async () => {
  await store.save([card(3)], 0)
  expect(await store.migrate(legacy())).toEqual({
    status: 'imported',
    imported: 3,
    skipped: 0,
    collisions: 1,
  })
  expect((await store.list())[0]).toEqual(card(3))
})

it('rejects unsupported envelopes without recording an import', async () => {
  expect((await store.migrate(undefined)).status).toBe('absent')
  expect(
    (await store.migrate({ metadata: { version: 1 }, data: {} })).status,
  ).toBe('invalid')
  expect(
    (await store.migrate({ ...legacy(), metadata: { version: 9 } })).status,
  ).toBe('invalid')
  expect(await store.list()).toEqual([])
  expect((await store.migrate(legacy())).status).toBe('imported')
})

it('reports malformed rows on both the initial import and cleanup retries', async () => {
  const data = legacy([
    null,
    { videoUrl: 'https://bad.test/watch?v=12345678901' },
    old(1),
  ])
  expect(await store.migrate(data)).toEqual({
    status: 'imported',
    imported: 3,
    skipped: 2,
    collisions: 0,
  })
  expect((await store.migrate(data)).skipped).toBe(2)
})

it('rolls back written records when writing the import marker fails', async () => {
  const original = IDBObjectStore.prototype.put
  const mock = vi
    .spyOn(IDBObjectStore.prototype, 'put')
    .mockImplementation(function (this: IDBObjectStore, value, key) {
      if (this.name === 'settings')
        throw new DOMException('No space', 'QuotaExceededError')
      return original.call(this, value, key)
    })
  await expect(store.migrate(legacy())).rejects.toMatchObject({
    name: 'QuotaExceededError',
  })
  mock.mockRestore()
  expect(await store.list()).toEqual([])
  expect((await store.migrate(legacy())).status).toBe('imported')
})

it('removes the requested ID from a partially migrated backup without discarding malformed data', async () => {
  const source = legacy([old(1), old(2), null])
  await store.migrate(source)
  const id = card(1).videoId
  const updated = store.withoutLegacyVideo(source, id)
  expect(updated).toMatchObject({
    data: {
      rootRecommendations: [old(2), null],
      endScreenRecommendations: [],
      sideBarRecommendations: [old(2)],
    },
  })
  await store.remove(id)
  await restart()
  expect((await store.migrate(updated)).skipped).toBe(1)
  expect((await store.list()).some((item) => item.videoId === id)).toBe(false)
})

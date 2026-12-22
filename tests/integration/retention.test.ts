import 'fake-indexeddb/auto'
import { IDBFactory } from 'fake-indexeddb'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { CaptureItem } from '../../src/shared/types'
import { surfaces } from '../../src/storage/migrations/legacy'

let store: typeof import('../../src/storage')

async function restart() {
  vi.resetModules()
  store = await import('../../src/storage')
}

beforeEach(async () => {
  vi.stubGlobal('indexedDB', new IDBFactory())
  await restart()
})
afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

const id = (i: number) => String(i).padStart(11, '0')
function rows(
  count: number,
  surface: CaptureItem['surface'] = 'home',
): CaptureItem[] {
  return Array.from({ length: count }, (_, i) => ({
    surface,
    title: 'Story ' + (i + 1),
    channel: 'Local fixture',
    videoId: id(i + 1),
    capturedAt: i + 1,
  }))
}

it('grows the cap, persists it, and only shrinks after explicit confirmation', async () => {
  expect((await store.library()).retention).toBe(200)
  await store.setRetention(1000)
  await store.save(
    surfaces.flatMap((surface) => rows(1001, surface)),
    0,
  )
  await restart()
  const saved = await store.library()
  expect(saved.retention).toBe(1000)
  expect(saved.items).toHaveLength(3000)
  await expect(store.setRetention(500)).rejects.toThrow('Confirm')
  expect(await store.library()).toEqual(saved)
  await store.setRetention(500, true)
  const reduced = await store.library()
  expect(reduced.retention).toBe(500)
  for (const surface of surfaces) {
    expect(reduced.items.filter((i) => i.surface === surface)).toEqual(
      rows(1001, surface).slice(-500).reverse(),
    )
  }
  expect(await store.save(rows(1), 0)).toBe(false)
  await store.clear()
  await restart()
  expect(await store.library()).toMatchObject({ retention: 500, items: [] })
})

it('rejects invalid limits and rolls back truncation if the settings write fails', async () => {
  for (const value of [0, 50, 201, 999, 1001, '500', null]) {
    await expect(store.setRetention(value, true)).rejects.toThrow('Invalid')
  }
  await store.setRetention(500)
  await store.save(rows(202), 0)
  const before = await store.library()
  const put = IDBObjectStore.prototype.put
  vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (
    this: IDBObjectStore,
    value,
    key,
  ) {
    if (this.name === 'settings') throw new Error('No space')
    return put.call(this, value, key)
  })
  await expect(store.setRetention(200, true)).rejects.toThrow('No space')
  expect(await store.library()).toEqual(before)
})

it('imports under the selected cap and preserves legacy order during a reduction', async () => {
  const legacy = {
    metadata: { version: 1 },
    data: {
      rootRecommendations: rows(501).map(({ videoId, title }) => ({
        videoUrl: '/watch?v=' + videoId,
        videoTitle: title,
      })),
      sideBarRecommendations: [],
      endScreenRecommendations: [],
    },
  }
  await store.setRetention(500)
  expect(await store.migrate(legacy)).toMatchObject({
    imported: 500,
    skipped: 1,
  })
  await store.setRetention(200, true)
  await restart()
  expect((await store.migrate(legacy)).status).toBe('already-imported')
  expect((await store.list()).map((r) => r.videoId)).toEqual(
    rows(200).map((r) => r.videoId),
  )
})

it('keeps only the newest click, accepts its growing snapshot and hides unsaved IDs', async () => {
  await store.saveMissed([id(2)], 100, 0)
  expect((await store.library()).missed?.ids).toEqual([])
  expect(await store.saveMissed([id(2), id(1), id(3)], 100, 0)).toBe(true)
  expect(await store.saveMissed([id(2)], 100, 0)).toBe(false)
  expect(await store.saveMissed([id(1)], 99, 0)).toBe(false)
  await store.save(rows(2), 0)
  await restart()
  expect((await store.library()).missed).toEqual({
    ids: [id(2), id(1)],
    clickedAt: 100,
  })
  expect(await store.state()).toEqual({ generation: 0, paused: false })
  await store.saveMissed([], 101, 0)
  expect((await store.library()).missed).toEqual({ ids: [], clickedAt: 101 })
})

it('rejects invalid snapshots and delayed writes after pause, delete and clear', async () => {
  for (const ids of [
    null,
    'invalid',
    ['wrong'],
    [id(1), id(1)],
    Array.from({ length: 51 }, (_, i) => id(i)),
  ]) {
    await expect(store.saveMissed(ids, 100, 0)).rejects.toThrow('Invalid')
  }
  for (const time of [0, 1.1, '100', Date.now() + 120000]) {
    await expect(store.saveMissed([], time, 0)).rejects.toThrow('Invalid')
  }
  await store.save(rows(2), 0)
  await store.saveMissed([id(1), id(2)], 100, 0)
  await store.setPaused(true)
  expect(await store.saveMissed([], 101, 1)).toBe(false)
  await store.setPaused(false)
  expect(await store.saveMissed([], 101, 0)).toBe(false)
  await store.remove(id(1))
  expect(await store.saveMissed([id(1)], 102, 2)).toBe(false)
  await store.save(rows(1), 3)
  expect((await store.library()).missed?.ids).toEqual([id(2)])
  await store.clear()
  expect(await store.saveMissed([id(1)], 103, 3)).toBe(false)
  expect((await store.library()).missed).toBeUndefined()
})

it('forgets evicted IDs unless they remain on another surface', async () => {
  await store.setRetention(500)
  await store.save([...rows(500), ...rows(1, 'sidebar')], 0)
  await store.saveMissed([id(1), id(2), id(301)], 100, 0)
  await store.setRetention(200, true)
  await store.save([{ ...rows(1, 'sidebar')[0], videoId: id(2) }], 1)
  expect((await store.library()).missed?.ids).toEqual([id(1), id(301)])
  await store.save(rows(501).slice(-1), 1)
  await store.save(rows(301, 'endscreen').slice(-1), 1)
  expect((await store.library()).missed?.ids).toEqual([id(1)])
})

it('restricts retention and snapshot reads to extension pages while accepting capture updates', async () => {
  const extension = 'a'.repeat(32)
  const origin = 'chrome-extension://' + extension
  const library = {
    id: extension,
    origin,
    url: origin + '/library.html',
    frameId: 0,
  }
  const youtube = {
    id: extension,
    origin: 'https://www.youtube.com',
    url: 'https://www.youtube.com/',
    frameId: 0,
  }
  const addListener = vi.fn()
  const changed = vi.fn().mockResolvedValue(undefined)
  vi.stubGlobal('chrome', {
    runtime: {
      id: extension,
      onMessage: { addListener },
      onStartup: { addListener: vi.fn() },
      sendMessage: changed,
    },
    storage: { local: { get: async () => ({}) } },
    tabs: { query: async () => [] },
  })
  await import('../../src/worker')
  const handler = addListener.mock.calls[0][0]
  const send = (
    sender: chrome.runtime.MessageSender,
    type: string,
    data: object = {},
  ) => new Promise((resolve) => handler({ type, ...data }, sender, resolve))
  const denied = { error: expect.any(String) }
  expect(await send(youtube, 'read')).toEqual(denied)
  expect(
    await send(youtube, 'restoreHistory', {
      backup: await store.exportHistory(),
    }),
  ).toEqual(denied)
  expect(await send(youtube, 'retention', { value: 500 })).toEqual(denied)
  expect(await send(library, 'retention', { value: 500 })).toEqual({
    value: true,
  })
  expect(
    await send(library, 'retention', { value: 200, confirmed: 'true' }),
  ).toEqual(denied)
  expect(
    await send(youtube, 'save', { generation: 0, items: rows(2) }),
  ).toEqual({ value: true })
  const missed = { ids: [id(1)], clickedAt: 100 }
  expect(await send(youtube, 'missed', { ...missed, generation: 0 })).toEqual({
    value: true,
  })
  expect(await send(youtube, 'state')).toEqual({
    value: { generation: 0, paused: false },
  })
  expect(await send(library, 'read')).toMatchObject({
    value: { missed, retention: 500 },
  })
  expect(changed.mock.calls).toEqual(
    Array.from({ length: 3 }, () => [{ type: 'changed' }]),
  )
})

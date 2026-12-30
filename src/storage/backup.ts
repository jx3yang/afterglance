import type { CaptureItem, Watched } from '../shared/types'
import { surfaces } from './migrations/legacy'
import { maxMoments, parseViewport, type Moment } from './timeline'

export const maxBackupBytes = 32 * 1024 * 1024
export type Backup = {
  format: 'afterglance-history'
  version: 1
  savedAt: number
  retention: 200 | 500 | 1000
  items: CaptureItem[]
  watched?: Watched[]
  moments: Moment[]
  missed?: { clickedAt: number; ids: string[] }
}

function check(value: unknown): asserts value {
  if (!value) throw Error('Invalid Afterglance history backup')
}
const validTime = (n: number) =>
  Number.isSafeInteger(n) && n > 0 && n <= Date.now() + 60000

// Never transfer unknown fields from a file or a content script into a backup.
export function parseWatched({
  videoId,
  isShort,
  title,
  channel,
  capturedAt,
}: Watched): Watched {
  check(
    typeof videoId === 'string' &&
      /^[\w-]{11}$/.test(videoId) &&
      (isShort === undefined || typeof isShort === 'boolean') &&
      typeof title === 'string' &&
      title.trim() &&
      title.length <= 500 &&
      typeof channel === 'string' &&
      channel.length <= 200 &&
      validTime(capturedAt),
  )
  return {
    videoId,
    title,
    channel,
    capturedAt,
    ...(isShort ? { isShort } : {}),
  }
}

export function parseBackup(input: unknown): Backup {
  const data = input as Backup
  check(
    data &&
      data.format === 'afterglance-history' &&
      data.version === 1 &&
      validTime(data.savedAt) &&
      [200, 500, 1000].includes(data.retention) &&
      Array.isArray(data.items) &&
      data.items.length <= data.retention * 3 &&
      Array.isArray(data.moments) &&
      data.moments.length <= maxMoments,
  )
  const saved = new Map(surfaces.map((s) => [s, new Set<string>()]))
  const items = data.items.map(
    ({ videoId, isShort, title, channel, surface, capturedAt }) => {
      const group = saved.get(surface)
      check(
        group &&
          group.size < data.retention &&
          typeof videoId === 'string' &&
          /^[\w-]{11}$/.test(videoId) &&
          (isShort === undefined || typeof isShort === 'boolean') &&
          !group.has(videoId) &&
          typeof title === 'string' &&
          title.trim() &&
          title.length <= 1024 &&
          typeof channel === 'string' &&
          channel.length <= 512 &&
          (capturedAt === 0 || validTime(capturedAt)),
      )
      group.add(videoId)
      return {
        videoId,
        title,
        channel,
        surface,
        capturedAt,
        ...(isShort ? { isShort } : {}),
      }
    },
  )
  const seen = new Set<string>()
  const moments = data.moments.map((row) => {
    const frame = parseViewport(row)
    check(
      typeof row.id === 'string' &&
        /^[a-f0-9-]{36}$/i.test(row.id) &&
        !seen.has(row.id) &&
        frame.ids.every((id) => saved.get(frame.surface)!.has(id)),
    )
    seen.add(row.id)
    return { ...frame, id: row.id }
  })
  const result: Backup = {
    format: data.format,
    version: 1,
    savedAt: data.savedAt,
    retention: data.retention,
    items,
    moments,
  }
  if (data.watched !== undefined) {
    check(Array.isArray(data.watched) && data.watched.length <= data.retention)
    result.watched = data.watched.map(parseWatched)
    check(
      new Set(result.watched.map((row) => row.videoId)).size ===
        result.watched.length,
    )
  }
  if (data.missed !== undefined) {
    const { clickedAt, ids } = data.missed
    check(
      validTime(clickedAt) &&
        Array.isArray(ids) &&
        ids.length <= 50 &&
        new Set(ids).size === ids.length &&
        ids.every((id) => surfaces.some((s) => saved.get(s)!.has(id))),
    )
    result.missed = { clickedAt, ids: [...ids] }
  }
  return result
}

import type { CaptureItem } from '../../shared/types'

export type Surface = CaptureItem['surface']
export const surfaces: readonly Surface[] = ['home', 'sidebar', 'endscreen']
const legacyKeys: Record<Surface, string> = {
  home: 'rootRecommendations',
  sidebar: 'sideBarRecommendations',
  endscreen: 'endScreenRecommendations',
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function canonicalId(raw: string): string | undefined {
  let url: URL
  try {
    url = new URL(raw, 'https://www.youtube.com')
  } catch {
    return
  }
  if (url.protocol !== 'https:' || url.username || url.password || url.port)
    return
  let id: string | undefined | null
  if (url.hostname === 'youtu.be') {
    id = url.pathname.slice(1)
  } else if (
    ['youtube.com', 'www.youtube.com', 'm.youtube.com'].includes(url.hostname)
  ) {
    id =
      url.pathname === '/watch'
        ? url.searchParams.get('v')
        : /^\/(?:shorts|live|embed)\/([^/]+)\/?$/.exec(url.pathname)?.[1]
  }
  return id && /^[\w-]{11}$/.test(id) ? id : undefined
}

export interface ImportCounts {
  imported: number
  skipped: number
  collisions: number
}

export function parseLegacy(raw: unknown) {
  if (
    !record(raw) ||
    !record(raw.metadata) ||
    raw.metadata.version !== 1 ||
    !record(raw.data)
  )
    return
  const items: CaptureItem[] = []
  let skipped = 0
  let collisions = 0
  for (const surface of surfaces) {
    const rows = raw.data[legacyKeys[surface]]
    if (!Array.isArray(rows)) return
    const ids = new Set<string>()
    for (const row of rows) {
      if (!record(row) || typeof row.videoUrl !== 'string') {
        skipped++
        continue
      }
      const videoId = canonicalId(row.videoUrl)
      if (!videoId) {
        skipped++
        continue
      }
      if (ids.has(videoId)) {
        collisions++
        continue
      }
      ids.add(videoId)
      items.push({
        videoId,
        surface,
        title: (
          (typeof row.videoTitle === 'string' && row.videoTitle.trim()) ||
          videoId
        ).slice(0, 500),
        channel:
          typeof row.channelName === 'string'
            ? row.channelName.trim().slice(0, 200)
            : '',
        // V1 did not track capture times. uploadedTime is the video's age.
        capturedAt: 0,
      })
    }
  }
  return { items, skipped, collisions }
}

// A partial import keeps the source for manual recovery. Scrub a deleted video
// from that backup without losing unrelated malformed rows or unknown fields.
export function withoutLegacyVideo(raw: unknown, videoId: string): unknown {
  if (
    !record(raw) ||
    !record(raw.metadata) ||
    raw.metadata.version !== 1 ||
    !record(raw.data)
  )
    return raw
  const data = { ...raw.data }
  for (const key of Object.values(legacyKeys)) {
    const rows = data[key]
    if (Array.isArray(rows)) {
      data[key] = rows.filter(
        (row) =>
          !record(row) ||
          typeof row.videoUrl !== 'string' ||
          canonicalId(row.videoUrl) !== videoId,
      )
    }
  }
  return { ...raw, data }
}

import type { Surface } from './migrations/legacy'
import { surfaces } from './migrations/legacy'

// A moment links to ordinary saved cards. It never copies titles, thumbnails,
// page URLs or DOM. Limit disk usage even if each scroll reveals a new group.
export const maxMoments = 180
export const maxVisible = 32
export type Viewport = { surface: Surface; at: number; ids: string[] }
export type Moment = Viewport & { id: string }

export function parseViewport(value: unknown): Viewport {
  if (!value || typeof value !== 'object')
    throw new TypeError('Invalid viewport')
  const { surface, at, ids } = value as Viewport
  if (
    !surfaces.includes(surface) ||
    !Number.isSafeInteger(at) ||
    at <= 0 ||
    at > Date.now() + 60000 ||
    !Array.isArray(ids) ||
    !ids.length ||
    ids.length > maxVisible ||
    !ids.every((id) => typeof id === 'string' && /^[\w-]{11}$/.test(id)) ||
    new Set(ids).size !== ids.length
  )
    throw new TypeError('Invalid viewport')
  return { surface, at, ids: [...ids] }
}

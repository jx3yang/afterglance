import type { CaptureItem } from '../../shared/types'

type Surface = CaptureItem['surface']

// Count distinct links, since the thumbnail and title often point to the same video.
export function monitor(report: (message: string) => void) {
  const failures = new Map<Surface, Set<number>>()
  let last = ''
  return (surface: Surface, view: number, total: number, parsed: number) => {
    if (total === 0) return
    if (parsed / total >= 0.4) failures.delete(surface)
    else if (total >= (surface === 'endscreen' ? 2 : 5)) {
      const views = failures.get(surface) ?? new Set<number>()
      if (views.size < 3) views.add(view)
      failures.set(surface, views)
    }
    const broken = Array.from(failures)
      .filter(([, views]) => views.size >= 3)
      .map(([name]) => name)
    const message = broken.length
      ? 'Some recommendations may be missing on ' + broken.join(', ') + '.'
      : ''
    if (message !== last) report(message)
    last = message
  }
}

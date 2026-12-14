import type { CaptureItem } from '../shared/types'
import {
  cards,
  readCard,
  surfaceOf,
  videoId,
  watchProfiles,
  type Profile,
} from './profiles'
import { visible } from './visibility'
import { monitor } from './health'

const anchors = 'a[href*="watch"]'
const isHome = () => location.pathname === '/'

export function startCapture(
  send: (items: CaptureItem[]) => void,
  health: (message: string) => void,
): () => void {
  let profiles: Profile[] = []
  let cardSelector = cards
  let route = 0
  let outgoingHome = isHome()
  let stopped = false
  let timer: number | undefined
  const seen = new Set<string>()
  const observed = new Set<HTMLAnchorElement>()
  const nearby = new Set<HTMLAnchorElement>()
  const diagnostics = monitor(health)
  const listeners = new AbortController()
  const options = { capture: true, signal: listeners.signal }

  function inspect(links: Iterable<HTMLAnchorElement>, audit = false) {
    if (stopped || document.visibilityState !== 'visible') return
    const batch: CaptureItem[] = []
    const counts = new Map<CaptureItem['surface'], Map<string, boolean>>()
    for (const link of links) {
      const surface = surfaceOf(link, outgoingHome || isHome())
      if (!surface) continue
      const id = videoId(link)
      const key = surface + '/' + id
      if (!id || (!audit && seen.has(key)) || !visible(link)) continue
      const data = readCard(link, id, surface, profiles)
      if (audit) {
        const matches = counts.get(surface) ?? new Map<string, boolean>()
        matches.set(id, !!data || !!matches.get(id))
        counts.set(surface, matches)
      }
      if (!data || seen.has(key)) continue
      seen.add(key)
      if (seen.size > 2400) seen.delete(seen.values().next().value!)
      batch.push({ ...data, capturedAt: Date.now() })
    }
    for (let i = 0; i < batch.length; i += 32) send(batch.slice(i, i + 32))
    for (const [surface, links] of counts) {
      diagnostics(
        surface,
        route,
        links.size,
        [...links.values()].filter(Boolean).length,
      )
    }
  }

  // Throttle diagnostics independently of immediate recording. Frequent player
  // mutations must not postpone either the next audit or a navigation flush.
  function auditLater() {
    if (timer !== undefined || stopped) return
    timer = window.setTimeout(() => {
      timer = undefined
      inspect(nearby, true)
    }, 900)
  }

  const intersection =
    typeof IntersectionObserver === 'undefined'
      ? null
      : new IntersectionObserver(
          (entries) => {
            for (const entry of entries) {
              const link = entry.target as HTMLAnchorElement
              if (entry.isIntersecting && observed.has(link)) nearby.add(link)
              else nearby.delete(link)
            }
            inspect(nearby)
            auditLater()
          },
          { threshold: [0, 0.000001] },
        )

  function discover(root: Element | Document, changed: Set<HTMLAnchorElement>) {
    if (root instanceof HTMLAnchorElement && root.matches(anchors))
      changed.add(root)
    for (const a of root.querySelectorAll<HTMLAnchorElement>(anchors))
      changed.add(a)
  }

  function register(links: Set<HTMLAnchorElement>) {
    for (const link of links) {
      if (!link.isConnected || observed.has(link)) continue
      observed.add(link)
      if (intersection) intersection.observe(link)
      else nearby.add(link)
    }
    inspect(links)
    if (links.size) auditLater()
  }

  function scan() {
    const links = new Set<HTMLAnchorElement>()
    discover(document, links)
    register(links)
  }

  const mutations = new MutationObserver((records) => {
    const changed = new Set<HTMLAnchorElement>()
    for (const record of records) {
      const el =
        record.target instanceof Element
          ? record.target
          : record.target.parentElement
      if (!el) continue
      if (
        record.attributeName === 'style' ||
        record.attributeName === 'class'
      ) {
        // Ignore unrelated player animation. IO handles geometric changes,
        // but opacity-only transitions need another look at intersecting links.
        for (const link of nearby) if (el.contains(link)) changed.add(link)
        continue
      }
      const card = el.closest(cardSelector)
      if (card) discover(card, changed)
      else {
        const parentLink = el.closest<HTMLAnchorElement>(anchors)
        if (parentLink) changed.add(parentLink)
        if (record.type === 'attributes' && !parentLink) discover(el, changed)
      }
      for (const node of record.addedNodes) {
        if (node instanceof Element) discover(node, changed)
      }
      for (const node of record.removedNodes) {
        if (!(node instanceof Element) || node.isConnected) continue
        const removed = new Set<HTMLAnchorElement>()
        discover(node, removed)
        for (const link of removed) {
          observed.delete(link)
          nearby.delete(link)
          intersection?.unobserve(link)
        }
      }
    }
    register(changed)
  })

  function flush() {
    inspect(nearby)
  }
  function finish() {
    outgoingHome = isHome()
    route++
    seen.clear()
    scan()
  }

  // A pushState can precede disposal of the outgoing grid. Keep its original
  // surface until the navigation finishes, including cards inserted after click.
  document.addEventListener('yt-navigate-start', flush, options)
  document.addEventListener('yt-navigate-finish', finish, options)
  document.addEventListener('click', flush, options)
  document.addEventListener('pointerdown', flush, options)
  document.addEventListener('visibilitychange', flush, options)
  window.addEventListener('pagehide', flush, options)
  window.addEventListener('pageshow', scan, options)
  window.addEventListener('popstate', flush, options)
  if (!intersection) window.addEventListener('scroll', flush, options)
  mutations.observe(document, {
    subtree: true,
    childList: true,
    characterData: true,
    attributeFilter: [
      'href',
      'title',
      'aria-label',
      'hidden',
      'aria-hidden',
      'inert',
      'class',
      'style',
    ],
  })
  scan()
  const unwatch = watchProfiles((value) => {
    profiles = value
    cardSelector = [cards, ...value.map((p) => p.cardTag)].join(',')
    if (value.length) scan()
  })
  return () => {
    stopped = true
    listeners.abort()
    window.clearTimeout(timer)
    mutations.disconnect()
    intersection?.disconnect()
    unwatch()
    observed.clear()
    nearby.clear()
    seen.clear()
  }
}

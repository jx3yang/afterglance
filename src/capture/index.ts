import {
  auditLayout,
  infer,
  same,
  watchRepairs,
  type Evidence,
  type Entry,
} from './health/repair'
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
import { maxVisible, type Viewport } from '../storage/timeline'

const anchors = 'a[href*="watch"]'
const isHome = () => location.pathname === '/'

export function startCapture(
  send: (items: CaptureItem[]) => void,
  health: (message: string) => void,
  submit?: (e: Evidence) => void,
  missed?: (ids: string[], clickedAt: number) => void,
  viewport?: (frame: Viewport) => void,
  generation?: () => number,
): () => void {
  let profiles: Profile[] = []
  let cardSelector = cards
  let repairs: Entry[] = []
  let enabled = false
  let view = crypto.randomUUID()
  let viewUrl = location.href
  const submitted = new Set<string>()
  function report(profile: Profile, failed: boolean) {
    const key = JSON.stringify([profile, failed])
    if (!submit || submitted.has(key) || submitted.size >= 12) return
    submitted.add(key)
    submit({ profile, view, failed })
  }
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

  // This short-lived set holds only references into the regular history.
  // A route can keep painting its outgoing grid after the user has clicked.
  let pending:
    | {
        clicked: string
        visibleLinks: HTMLAnchorElement[]
        clickedAt: number
        ids: Set<string>
        region: Element | null
        surface: CaptureItem['surface']
      }
    | undefined
  let deadline: number | undefined
  function endClick() {
    pending = undefined
    window.clearTimeout(deadline)
    deadline = undefined
  }

  // Keep the order of visible recommendation links, including cards seen on
  // previous scrolls. Intersection callbacks arrive in observation order.
  let settle: number | undefined
  const signatures = new Map<CaptureItem['surface'], string>()
  function recordViewport(
    links: Iterable<HTMLAnchorElement>,
    alreadyVisible = false,
  ) {
    if (!viewport || stopped || document.visibilityState !== 'visible') return
    const groups = new Map<CaptureItem['surface'], Set<string>>()
    const ordered = [...new Set(links)].filter((link) => link.isConnected)
    ordered.sort((a, b) =>
      a === b
        ? 0
        : a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING
          ? -1
          : 1,
    )
    for (const link of ordered) {
      const surface = surfaceOf(link, outgoingHome || isHome())
      const id = surface && videoId(link)
      if (!surface || !id || !seen.has(surface + '/' + id)) continue
      const ids = groups.get(surface) ?? new Set<string>()
      if (
        ids.size >= maxVisible ||
        ids.has(id) ||
        (!alreadyVisible && !visible(link))
      )
        continue
      ids.add(id)
      groups.set(surface, ids)
    }
    for (const key of signatures.keys())
      if (!groups.has(key)) signatures.delete(key)
    for (const [surface, ids] of groups) {
      const signature = [...ids].join(',')
      if (signatures.get(surface) === signature) continue
      signatures.set(surface, signature)
      viewport({ surface, ids: [...ids], at: Date.now() })
    }
  }
  function scheduleViewport() {
    if (!viewport) return
    window.clearTimeout(settle)
    const revision = generation?.()
    settle = window.setTimeout(() => {
      // A pending scroll must not repopulate a freshly cleared timeline.
      if (generation?.() === revision) recordViewport(nearby)
    }, 180)
  }

  function inspect(
    links: Iterable<HTMLAnchorElement>,
    audit = false,
    initial = false,
  ) {
    if (stopped || document.visibilityState !== 'visible') return
    const snapshot = pending
    const clickedView = initial && viewport ? snapshot?.visibleLinks : undefined
    const previousSize = snapshot?.ids.size
    const baseline = new Set<string>()
    const misses = new Map<
      CaptureItem['surface'],
      Map<string, HTMLAnchorElement>
    >()
    const batch: CaptureItem[] = []
    const counts = new Map<CaptureItem['surface'], Map<string, boolean>>()
    for (const link of links) {
      // Large feeds retain offscreen anchors. Skip their URL and selector
      // work before parsing the click snapshot.
      if (initial && !visible(link)) continue
      const surface = surfaceOf(link, outgoingHome || isHome())
      if (!surface) continue
      const id = videoId(link)
      const key = surface + '/' + id
      if (!id) continue
      if (clickedView && clickedView.length < maxVisible * 4)
        clickedView.push(link)
      // During the first pass include all visible surfaces. Afterwards only
      // extend the snapshot within the outgoing region, not the incoming feed.
      const remember =
        snapshot &&
        snapshot.ids.size < 50 &&
        id !== snapshot.clicked &&
        !snapshot.ids.has(id) &&
        (initial ||
          (snapshot.surface === surface &&
            (!snapshot.region || snapshot.region.contains(link))))
      if (
        (!audit && !remember && seen.has(key)) ||
        (!initial && !visible(link))
      )
        continue
      let data = readCard(link, id, surface, profiles)
      if (audit && data) baseline.add(key)
      if (!data && enabled) {
        if (audit) {
          const group =
            misses.get(surface) ?? new Map<string, HTMLAnchorElement>()
          group.set(id, link)
          misses.set(surface, group)
        }
        // A stored hint can only fill a gap. Recheck evidence on each card.
        const active = repairs.filter(
          (e) =>
            e.profile.surface === surface &&
            e.views.length === 3 &&
            e.expires > Date.now() &&
            link.closest(e.profile.cardTag),
        )
        if (active.length) {
          const candidate = infer(link, surface)
          if (candidate && active.some((e) => same(e.profile, candidate))) {
            data = readCard(link, id, surface, [candidate])
          }
        }
      }
      if (audit) {
        const matches = counts.get(surface) ?? new Map<string, boolean>()
        matches.set(id, !!data || !!matches.get(id))
        counts.set(surface, matches)
      }
      if (!data) continue
      if (remember) snapshot.ids.add(id)
      if (seen.has(key)) continue
      seen.add(key)
      if (seen.size > 2400) seen.delete(seen.values().next().value!)
      batch.push({ ...data, capturedAt: Date.now() })
    }
    for (let i = 0; i < batch.length; i += 32) send(batch.slice(i, i + 32))
    if (viewport) {
      // Save fleeting outgoing cards synchronously, before YouTube removes
      // them. At other times coalesce rapid scrolling and animation.
      if (clickedView) recordViewport(clickedView, true)
      else if (batch.length && snapshot)
        recordViewport([...snapshot.visibleLinks, ...nearby, ...links])
      else if (batch.length) scheduleViewport()
    }
    if (snapshot && (initial || snapshot.ids.size !== previousSize))
      missed?.([...snapshot.ids], snapshot.clickedAt)
    for (const [surface, links] of counts) {
      const missing = misses.get(surface)
      if (missing) {
        // Another anchor may already provide a working built-in title.
        for (const id of missing.keys())
          if (baseline.has(surface + '/' + id)) missing.delete(id)
        if (missing.size)
          auditLayout(surface, missing, links.size, repairs, report)
      }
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
            scheduleViewport()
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
  function click(event: MouseEvent) {
    const link = event
      .composedPath()
      .find(
        (node): node is HTMLAnchorElement => node instanceof HTMLAnchorElement,
      )
    if (!link || !event.isTrusted || !missed) return flush()
    const clicked = videoId(link)
    const surface = surfaceOf(link, outgoingHome || isHome())
    if (!clicked || !surface || !visible(link)) return flush()
    endClick()
    pending = {
      clicked,
      visibleLinks: [],
      clickedAt: Date.now(),
      ids: new Set(),
      surface,
      region: link.closest(
        'ytd-rich-grid-renderer,#related,ytd-watch-next-secondary-results-renderer,.ytp-endscreen-content,.videowall-endscreen',
      ),
    }
    deadline = window.setTimeout(endClick, 2000)
    // IntersectionObserver may still describe the previous frame. Do a
    // synchronous visibility check once per click, including already seen IDs.
    inspect(document.querySelectorAll<HTMLAnchorElement>(anchors), false, true)
    if (
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      link.target === '_blank'
    )
      endClick()
  }
  function finish() {
    endClick()
    outgoingHome = isHome()
    route++
    if (viewUrl !== location.href) {
      viewUrl = location.href
      view = crypto.randomUUID()
      submitted.clear()
    }
    window.clearTimeout(timer)
    timer = undefined
    seen.clear()
    signatures.clear()
    scan()
  }

  // A pushState can precede disposal of the outgoing grid. Keep its original
  // surface until the navigation finishes, including cards inserted after click.
  document.addEventListener('yt-navigate-start', flush, options)
  document.addEventListener('yt-navigate-finish', finish, options)
  window.addEventListener('click', click, options)
  document.addEventListener('pointerdown', flush, options)
  document.addEventListener('visibilitychange', flush, options)
  window.addEventListener('pagehide', flush, options)
  window.addEventListener('pagehide', endClick, options)
  window.addEventListener('pageshow', scan, options)
  window.addEventListener('popstate', flush, options)
  if (!intersection) window.addEventListener('scroll', flush, options)
  if (viewport) window.addEventListener('scroll', scheduleViewport, options)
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
  function updateSelector() {
    cardSelector = [
      cards,
      ...profiles.map((p) => p.cardTag),
      ...repairs
        .filter((e) => e.views.length === 3)
        .map((e) => e.profile.cardTag),
    ].join(',')
  }
  const unwatch = watchProfiles((value) => {
    profiles = value
    updateSelector()
    if (value.length) scan()
  })
  const unwatchRepairs = submit
    ? watchRepairs((list, on) => {
        if (stopped) return
        const wasActive = repairs.filter((e) => e.views.length === 3)
        enabled = on
        repairs = on ? list : []
        updateSelector()
        if (
          repairs.some(
            (e) =>
              e.views.length === 3 &&
              !wasActive.some((a) => same(a.profile, e.profile)),
          )
        )
          scan()
        else if (on) auditLater()
      })
    : () => {}
  return () => {
    endClick()
    unwatchRepairs()
    stopped = true
    window.clearTimeout(settle)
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

import type { CaptureItem } from '../../shared/types'

type Surface = CaptureItem['surface']
export type Profile = {
  schema: 1
  surface: Surface
  cardTag: string
  linkKind: 'watch'
} & (
  | { titleId: string; titleClass?: never }
  | { titleClass: string; titleId?: never }
)

// Data-only hints can select a named field in one custom element. They
// cannot change URL parsing, visibility, surface boundaries or messaging.
export function validateProfiles(input: unknown): Profile[] {
  if (!Array.isArray(input) || input.length > 12) return []
  return input.filter(
    (p): p is Profile =>
      p &&
      typeof p === 'object' &&
      Object.keys(p).length === 5 &&
      p.schema === 1 &&
      ['home', 'sidebar', 'endscreen'].includes(p.surface) &&
      p.linkKind === 'watch' &&
      typeof p.cardTag === 'string' &&
      /^yt[a-z]*-[a-z0-9-]{1,60}$/.test(p.cardTag) &&
      typeof (p.titleId ?? p.titleClass) === 'string' &&
      /^[a-zA-Z][a-zA-Z0-9_-]{0,63}$/.test(p.titleId ?? p.titleClass),
  )
}

export function watchProfiles(apply: (profiles: Profile[]) => void) {
  if (typeof chrome === 'undefined' || !chrome.storage?.local) return () => {}
  let updated = false
  const local = chrome.storage.local
  function change(changes: Record<string, { newValue?: unknown }>) {
    if (!changes.captureProfiles) return
    updated = true
    apply(validateProfiles(changes.captureProfiles.newValue))
  }
  local.onChanged.addListener(change)
  void local
    .get('captureProfiles')
    .then((data) => {
      if (!updated) apply(validateProfiles(data.captureProfiles))
    })
    .catch(() => {
      /* Bundled adapters continue to work offline. */
    })
  return () => {
    updated = true
    local.onChanged.removeListener(change)
  }
}

export const cards = [
  'ytd-rich-item-renderer',
  'ytd-rich-grid-media',
  'ytd-grid-video-renderer',
  'yt-lockup-view-model',
  'ytd-compact-video-renderer',
  'ytd-video-renderer',
  'a.ytp-modern-videowall-still',
  'a.ytp-videowall-still',
  'a.ytp-ce-video',
  '.ytp-ce-video',
  'ytd-reel-item-renderer',
  'ytm-shorts-lockup-view-model',
  'ytm-shorts-lockup-view-model-v2',
  'yt-shorts-lockup-view-model',
].join(',')

const end =
  '.ytp-endscreen-content,.ytp-modern-videowall-still,.ytp-videowall-still,.ytp-ce-video,.videowall-endscreen'
const side =
  '#related,ytd-watch-next-secondary-results-renderer,ytd-compact-video-renderer'
const home =
  'ytd-rich-grid-renderer,ytd-rich-item-renderer,ytd-grid-video-renderer,#primary #contents,ytd-browse[page-subtype="home"]'

export function surfaceOf(
  link: Element,
  homeRoute: boolean,
): Surface | undefined {
  if (
    link.closest(
      'ytd-ad-slot-renderer,ytd-promoted-sparkles-web-renderer,ytd-comments,nav',
    )
  )
    return
  if (link.closest(end)) return 'endscreen'
  if (link.closest(side)) return 'sidebar'
  if (homeRoute && link.closest(home)) return 'home'
}

export const anchors = 'a[href*="watch"],a[href*="/shorts/"]'

export function videoId(link: HTMLAnchorElement) {
  try {
    const url = new URL(
      link.getAttribute('href') ?? '',
      'https://www.youtube.com/',
    )
    if (url.origin !== 'https://www.youtube.com') return
    if (url.pathname !== '/watch')
      return /^\/shorts\/([\w-]{11})\/?$/.exec(url.pathname)?.[1]
    const id = url.searchParams.get('v')
    if (id && /^[a-zA-Z0-9_-]{11}$/.test(id)) return id
  } catch {
    /* Malformed link. */
  }
}

const titleFields =
  '#video-title,#video-title-link,.yt-lockup-metadata-view-model__title,.ytp-modern-videowall-still-info-title,.ytp-videowall-still-info-title,.ytp-ce-video-title,h3'
const authorFields =
  '#channel-name,ytd-channel-name,.ytp-modern-videowall-still-info-author,.ytp-videowall-still-info-author,a[href^="/@"],a[href^="/channel/"]'
function clean(text?: string | null) {
  return text?.replace(/\s+/g, ' ').trim() || ''
}

export function readCard(
  link: HTMLAnchorElement,
  id: string,
  surface: Surface,
  profiles: Profile[],
) {
  let card = link.closest(cards) ?? link
  let field: Element | null = null
  for (const p of profiles) {
    if (p.surface !== surface) continue
    const parent = link.closest(p.cardTag)
    const title = parent?.querySelector(
      p.titleId ? '#' + p.titleId : '.' + p.titleClass,
    )
    if (!parent || !title) continue
    card = parent
    field = title
    break
  }

  // Virtualized renderers sometimes update the two links in separate turns.
  // Never associate one video's thumbnail with another video's title.
  for (const other of card.querySelectorAll<HTMLAnchorElement>(anchors)) {
    const otherId = videoId(other)
    if (otherId && otherId !== id) return
  }
  const isShort = link.pathname.startsWith('/shorts/')
  if (isShort)
    field ??= card.querySelector(
      'h3 a[href*="/shorts/"],.shortsLockupViewModelHostMetadataTitle,.shortsLockupViewModelHostOutsideMetadataTitle,#video-title,h3',
    )
  field ??= card.matches(titleFields) ? card : card.querySelector(titleFields)
  const title =
    clean(field?.getAttribute('title')) ||
    clean(field?.textContent) ||
    clean(field?.getAttribute('aria-label')) ||
    clean(link.title) ||
    (card === link || isShort ? clean(link.textContent) : '') ||
    clean(link.getAttribute('aria-label'))
  if (!title || !/[\p{L}\p{N}\p{S}]/u.test(title)) return
  const author =
    clean(card.querySelector(authorFields)?.textContent) ||
    clean(
      card.querySelector(
        'yt-content-metadata-view-model .ytContentMetadataViewModelMetadataRow:first-child:not(.ytContentMetadataViewModelMetadataRowWrap) [role="text"]',
      )?.textContent,
    )
  const channel = surface === 'endscreen' ? author.split(' • ')[0] : author
  return {
    videoId: id,
    ...(isShort ? { isShort } : {}),
    surface,
    title: title.slice(0, 500),
    channel: channel.slice(0, 200),
  }
}

import { validateProfiles, videoId, readCard, type Profile } from '../profiles'
import { visible } from '../visibility'

type Surface = Profile['surface']
export type Entry = { profile: Profile; views: string[]; expires: number }
export type Evidence = { profile: Profile; view: string; failed: boolean }
const day = 86400000

// Bernoulli naive Bayes trained on synthetic DOM field labels. No page text
// goes into training or storage. Features are title tokens, heading semantics,
// metadata tokens and a plausible multiword/long display value.
const examples = [
  ['title', false, true],
  ['headline', true, true],
  ['video-name', false, true],
  ['title', true, false],
  ['heading', true, true],
  ['label', true, true],
  ['video-title', false, true],
  ['headline', false, true],
  ['heading', true, false],
  ['name', true, true],
  ['title', true, true],
  ['title', false, false],
  ['channel-title', false, true],
  ['author', false, true],
  ['duration', false, false],
  ['views', false, false],
  ['channel-name', true, true],
  ['menu', false, false],
  ['description', false, true],
  ['subtitle', false, true],
  ['date', false, false],
  ['channel', false, false],
  ['label', false, true],
  ['badge', false, false],
] as const
function features(id: string, heading: boolean, long: boolean) {
  const tokens = id
    .replace(/([a-z])([A-Z])/g, '$1-$2')
    .toLowerCase()
    .split(/[-_]/)
  return [
    tokens.some((t) => ['title', 'heading', 'headline'].includes(t)) ||
      /(?:^|-)video-name(?:-|$)/.test(tokens.join('-')),
    heading,
    tokens.some((t) =>
      [
        'channel',
        'author',
        'duration',
        'date',
        'views',
        'badge',
        'menu',
        'description',
        'subtitle',
        'playlist',
        'collection',
        'chapter',
        'series',
        'season',
        'shelf',
        'section',
        'creator',
        'avatar',
        'owner',
        'sponsor',
        'stats',
        'byline',
        'published',
        'timestamp',
        'time',
        'count',
        'likes',
        'comments',
        'action',
        'rating',
        'promo',
        'advertisement',
        'summary',
        'category',
        'username',
        'handle',
        'uploader',
        'by',
        'menuitem',
        'button',
        'buttonbar',
        'advert',
        'engagement',
        'thumbnail',
        'overlay',
        'tooltip',
        'ad',
      ].includes(t),
    ),
    long,
  ]
}
function fit(rows: (typeof examples)[number][]) {
  const data = rows.map(([id, h, l]) => features(id, h, l))
  return data[0].map(
    (_, i) => (1 + data.filter((r) => r[i]).length) / (2 + data.length),
  )
}
const positive = fit(examples.slice(0, 12)),
  negative = fit(examples.slice(12))
function suspectText(text: string) {
  if (!text || text.length > 500 || !/\p{L}/u.test(text)) return true
  if (
    /^(?:[@#]|https?:|www\.|(?:live|premiere|scheduled|uploaded by|posted by|by|streamed|sponsored)\b)/iu.test(
      text,
    )
  )
    return true
  if (
    /\b(?:views?|subscribers?|likes?|comments?|watch later|subscribe|add to queue|sponsored|ago|watching|watching now|subscribed|channel)\s*$/iu.test(
      text,
    )
  )
    return true
  return /^(?:save to playlist|play all|more options|show more|open menu|play next|download|share|learn more)\b/iu.test(
    text,
  )
}

function likelyTitle(field: Element, token: string) {
  const text = field.textContent?.trim() ?? ''
  const bits = features(
    token,
    field.matches('[role="heading"],h1,h2,h3,h4,h5,h6'),
    text.length >= 8,
  )
  if (
    bits[2] ||
    (!bits[0] && !bits[1]) ||
    text.length > 500 ||
    !/[\p{L}]/u.test(text)
  )
    return false
  const likelihood = (p: number[]) =>
    p.reduce((v, x, i) => v * (bits[i] ? x : 1 - x), 1)
  return likelihood(positive) > 5 * likelihood(negative)
}

// Weak labels need structural evidence. A neighboring text field alone
// could easily be a channel, an engagement counter or a button.
function structuralField(
  field: Element,
  card: Element,
  link: HTMLAnchorElement,
  linkCount: number,
) {
  const text = field.textContent!.trim()
  // A schema.org name on the card can label its video. A nested scope
  // (e.g. a Person or Organization) owns its own name.
  if (field.matches('[itemprop~="name"]') && card.textContent?.trim() === text)
    return true
  if (field.id && link.getAttribute('aria-labelledby')?.trim() === field.id)
    return true
  if (linkCount !== 1 || link.textContent?.trim()) return false
  if (text.length < 8 || (text.match(/\p{L}+/gu)?.length ?? 0) < 2) return false
  if (field.children.length || card.textContent?.trim() !== text) return false
  return link.nextElementSibling === field && link.parentElement === card
}

export function infer(
  link: HTMLAnchorElement,
  surface: Surface,
): Profile | undefined {
  const id = videoId(link)
  if (!id || !visible(link)) return
  let card = link.parentElement
  for (let depth = 0; card && depth < 5; depth++, card = card.parentElement) {
    if (!/^yt[a-z]*-[a-z0-9-]{1,60}$/.test(card.localName)) continue
    const links = card.querySelectorAll<HTMLAnchorElement>('a[href*="watch"]')
    if (links.length > 4 || Array.from(links).some((a) => videoId(a) !== id))
      return
    const fields = card.querySelectorAll('[id],[class]')
    if (fields.length > 80) return
    const choices: Array<{ titleId: string } | { titleClass: string }> = []
    const weak: typeof choices = []
    for (const field of fields) {
      if (
        field.closest(
          'button,[role="button"],[role="menuitem"],[role="status"],[aria-live],nav,time,script,style,template,form,[hidden],[onclick],[role="link"],a[href]:not([href*="watch"])',
        )
      )
        continue
      if (
        field.querySelector(
          'a,button,input,textarea,[hidden],[aria-hidden="true"]',
        )
      )
        continue
      const scope = field.closest('[itemscope]')
      if (
        scope &&
        card.contains(scope) &&
        !scope.matches('[itemtype$="/VideoObject"]')
      )
        continue
      const names = [field.id, ...field.classList].filter(Boolean)
      if (suspectText(field.textContent?.trim() ?? '')) continue
      let metadata = false
      for (
        let el: Element | null = field;
        el && el !== card;
        el = el.parentElement
      ) {
        if (
          [el.id, ...el.classList].some(
            (name) =>
              features(name, false, false)[2] ||
              /^(?:meta|metadata)$/i.test(name),
          )
        ) {
          metadata = true
          break
        }
      }
      if (metadata) continue
      const strong = names.find((t) => likelyTitle(field, t))
      if (!strong && !structuralField(field, card, link, links.length)) continue
      const token = strong ?? names[0]
      if (!token || !visible(field)) continue
      if (
        field.getAttribute('title') &&
        field.getAttribute('title')?.trim() !== field.textContent?.trim()
      )
        return
      if (
        token.includes(id) ||
        card.localName.includes(id) ||
        /\d{5}/.test(token + card.localName)
      )
        return
      const byId = token === field.id
      if (
        Array.from(fields).filter((f) =>
          byId ? f.id === token : f.classList.contains(token),
        ).length !== 1
      )
        return
      const dest = strong ? choices : weak
      dest.push(byId ? { titleId: token } : { titleClass: token })
    }
    if (!choices.length) choices.push(...weak)
    if (!choices.length) continue
    if (choices.length !== 1) return
    return validateProfiles([
      {
        schema: 1,
        surface,
        cardTag: card.localName,
        ...choices[0],
        linkKind: 'watch',
      },
    ])[0]
  }
}

export const same = (a: Profile, b: Profile) =>
  a.surface === b.surface &&
  a.cardTag === b.cardTag &&
  a.titleId === b.titleId &&
  a.titleClass === b.titleClass
export function entries(raw: unknown, now = Date.now()): Entry[] {
  if (!Array.isArray(raw)) return []
  return raw
    .slice(0, 12)
    .filter(
      (e) =>
        e &&
        validateProfiles([e.profile]).length &&
        Number.isFinite(e.expires) &&
        e.expires > now &&
        Array.isArray(e.views) &&
        e.views.length <= 3 &&
        e.views.every(
          (v: unknown) => typeof v === 'string' && /^[a-f0-9-]{36}$/.test(v),
        ),
    )
}

// Empty views mark a rejected layout in cooldown. The original adapters
// and manual profiles remain available throughout validation and rollback.
export function transition(raw: unknown, event: Evidence, now = Date.now()) {
  const list = entries(raw, now)
  const { profile, view, failed } = event
  if (
    !validateProfiles([profile]).length ||
    typeof view !== 'string' ||
    !/^[a-f0-9-]{36}$/.test(view) ||
    typeof failed !== 'boolean'
  )
    throw Error('Invalid repair evidence')
  const prior = list.find((e) => same(e.profile, profile))
  if (prior?.views.length === 0) return list
  if (failed && !prior) return list
  if (!failed && (prior?.views.includes(view) || prior?.views.length === 3))
    return list
  const views = failed ? [] : [...(prior?.views ?? []), view]
  return [
    { profile, views, expires: now + (views.length === 3 ? 30 : 1) * day },
    ...list.filter((e) => !same(e.profile, profile)),
  ].slice(0, 12)
}

export function watchRepairs(
  apply: (rules: Entry[], enabled: boolean) => void,
) {
  if (typeof chrome === 'undefined' || !chrome.storage?.local) return () => {}
  let epoch = 0
  const local = chrome.storage.local
  function read() {
    const current = ++epoch
    void local
      .get(['layoutRepairs', 'autoRepair'])
      .then((data) => {
        if (epoch === current)
          apply(entries(data.layoutRepairs), data.autoRepair !== false)
      })
      .catch(() => {})
  }
  function changed(changes: Record<string, unknown>) {
    if (changes.layoutRepairs || changes.autoRepair) read()
  }
  local.onChanged.addListener(changed)
  read()
  return () => {
    epoch++
    local.onChanged.removeListener(changed)
  }
}

export function auditLayout(
  surface: Surface,
  missing: Map<string, HTMLAnchorElement>,
  total: number,
  rules: Entry[],
  report: (profile: Profile, failed: boolean) => void,
) {
  if (total < (surface === 'endscreen' ? 2 : 5) || missing.size / total <= 0.6)
    return
  const samples = [...missing.values()].slice(0, 20)
  const proposals = samples.map((link) => infer(link, surface))
  for (const { profile, views } of rules) {
    if (profile.surface !== surface || !views.length) continue
    const relevant = samples
      .map((l, i) => (l.closest(profile.cardTag) ? i : -1))
      .filter((i) => i >= 0)
    if (
      relevant.length > 0 &&
      relevant.every((i) => !proposals[i] || !same(proposals[i]!, profile))
    )
      report(profile, true)
  }
  const winner = proposals.find(
    (p) =>
      p &&
      proposals.filter((q) => q && same(q, p)).length >=
        Math.ceil(samples.length * 0.8),
  )
  if (!winner) return
  const current = rules.find((e) => same(e.profile, winner))
  if (current?.views.length === 0) return
  // Layout consistency alone also describes repeated headers. Check that
  // the proposed reader actually yields different titles across video IDs.
  const labels = new Set<string>()
  for (const [i, link] of samples.entries()) {
    const proposal = proposals[i]
    const id = videoId(link)
    if (!proposal || !same(proposal, winner) || !id) continue
    const card = readCard(link, id, surface, [winner])
    if (card) labels.add(card.title.normalize('NFKC').toLowerCase())
  }
  if (labels.size < Math.max(2, Math.ceil(samples.length * 0.6))) {
    if (current) report(winner, true)
    return
  }
  if (current?.views.length === 3) return
  report(winner, false)
}

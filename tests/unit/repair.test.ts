// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest'
import {
  infer,
  transition,
  auditLayout,
  entries,
  type Evidence,
} from '../../src/capture/health/repair'
const profile = {
  schema: 1,
  surface: 'home',
  cardTag: 'yt-future-card',
  titleId: 'new-headline',
  linkKind: 'watch',
} as const
const vote = (): Evidence => ({
  profile,
  view: crypto.randomUUID(),
  failed: false,
})
beforeEach(() => {
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue(
    new DOMRect(0, 0, 100, 50),
  )
})
afterEach(() => {
  vi.restoreAllMocks()
  document.body.replaceChildren()
})
function sample(content: string, index = 1) {
  const root = document.createElement('yt-future-card')
  root.innerHTML = '<a href="/watch?v=AAAAAAAAAA' + index + '"></a>' + content
  document.body.append(root)
  return root.querySelector('a')!
}
const good =
  '<span id="new-headline">Snow and mountains</span><span id="channel-title">Winter scenes</span>'
describe('local inference', () => {
  it('infers a constrained profile without storing titles, IDs or markup', () => {
    expect(infer(sample(good), 'home')).toStrictEqual(profile)
  })
  it.each([
    '<span id="channel-title">Only a channel</span>',
    '<button id="video-title">Press the button</button>',
    '<span id="headline" hidden>Not visible</span>',
    '<span id="headline" title="Wrong">View of the sea</span>',
    good + '<span id="other-title">Two plausible candidates</span>',
    good + '<a href="/watch?v=ZZZZZZZZZZZ"></a>',
    '<span id="headline,body">Unexpected selector</span>',
    '<span id="new-headline">12:23</span>',
  ])('rejects ambiguous or unsafe fields %s', (html) => {
    expect(infer(sample(html), 'home')).toBeUndefined()
  })
  it('requires enough cards, poor baseline and consistent fields', () => {
    const report = vi.fn()
    const samples = new Map(
      Array.from(
        { length: 5 },
        (_, i) =>
          [
            String(i),
            sample(i < 3 ? good.replace('Snow', 'Snow ' + i) : '', i),
          ] as const,
      ),
    )
    auditLayout('home', samples, 5, [], report)
    samples.set('4', sample(good, 4))
    auditLayout('home', samples, 10, [], report)
    auditLayout('home', samples, 5, [], report)
    expect(report).toHaveBeenCalledTimes(1)
    expect(report).toHaveBeenCalledWith(profile, false)
  })
})
it('deduplicates views, expires rules and cools down after rollback', () => {
  const one = vote()
  const a = transition([], one)
  expect(transition(a, one)).toEqual(a)
  const b = transition(a, vote())
  expect(b[0].views).toHaveLength(2)
  const c = transition(b, vote())
  expect(c[0].views).toHaveLength(3)
  expect(entries(c, c[0].expires)).toEqual([])
  const revoked = transition(c, { ...vote(), failed: true })
  expect(revoked[0].views).toHaveLength(0)
  expect(transition(revoked, vote())).toEqual(revoked)
  expect(transition(revoked, vote(), revoked[0].expires)[0].views).toHaveLength(
    1,
  )
  expect(() =>
    transition([], { ...one, profile: { ...profile, titleId: 'x,body' } }),
  ).toThrow()
})

it('supports a single semantic class and excludes mixed metadata classes', () => {
  const link = sample(
    '<div class="caption ytFutureTitle">Around the coast</div>',
  )
  expect(infer(link, 'sidebar')).toEqual({
    surface: 'sidebar',
    schema: 1,
    cardTag: 'yt-future-card',
    titleClass: 'ytFutureTitle',
    linkKind: 'watch',
  })
  expect(
    infer(sample('<span class="channel title">Travel channel</span>'), 'home'),
  ).toBeUndefined()
})

it('does not learn a constant label even with a convincing title ID', () => {
  const report = vi.fn()
  const samples = new Map(
    Array.from({ length: 5 }, (_, i) => [String(i), sample(good, i)] as const),
  )
  auditLayout('home', samples, 5, [], report)
  expect(report).not.toHaveBeenCalled()
  auditLayout('home', samples, 5, transition([], vote()), report)
  expect(report).toHaveBeenCalledWith(profile, true)
})

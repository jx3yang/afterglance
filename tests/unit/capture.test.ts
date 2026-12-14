// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { startCapture } from '../../src/capture'
import { monitor } from '../../src/capture/health'
import { validateProfiles, readCard } from '../../src/capture/profiles'
import type { CaptureItem } from '../../src/shared/types'

const card = (id: string) => `<ytd-rich-item-renderer>
  <a href="/watch?v=${id.repeat(11)}">Thumbnail</a>
  <a id="video-title" href="/watch?v=${id.repeat(11)}">Video ${id}</a>
  <span id="channel-name">Rail News</span>
</ytd-rich-item-renderer>`
let stop = () => {}
let items: CaptureItem[]
function start() {
  stop = startCapture((batch) => items.push(...batch), vi.fn())
}
beforeEach(() => {
  history.replaceState(null, '', '/')
  items = []
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(
    function (this: Element) {
      return new DOMRect(
        0,
        this.closest('[offscreen]') || this.hasAttribute('shelf') ? 4000 : -49,
        200,
        50,
      )
    },
  )
})
afterEach(() => {
  stop()
  document.body.replaceChildren()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('visible recommendations', () => {
  it('keeps B revealed during click navigation after a Home rerank', async () => {
    document.body.innerHTML = card('A') + '<div hidden>' + card('B') + '</div>'
    start()
    document.dispatchEvent(new MouseEvent('click'))
    history.pushState(null, '', '/watch?v=AAAAAAAAAAA')
    document.querySelector('div')!.hidden = false
    await Promise.resolve()
    document.body.innerHTML = '<div id="related">' + card('C') + '</div>'
    document.dispatchEvent(new Event('yt-navigate-finish'))
    history.pushState(null, '', '/')
    document.body.innerHTML = card('D')
    document.dispatchEvent(new Event('yt-navigate-finish'))
    await Promise.resolve()
    expect(items.map((i) => [i.title, i.surface])).toEqual([
      ['Video A', 'home'],
      ['Video B', 'home'],
      ['Video C', 'sidebar'],
      ['Video D', 'home'],
    ])
    expect(items[1].channel).toBe('Rail News')
  })
  it('skips hidden and offscreen cards until they enter view', async () => {
    document.body.innerHTML =
      '<div offscreen>' +
      card('X') +
      '</div><div style="opacity:0">' +
      card('Y') +
      '</div>'
    start()
    expect(items).toHaveLength(0)
    document.querySelector('div')!.removeAttribute('offscreen')
    window.dispatchEvent(new Event('scroll'))
    expect(items.map((i) => i.title)).toEqual(['Video X'])
    stop()
    document.body.innerHTML = card('C')
    await Promise.resolve()
    expect(items).toHaveLength(1)
  })
  it('rejects background tabs and clipped shelves until exposed', async () => {
    const state = vi
      .spyOn(document, 'visibilityState', 'get')
      .mockReturnValue('hidden')
    document.body.innerHTML =
      '<div shelf style="overflow:hidden">' + card('A') + '</div>' + card('B')
    start()
    expect(items).toHaveLength(0)
    state.mockReturnValue('visible')
    document.dispatchEvent(new Event('visibilitychange'))
    expect(items.map((i) => i.title)).toEqual(['Video B'])
    document.querySelector('div')!.style.overflow = 'visible'
    await Promise.resolve()
    expect(items.map((i) => i.title)).toEqual(['Video B', 'Video A'])
  })
  it('avoids mixed title and thumbnail identities during recycling', async () => {
    document.body.innerHTML = card('A')
    start()
    const links = document.querySelectorAll('a')
    links[0].href = '/watch?v=BBBBBBBBBBB'
    await Promise.resolve()
    expect(items).toHaveLength(1)
    links[1].href = '/watch?v=BBBBBBBBBBB'
    links[1].textContent = 'Video B'
    await Promise.resolve()
    expect(items.map((i) => i.title)).toEqual(['Video A', 'Video B'])
  })
  it('supports end screens and semantic fallback inside known regions only', () => {
    history.pushState(null, '', '/watch?v=AAAAAAAAAAA')
    document.body.innerHTML = `
      <a class="ytp-videowall-still" href="/watch?v=BBBBBBBBBBB">
        <span class="ytp-videowall-still-info-title">Walking</span>
        <span class="ytp-videowall-still-info-author">Hiker • 300 views</span></a>
      <div id="related"><div><a href="/watch?v=CCCCCCCCCCC" title="Camping"></a></div>
        <a href="https://other.test/watch?v=XXXXXXXXXXX">Wrong origin</a></div>
      <a href="/watch?v=DDDDDDDDDDD">Unrelated</a>`
    start()
    expect(items).toHaveLength(2)
    expect(items[0]).toMatchObject({
      surface: 'endscreen',
      channel: 'Hiker',
      title: 'Walking',
    })
    expect(items[1]).toMatchObject({ surface: 'sidebar', title: 'Camping' })
  })
  it('handles actual intersection events and disconnects on stop', () => {
    let notify!: (entries: Partial<IntersectionObserverEntry>[]) => void
    const disconnect = vi.fn()
    vi.stubGlobal(
      'IntersectionObserver',
      class {
        constructor(callback: typeof notify) {
          notify = callback
        }
        observe() {}
        disconnect = disconnect
      },
    )
    document.body.innerHTML = '<div offscreen>' + card('T') + '</div>'
    start()
    expect(items).toEqual([])
    document.querySelector('div')!.removeAttribute('offscreen')
    notify([{ target: document.querySelector('a')!, isIntersecting: true }])
    expect(items).toHaveLength(1)
    stop()
    expect(disconnect).toHaveBeenCalledOnce()
  })
})

it('accepts data-only profile changes and rejects selectors and unexpected fields', () => {
  const good = {
    schema: 1,
    surface: 'home',
    cardTag: 'yt-new-card',
    titleId: 'headline',
    linkKind: 'watch',
  }
  const profiles = validateProfiles([
    good,
    { ...good, titleId: 'x,body' },
    { ...good, code: 'foo' },
  ])
  expect(profiles).toEqual([good])
  document.body.innerHTML =
    '<yt-new-card><a href="/watch?v=AAAAAAAAAAA"></a><div id="headline">Travel</div></yt-new-card>'
  expect(
    readCard(document.querySelector('a')!, 'AAAAAAAAAAA', 'home', profiles)
      ?.title,
  ).toBe('Travel')
})

it('requires three distinct failed views and clears a warning after recovery', () => {
  const report = vi.fn()
  const update = monitor(report)
  for (const epoch of [1, 1, 1, 2]) update('home', epoch, 8, 1)
  update('home', 3, 0, 0)
  expect(report).not.toHaveBeenCalled()
  update('home', 4, 5, 0)
  expect(report).toHaveBeenCalledWith(expect.stringContaining('home'))
  update('home', 5, 6, 6)
  expect(report).toHaveBeenLastCalledWith('')
})

it('reads modern sidebar channels and separates end-screen titles from duration', () => {
  document.body.innerHTML = `<div id="related"><yt-lockup-view-model>
 <h3><a href="/watch?v=AAAAAAAAAAA">Rail routes</a></h3>
 <yt-content-metadata-view-model><div class="ytContentMetadataViewModelMetadataRow"><span role="text">Rail News</span></div></yt-content-metadata-view-model>
 </yt-lockup-view-model></div>
 <a class="ytp-modern-videowall-still" href="/watch?v=BBBBBBBBBBB">4:02<span class="ytp-modern-videowall-still-info-title">Alpine passes</span><span class="ytp-modern-videowall-still-info-author">Scenic Rail</span></a>`
  start()
  expect(items).toMatchObject([
    { surface: 'sidebar', title: 'Rail routes', channel: 'Rail News' },
    { surface: 'endscreen', title: 'Alpine passes', channel: 'Scenic Rail' },
  ])
})

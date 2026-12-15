// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { startCapture } from '../../src/capture'

const id = (letter: string) => letter.padStart(11, '0')
const card = (letter: string) => `<ytd-rich-item-renderer>
 <a id="video-title" href="/watch?v=${id(letter)}"><span>Video ${letter}</span></a>
 <a href="/watch?v=${id(letter)}">Thumbnail</a>
</ytd-rich-item-renderer>`
let stop = () => {}
const grid = () => document.querySelector('ytd-rich-grid-renderer')!
function start(html: string) {
  document.body.innerHTML =
    '<ytd-rich-grid-renderer>' + html + '</ytd-rich-grid-renderer>'
  const listener = vi.spyOn(window, 'addEventListener')
  const save = vi.fn(),
    missed = vi.fn()
  stop = startCapture(save, vi.fn(), undefined, missed)
  // jsdom cannot dispatch trusted clicks. Invoke the registered handler with
  // the same event shape. Playwright covers actual clicks and propagation.
  const handler = listener.mock.calls.find(
    ([name]) => name === 'click',
  )![1] as (event: MouseEvent) => void
  const click = (options: Partial<MouseEvent> = {}) =>
    handler({
      isTrusted: true,
      composedPath: () => [
        document.querySelector('span')!,
        document.querySelector('a')!,
      ],
      ...options,
    } as MouseEvent)
  return { click, save, missed }
}

beforeEach(() => {
  history.replaceState(null, '', '/')
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(
    function (this: Element) {
      return new DOMRect(0, this.closest('[offscreen]') ? 4000 : 0, 200, 50)
    },
  )
})

afterEach(() => {
  stop()
  document.body.replaceChildren()
  vi.useRealTimers()
  vi.restoreAllMocks()
})

it('snapshots only visible alternatives without duplicating normal history writes', () => {
  const { click, save, missed } = start(
    card('A') +
      card('B') +
      card('C') +
      '<div hidden>' +
      card('D') +
      '</div><div offscreen>' +
      card('E') +
      '</div>',
  )
  document
    .querySelectorAll('ytd-rich-item-renderer')[2]
    .setAttribute('offscreen', '')
  click()
  expect(missed).toHaveBeenCalledExactlyOnceWith([id('B')], expect.any(Number))
  expect(save).toHaveBeenCalledTimes(1)
})

it('includes the last glimpse in the same click and ignores the destination page', async () => {
  const { click, missed } = start(card('A'))
  click()
  const timestamp = missed.mock.calls[0][1]
  expect(missed).toHaveBeenCalledWith([], timestamp)
  history.pushState(null, '', '/watch?v=' + id('A'))
  grid().insertAdjacentHTML('beforeend', card('B'))
  await Promise.resolve()
  expect(missed).toHaveBeenLastCalledWith([id('B')], timestamp)
  document.body.innerHTML = '<div id="related">' + card('C') + '</div>'
  await Promise.resolve()
  document.dispatchEvent(new Event('yt-navigate-finish'))
  history.pushState(null, '', '/')
  document.body.innerHTML = card('D')
  await Promise.resolve()
  expect(missed).toHaveBeenCalledTimes(2)
})

it('ignores untrusted clicks and background tabs', () => {
  const { click, missed } = start(card('A') + card('B'))
  click({ isTrusted: false })
  vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
  click()
  expect(missed).not.toHaveBeenCalled()
})

it.each(['finish', 'timeout', 'new tab', 'stop'])(
  'stops extending the snapshot on %s',
  async (reason) => {
    vi.useFakeTimers()
    const { click, missed } = start(card('A') + card('B'))
    click({ ctrlKey: reason === 'new tab' })
    if (reason === 'finish')
      document.dispatchEvent(new Event('yt-navigate-finish'))
    if (reason === 'timeout') vi.advanceTimersByTime(2100)
    if (reason === 'stop') stop()
    grid().insertAdjacentHTML('beforeend', card('C'))
    await Promise.resolve()
    expect(missed).toHaveBeenCalledExactlyOnceWith(
      [id('B')],
      expect.any(Number),
    )
  },
)

it('bounds the reference list to 50 unique videos', () => {
  const { click, missed } = start(
    card('A') + Array.from({ length: 55 }, (_, i) => card(String(i))).join(''),
  )
  click()
  expect(missed.mock.calls[0][0]).toEqual(
    Array.from({ length: 50 }, (_, i) => id(String(i))),
  )
})

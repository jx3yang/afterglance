// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { startCapture } from '../../src/capture'
const id = (letter: string) => letter.repeat(11)
function card(letter: string, attr = '') {
  return `<ytd-rich-item-renderer ${attr}><a href="/watch?v=${id(letter)}" id="video-title">Video ${letter}</a></ytd-rich-item-renderer>`
}
let stop = () => {}
beforeEach(() => {
  history.replaceState(null, '', '/')
  vi.useFakeTimers()
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(
    function (this: Element) {
      return new DOMRect(0, this.closest('[offscreen]') ? 4000 : 0, 200, 50)
    },
  )
  document.body.innerHTML =
    '<ytd-rich-grid-renderer>' +
    card('A') +
    card('B') +
    card('C', 'offscreen') +
    card('D', 'hidden') +
    '</ytd-rich-grid-renderer>'
})
afterEach(() => {
  stop()
  vi.useRealTimers()
  vi.restoreAllMocks()
  document.body.replaceChildren()
})
it('records actual viewports after scrolling, preserves order, and skips repeated and background views', () => {
  const record = vi.fn()
  stop = startCapture(vi.fn(), vi.fn(), undefined, undefined, record)
  vi.advanceTimersByTime(200)
  expect(record.mock.calls[0][0]).toMatchObject({
    ids: [id('A'), id('B')],
    surface: 'home',
  })
  const cards = document.querySelectorAll('ytd-rich-item-renderer')
  cards[0].setAttribute('offscreen', '')
  cards[2].removeAttribute('offscreen')
  window.dispatchEvent(new Event('scroll'))
  vi.advanceTimersByTime(200)
  expect(record.mock.calls[1][0].ids).toEqual([id('B'), id('C')])
  window.dispatchEvent(new Event('scroll'))
  vi.advanceTimersByTime(200)
  vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
  cards[0].removeAttribute('offscreen')
  window.dispatchEvent(new Event('scroll'))
  vi.advanceTimersByTime(200)
  expect(record).toHaveBeenCalledTimes(2)
})
it('keeps the outgoing view and a late card without waiting for settled scroll', async () => {
  const listener = vi.spyOn(window, 'addEventListener')
  const record = vi.fn()
  stop = startCapture(vi.fn(), vi.fn(), undefined, vi.fn(), record)
  const click = listener.mock.calls.find(([name]) => name === 'click')![1] as (
    e: MouseEvent,
  ) => void
  click({
    isTrusted: true,
    composedPath: () => [document.querySelector('a')],
  } as MouseEvent)
  document
    .querySelector('ytd-rich-grid-renderer')!
    .insertAdjacentHTML('afterbegin', card('E'))
  await Promise.resolve()
  expect(record.mock.calls.map(([frame]) => frame.ids)).toEqual([
    [id('A'), id('B')],
    [id('E'), id('A'), id('B')],
  ])
  stop()
  vi.advanceTimersByTime(300)
  expect(record).toHaveBeenCalledTimes(2)
})

it('a clear during the settling interval cancels the pending frame', () => {
  let generation = 0
  const record = vi.fn()
  stop = startCapture(
    vi.fn(),
    vi.fn(),
    undefined,
    undefined,
    record,
    () => generation,
  )
  generation++
  vi.advanceTimersByTime(200)
  expect(record).not.toHaveBeenCalled()
})

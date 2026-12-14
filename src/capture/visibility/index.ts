// A partially exposed recommendation counts. There is deliberately no timer.
export function visible(node: Element): boolean {
  if (!node.isConnected || document.visibilityState !== 'visible') return false
  const r = node.getBoundingClientRect()
  let top = Math.max(0, r.top),
    left = Math.max(0, r.left)
  let bottom = Math.min(innerHeight, r.bottom),
    right = Math.min(innerWidth, r.right)
  if (top >= bottom || left >= right) return false
  if (node.closest('[hidden],[aria-hidden="true"],[inert]')) return false
  if (
    typeof node.checkVisibility === 'function' &&
    !node.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })
  )
    return false
  // A horizontally scrolled shelf can have cards inside the viewport but
  // outside its own clip. The synchronous click path cannot wait for IO.
  for (let el: Element | null = node; el; el = el.parentElement) {
    const s = getComputedStyle(el)
    if (s.display === 'none' || s.visibility === 'hidden' || s.opacity === '0')
      return false
    const clipX = s.overflowX || s.overflow
    const clipY = s.overflowY || s.overflow
    if (
      el === node ||
      el === document.body ||
      el === document.documentElement ||
      (!clipX && !clipY) ||
      (clipX === 'visible' && clipY === 'visible')
    )
      continue
    const bounds = el.getBoundingClientRect()
    if (clipX && clipX !== 'visible') {
      left = Math.max(left, bounds.left)
      right = Math.min(right, bounds.right)
    }
    if (clipY && clipY !== 'visible') {
      top = Math.max(top, bounds.top)
      bottom = Math.min(bottom, bounds.bottom)
    }
    if (top >= bottom || left >= right) return false
  }
  return true
}

// A rejected/unsupported pointer lock must never trap the game in a retry loop.
// In drag mode only a stationary left click breaks a block.
export function mouseLook(
  canvas: HTMLCanvasElement,
  options: {
    playing: () => boolean
    pause: () => void
    turn: (dx: number, dy: number) => void
    interact: (button: number) => void
    hint: HTMLElement
  },
) {
  let fallback = false
  let locked = false
  let attempt = 0
  let timer = 0
  let drag: { x: number; y: number; suppressBreak: boolean } | undefined

  function reset() {
    attempt++
    clearTimeout(timer)
    drag = undefined
    options.hint.hidden = true
    if (document.pointerLockElement === canvas) document.exitPointerLock()
    locked = false
  }
  function useDrag(reason?: unknown) {
    if (!options.playing() || document.pointerLockElement === canvas) return
    if (reason && !fallback) console.warn('Mouse capture unavailable. Using drag controls.', reason)
    clearTimeout(timer)
    fallback = true
    options.hint.hidden = false
  }
  function begin() {
    if (fallback) {
      useDrag()
      return
    }
    if (!canvas.requestPointerLock) {
      useDrag('Pointer lock unsupported')
      return
    }
    const request = ++attempt
    const denied = (error: unknown) => {
      if (request === attempt) useDrag(error)
    }
    timer = window.setTimeout(() => denied('Pointer lock timed out'), 1500)
    try {
      canvas.requestPointerLock()?.catch(denied)
    } catch (error) {
      denied(error)
    }
  }
  document.addEventListener('pointerlockerror', () => useDrag('Pointer lock error'))
  document.addEventListener('pointerlockchange', () => {
    if (document.pointerLockElement === canvas) {
      if (!options.playing()) {
        reset()
        return
      }
      clearTimeout(timer)
      locked = true
      drag = undefined
      options.hint.hidden = true
    } else if (locked) {
      locked = false
      if (options.playing()) options.pause()
    }
  })
  // Pointer capture keeps drags on the canvas. Mouse events report each
  // button change, including additional presses while another is held.
  canvas.onpointerdown = (e) => {
    if (fallback && options.playing() && !document.pointerLockElement)
      canvas.setPointerCapture(e.pointerId)
  }
  canvas.onmousedown = (e) => {
    if (!options.playing()) return
    if (document.pointerLockElement === canvas) {
      options.interact(e.button)
      return
    }
    if (!fallback) return
    if (e.button === 0) {
      drag = { x: e.clientX, y: e.clientY, suppressBreak: false }
    } else {
      if (drag) drag.suppressBreak = true
      options.interact(e.button)
    }
  }
  window.addEventListener('mousemove', (e) => {
    if (!options.playing()) return
    if (document.pointerLockElement === canvas) {
      options.turn(e.movementX, e.movementY)
      return
    }
    if (!drag) return
    if (!(e.buttons & 1)) {
      drag = undefined
      return
    }
    const dx = e.clientX - drag.x,
      dy = e.clientY - drag.y
    if (!drag.suppressBreak && Math.hypot(dx, dy) < 4) return
    drag.suppressBreak = true
    drag.x = e.clientX
    drag.y = e.clientY
    options.turn(dx, dy)
  })
  window.addEventListener('mouseup', (e) => {
    if (!drag || e.button !== 0) return
    const click = !drag.suppressBreak && Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 4
    drag = undefined
    if (click && options.playing()) options.interact(0)
  })
  canvas.onpointercancel = () => {
    drag = undefined
  }
  return { begin, reset }
}

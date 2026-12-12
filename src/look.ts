// A rejected/unsupported pointer lock must never trap the game in a retry loop.
// Without lock, the first click engages free look and never edits the world.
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

  let cursor: { x: number; y: number } | undefined
  let edgeX = 0
  let edgeY = 0

  function release() {
    drag = undefined
    cursor = undefined
    edgeX = edgeY = 0
    canvas.style.cursor = ''
    options.hint.hidden = true
  }
  function reset() {
    attempt++
    clearTimeout(timer)
    release()
    if (document.pointerLockElement === canvas) document.exitPointerLock()
    locked = false
  }
  function useFallback(reason?: unknown) {
    if (!options.playing() || document.pointerLockElement === canvas) return
    if (reason && !fallback) console.warn('Mouse capture unavailable. Using click-to-look.', reason)
    clearTimeout(timer)
    fallback = true
    if (cursor) return
    options.hint.textContent = 'Click to look around · P to pause'
    options.hint.hidden = false
  }
  function begin() {
    if (fallback) {
      useFallback()
      return
    }
    if (!canvas.requestPointerLock) {
      useFallback('Pointer lock unsupported')
      return
    }
    const request = ++attempt
    const denied = (error: unknown) => {
      if (request === attempt) useFallback(error)
    }
    timer = window.setTimeout(() => denied('Pointer lock timed out'), 1500)
    try {
      canvas.requestPointerLock()?.catch(denied)
    } catch (error) {
      denied(error)
    }
  }
  document.addEventListener('pointerlockerror', () => useFallback('Pointer lock error'))
  document.addEventListener('pointerlockchange', () => {
    if (document.pointerLockElement === canvas) {
      if (!options.playing()) {
        reset()
        return
      }
      clearTimeout(timer)
      locked = true
      release()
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
    if (options.playing() && document.pointerLockElement === canvas)
      options.turn(e.movementX, e.movementY)
  })
  // Use one movement stream per mode. iPad trackpads can send pointermove
  // without mousemove, while desktop browsers commonly send both.
  canvas.onpointermove = (e) => {
    if (!options.playing() || document.pointerLockElement || e.pointerType !== 'mouse') return
    if (!drag) {
      if (cursor) {
        options.turn((e.clientX - cursor.x) * 2.5, (e.clientY - cursor.y) * 2.5)
        cursor = { x: e.clientX, y: e.clientY }
        edgeX = edge(cursor.x, window.innerWidth)
        edgeY = edge(cursor.y, window.innerHeight)
        canvas.style.cursor = edgeX || edgeY ? 'move' : 'none'
      }
      return
    }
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
    if (cursor) {
      cursor = { x: drag.x, y: drag.y }
      edgeX = edgeY = 0
    }
  }
  window.addEventListener('mouseup', (e) => {
    if (!drag || e.button !== 0) return
    const click = !drag.suppressBreak && Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 4
    drag = undefined
    if (!click || !options.playing()) return
    if (cursor) {
      options.interact(0)
      return
    }
    cursor = { x: e.clientX, y: e.clientY }
    canvas.style.cursor = 'none'
    options.hint.textContent = 'Move to look · Edges keep turning · P to pause'
  })
  function leave() {
    if (!fallback || document.pointerLockElement || !options.playing()) return
    release()
    useFallback()
  }
  canvas.onpointercancel = leave
  canvas.onpointerleave = leave

  // Browsers without pointer lock cannot recenter the system cursor.
  // Continue turning in the outer strip until the pointer moves back in.
  function edge(position: number, size: number) {
    const margin = 32
    if (position < margin) return position / margin - 1
    if (position > size - margin) return 1 - (size - position) / margin
    return 0
  }
  function update(dt: number) {
    if (drag || (!edgeX && !edgeY) || !options.playing() || document.pointerLockElement) return
    options.turn(edgeX * 1100 * dt, edgeY * 1100 * dt)
  }
  return { begin, reset, update }
}

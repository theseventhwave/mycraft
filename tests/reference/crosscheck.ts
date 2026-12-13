// Independent check for the small generated maps. Pull supply from incoming
// neighbours in simultaneous rounds. Instead of finding enclosed components,
// start at leaks and mark everything a leak can reach.
import { SOURCE, ROCK, DRY, REACH, type World, type Facts } from './model.ts'

export function crosscheck(w: World): Facts {
  const { box, kind, permits } = w
  const layer = (box.max[0] - box.min[0] + 1) * (box.max[2] - box.min[2] + 1)
  let reach = Int8Array.from(kind, (k) => (k === SOURCE ? REACH : DRY))
  let holds = Uint8Array.from(kind, (k) => Number(k === ROCK))
  for (;;) {
    const grounded = (p: number) => p < box.base || holds[p - layer] === 1
    const sends = (p: number, d: number) =>
      reach[p] >= 0 && (kind[p] !== SOURCE || !!(permits[p] & (1 << d)))
    const next = reach.slice()
    const exposed = new Set<number>()
    for (const p of box.order) {
      if (kind[p] === ROCK || kind[p] === SOURCE) continue
      if (sends(p + layer, 4)) next[p] = REACH
      if (!grounded(p) || reach[p] === DRY) exposed.add(p)
      for (let d = 0; d < 4; d++) {
        const q = box.edges[p * 5 + d]
        if (q < 0 || (kind[q] === SOURCE && !grounded(q))) exposed.add(p)
        if (q >= 0 && sends(q, d ^ 1) && grounded(q)) next[p] = Math.max(next[p], reach[q] - 1)
      }
    }
    for (const p of exposed) {
      for (let d = 0; d < 4; d++) {
        const q = box.edges[p * 5 + d]
        if (q >= 0 && kind[q] !== SOURCE && kind[q] !== ROCK) exposed.add(q)
      }
    }
    const support = Uint8Array.from(kind, (k, p) =>
      Number(k === ROCK || (grounded(p) && !exposed.has(p))),
    )
    if (next.every((v, i) => v === reach[i] && support[i] === holds[i])) return { reach, holds }
    reach = next
    holds = support
  }
}

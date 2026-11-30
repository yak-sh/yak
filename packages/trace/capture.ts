import type { Event } from './mod.ts'

export type Capture = Map<string, Event>

// Each event goes to the captures rooted at it or an ancestor. A channel's
// subscribers still see the whole stream, but overlapping request captures
// share nothing unless one request's span is a child of the other.
export let collecting = () => {
  let owners = new Map<string, Capture[]>()
  let active = 0
  return {
    get active() {
      return active > 0
    },
    start: () => {
      active++
      return new Map<string, Event>()
    },
    stop: (capture: Capture) => {
      active--
      for (let id of capture.keys()) {
        let held = owners.get(id)
        if (held?.length == 1) owners.delete(id)
        else if (held) owners.set(id, held.filter((owner) => owner != capture))
      }
    },
    emit: (event: Event, roots?: Capture[]) => {
      let held = owners.get(event.id)
      if (!held) {
        let inherited = event.parent ? owners.get(event.parent) : undefined
        held = roots && inherited
          ? [...inherited, ...roots]
          : roots ?? inherited
        if (!held) return
        owners.set(event.id, held)
      }
      for (let capture of held) {
        if (event.stage == 'end' || !capture.has(event.id)) {
          capture.set(event.id, event)
        }
      }
    },
  }
}

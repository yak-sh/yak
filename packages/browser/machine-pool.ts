type Process = {
  send(data: string): void
  close(): void
  ready(): boolean
}

type Slot = {
  key: string
  process?: Process
  id?: string
}

/** Each process is assigned once. Its network allowlist and blank profile are
 * fixed before launch. One spare may use any capacity left by active runs. */
export let machinePool = (
  capacity: number,
  open: (
    hosts: string[],
    receive: (data: string) => void,
    ended: () => void,
  ) => Process,
  receive: (id: string, data: string) => void,
  ended: (id: string) => void,
  initial: string[],
) => {
  let sessions = new Map<string, Slot>()
  let spare: Slot | undefined
  let hosts = initial
  let stopped = false
  let keyOf = (hosts: string[]) => [...new Set(hosts)].sort().join(',')
  let launch = (key: string, id?: string) => {
    let slot: Slot = { key, id }
    if (id) sessions.set(id, slot)
    else spare = slot
    slot.process = open(key.split(','), (data) => {
      if (slot.id && sessions.get(slot.id) === slot) receive(slot.id, data)
    }, () => {
      if (spare === slot) spare = undefined
      if (!slot.id || sessions.get(slot.id) !== slot) return
      sessions.delete(slot.id)
      ended(slot.id)
      warm()
    })
  }
  let warm = () => {
    if (!stopped && !spare && hosts.length && sessions.size < capacity) {
      launch(keyOf(hosts))
    }
  }
  warm()
  return {
    start(id: string, requested: string[]) {
      if (sessions.has(id)) return
      if (sessions.size >= capacity) {
        ended(id)
        return
      }
      hosts = requested
      let key = keyOf(hosts)
      let ready = false
      if (spare?.key === key) {
        ready = spare.process?.ready() ?? false
        spare.id = id
        sessions.set(id, spare)
        spare = undefined
      } else {
        spare?.process?.close()
        spare = undefined
        launch(key, id)
      }
      warm()
      return ready ? 'warm' : 'starting'
    },
    send(id: string, data: string) {
      sessions.get(id)?.process?.send(data)
    },
    close(id: string) {
      sessions.get(id)?.process?.close()
    },
    stop() {
      stopped = true
      spare?.process?.close()
      for (let slot of sessions.values()) slot.process?.close()
    },
  }
}

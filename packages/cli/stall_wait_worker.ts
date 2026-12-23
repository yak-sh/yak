/// <reference no-default-lib="true" />
/// <reference lib="deno.worker" />
import { waitLog, type Watched, watchHeld } from './stall_wait.ts'
import { writesLog } from './stall_writes.ts'

let stop: (() => void) | undefined
self.onmessage = ({ data }: MessageEvent<Watched>) => {
  stop?.()
  stop = watchHeld(data.place, waitLog(data.buffer), writesLog(data.writes))
}

import { command } from '@yaks/process/command'
import * as system from '@yaks/process/system'
import { details, stalled as stopped } from './pulse.ts'
// systemd's watchdog (sd_notify(3)): a unit with `WatchdogSec=` gives its
// process `WATCHDOG_USEC` and `NOTIFY_SOCKET`, and expects `WATCHDOG=1` at
// least that often; one that goes quiet is stopped, its stop is reported as
// any failure is (./yak-unit-failure.conf), and `Restart=on-failure` starts it
// again (./yak-unit-watchdog.conf). The ping rides this process's main thread
// on its own timer, so a thread held for good goes quiet with it, as a worker
// spinning at a full core did with every lease it held run out. A thread that
// still runs timers while a loop it must keep turning has stopped (./pulse.ts)
// goes quiet too: a worker whose pool stopped passing, its leases lapsed and
// nothing it owed run, served a day's knocks to nobody while its timers ran.

/// every('180000000') -> 60000
/// every('3000') -> 1
/// every(undefined) -> undefined
/// every('0') -> undefined
/** How often to ping, in ms: a third of the watchdog's interval, so a ping
 * late by a held moment still lands; none when the unit sets no watchdog. */
export let every = (usec?: string): number | undefined => {
  let ms = Number(usec) / 1000
  return ms > 0 ? Math.max(1, Math.floor(ms / 3)) : undefined
}

/** Ping systemd's watchdog while this process's main thread runs and every
 * loop it must keep turning turns (`stalled` names those that stopped), where
 * its unit asks for one. `notify` sends one ping (default: `systemd-notify`,
 * which waits for systemd to take it); a ping that fails is told once, and so
 * is each time the pings stop for a stalled loop. Answers the function that
 * stops pinging. */
export let watchdog = (
  env: (name: string) => string | undefined = system.env.get,
  notify: () => Promise<boolean> = ping,
  report: (error: unknown) => void = console.error,
  stalled: () => string[] = stopped,
): () => void => {
  let ms = every(env('WATCHDOG_USEC'))
  if (!ms || !env('NOTIFY_SOCKET')) return () => {}
  let told = false
  let quiet = false
  let beat = () => {
    let late = stalled()
    if (late.length) {
      if (!quiet) {
        let evidence = details(late)
        report(Error(
          `${
            late.join(', ')
          } stopped turning: the watchdog stops pinging, so systemd restarts this process` +
            (evidence.length ? `\n${evidence.join('\n')}` : ''),
        ))
      }
      quiet = true
      return
    }
    quiet = false
    void notify().then((ok) => {
      if (ok || told) return
      told = true
      report(Error('systemd-notify did not take a watchdog ping'))
    }, (error) => {
      if (told) return
      told = true
      report(error)
    })
  }
  beat()
  let timer = setInterval(beat, ms)
  return () => clearInterval(timer)
}

let ping = async () =>
  (await command('systemd-notify', {
    args: ['WATCHDOG=1'],
    stdout: 'null',
    stderr: 'null',
  }).output()).success

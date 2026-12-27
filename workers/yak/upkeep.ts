// The work @yaks/billing's schedules ask of this Worker (@yaks/billing/effects
// `Upkeep`): it needs the phone companies, the vault and the letters, whose
// keys stay here. Each failure is answered as data, so another Worker may ask.
import type { Upkeep } from '@yaks/billing/effects'
import type { Backup, Erasures, Kills, Trash } from '@yaks/directory/effects'
import type { AppUpkeep } from '@yaks/platform/app-upkeep'
import type { Pages } from '@yaks/directory/pages-effects'
import type { Seats } from '@yaks/directory/seats-effects'
import { purge } from '@yaks/workerd/purge'
import { ended } from '@yaks/workerd/ended'
import type { Env } from './env.ts'
import { ledgerOf } from './visit.ts'
import { waits } from '@yaks/directory/maintenance'

export let upkeep = (env: Env): Upkeep => ({
  month: (line, at) =>
    ended(async () => {
      let { month } = await import('@yaks/phone/number-upkeep')
      let { keeping } = await import('./numbers.ts')
      await month(keeping(env), line, new Date(at))
    }, waits),
  release: (row, at) =>
    ended(async () => {
      let { finishRelease } = await import('@yaks/phone/number-release')
      let { keeping } = await import('./numbers.ts')
      await finishRelease(keeping(env), row, new Date(at))
    }, waits),
  trials: (at) =>
    ended(async () => {
      let { trials } = await import('./billing.ts')
      let n = await trials(env, new Date(at))
      if (n) console.log(`yak-trial: ${n} spaces`)
    }, waits),
  reading: (at) =>
    ended(async () => {
      let { reading } = await import('./usage.ts')
      let found = await reading(env, new Date(at))
      console.log(`yak-meter: ${found.length} spaces to measure at ${at}`)
      return found
    }, waits),
  space: (reading, at) =>
    ended(async () => {
      let { metered } = await import('./usage.ts')
      await metered(env, reading, new Date(at))
    }, waits),
  numbers: (at) =>
    ended(async () => {
      let now = new Date(at)
      let { expired } = await import('./model-spend.ts')
      let n = await expired(env, now)
      if (n) console.log(`yak-meter: ${n} expired model holds released`)
      let { allowed, minutes, orders, pointed } = await import(
        '@yaks/phone/number-upkeep'
      )
      let { keeping } = await import('./numbers.ts')
      let host = keeping(env)
      await orders(host, now)
      await minutes(host, now)
      await allowed(host, now)
      await pointed(host)
      let { relisted } = await import('./operator-line.ts')
      await relisted(env)
      let { expireReferences } = await import('@yaks/selling/reference-files')
      await expireReferences(env.BLOBS, now.getTime())
      let { forgotten } = await import('@yaks/visits/arrivals')
      await forgotten(ledgerOf(env), now)
    }, waits),
})

/** The directory's trash pass (@yaks/directory/effects `Trash`). */
export let trash = (env: Env): Trash => ({
  due: (at) =>
    ended(async () => {
      let { trashDue } = await import('./erase.ts')
      return await trashDue(env, new Date(at))
    }, waits),
  collect: (piece, at) =>
    ended(async () => {
      let { trashed } = await import('./erase.ts')
      if (await trashed(env, piece, new Date(at))) {
        console.log(`yak-trash: ${piece.kind} ${piece.eid} went`)
      }
    }, waits),
})

/** The directory's kill sweep (@yaks/directory/effects `Kills`). */
export let kills = (env: Env): Kills => ({
  swept: (through) =>
    ended(async () => {
      let { swept } = await import('@yaks/directory/kills')
      return await swept(env, through, env.CLOCK?.now() ?? Date.now())
    }, waits),
})

/** The nightly backup and the erasures it leaves out (@yaks/directory/effects
 * `Backup`, `Erasures`). */
export let backups = (env: Env): Backup & Pick<Erasures, 'exclude'> => ({
  step: () =>
    ended(async () => {
      if (env.BACKUP != '1') return { more: false }
      let [{ step }, { nightlyBackup }, { backupHost }] = await Promise.all([
        import('@yaks/backup/nightly'),
        import('@yaks/directory/nightly-backup'),
        import('./backup.ts'),
      ])
      return await step(nightlyBackup(await backupHost(env)))
    }, waits),
  exclude: (event) =>
    ended(async () => {
      let [{ publisher }, { backupTarget }] = await Promise.all([
        import('@yaks/directory/nightly-backup'),
        import('./backup.ts'),
      ])
      await publisher(await backupTarget(env))(event)
    }, waits),
})

/** The edge purge a directory write owes (@yaks/directory/pages-effects). */
export let pages = (env: Env): Pages => ({
  purge: (tags) => ended(() => purge(env.PURGER, tags), waits),
})

/** What a seat moving owes (@yaks/directory/seats-effects). */
export let seats = (env: Env): Seats => ({
  reseated: (space) =>
    ended(async () => {
      if (!env.BUILDER) return
      let { reseated } = await import('./build-door.ts')
      await reseated(env, space)
    }, waits),
  ownersLeft: (space, left) =>
    ended(async () => {
      let { ownersLeft } = await import('@yaks/phone/number-voice')
      let { keeping } = await import('./numbers.ts')
      await ownersLeft(keeping(env), space, left)
    }, waits),
})

/** What an app's store owes its directory, its space's other apps and
 * Realtime (@yaks/platform/app-upkeep). */
export let appUpkeep = (env: Env): AppUpkeep => ({
  formed: (app) =>
    ended(async () => {
      let { formed } = await import('./forms-host.ts')
      await formed(env, app, env.CLOCK?.now() ?? Date.now())
    }, waits),
  registered: (app, via) =>
    ended(async () => {
      let { contributed } = await import('@yaks/identity/attribution')
      await contributed(ledgerOf(env), via, app)
    }, waits),
  mourned: (app, died) =>
    ended(async () => {
      let { mourned } = await import('./deaths.ts')
      await mourned(env, app, died)
    }, waits),
  withdrew: (app) =>
    ended(async () => {
      let { withdrew } = await import('./withdrawn.ts')
      await withdrew(env, app)
    }, waits),
  closed: (row) =>
    ended(async () => {
      let { closeCall } = await import('@yaks/serving/app-rtc')
      await closeCall(env, row)
    }, waits),
})

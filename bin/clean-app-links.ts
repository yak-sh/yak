#!/usr/bin/env -S deno run --allow-net=127.0.0.1:5176 --allow-env=YAKS_ZONE,YAKS_TIMING
// Report by default. Pass --release to publish changes as regular versions.
// With no target, scan every live app. A target is written as space/app.

import { FORWARDED } from '@yaks/cli/account-forward'
import { rpc, storeQuery, valueOf } from '../packages/admin/api.ts'

type Row = {
  entity: { eid: string }
  app?: { slug: string; space: string; version?: number }
  space?: { slug: string }
}
type Report = {
  deployed: boolean
  version: number
  files: { path: string; count: number }[]
  skipped: { path: string; href: string; reason: string }[]
}

// The private service supplies the platform-admin standing without giving this
// process a token, and the connector stays open across the inventory and app calls.
let admin = FORWARDED + 'http://127.0.0.1:5176'
let ask = rpc(admin)

let census = async (kind: 'app' | 'space') => {
  let rows: Row[] = [], after = ''
  let limit = 250
  do {
    let page = await storeQuery(admin, 'yak/platform', [
      `.${kind}&!trashed`,
      `.fields=${kind}`,
      `.limit=${limit}`,
      '.order=entity.eid',
      ...after ? [after] : [],
    ]) as Row[]
    rows.push(...page)
    after = page.length < limit ? '' : `.after=${page.at(-1)!.entity.eid}`
  } while (after)
  return rows
}

let inventory = async () => {
  let [apps, spaces] = await Promise.all([census('app'), census('space')])
  let slugs = new Map(spaces.map((row) => [row.entity.eid, row.space!.slug]))
  return apps.flatMap(({ app }) => {
    let space = app && slugs.get(app.space)
    return app?.version && space ? [`${space}/${app.slug}`] : []
  }).sort()
}

let checked = async (target: string, release: boolean) => {
  let [space, app, extra] = target.split('/')
  if (!space || !app || extra != null) throw Error('expected space/app')
  let run = async (mode: string, base?: number) => {
    let call = () =>
      ask('tools/call', {
        name: 'app_deploy',
        arguments: {
          space,
          app,
          clean_page_links: mode,
          ...base == null ? {} : { base },
        },
      })
    let result = valueOf(await call())
    while (result?.running === true) result = valueOf(await call())
    if (!Array.isArray(result?.files)) {
      throw Error('the platform did not return a page-link report')
    }
    return result as Report
  }
  let report = await run('report')
  if (release && report.files.length) {
    report = await run('release', report.version)
  }
  console.log(JSON.stringify({ target, ...report }))
}

let targets = Deno.args.filter((arg) => arg != '--release')
let release = Deno.args.includes('--release')
let todo = targets.length ? [...new Set(targets)] : await inventory()
let failed = 0
let next = 0
await Promise.all(Array.from({ length: Math.min(4, todo.length) }, async () => {
  for (let index = next++; index < todo.length; index = next++) {
    let target = todo[index]
    try {
      await checked(target, release)
    } catch (error) {
      failed++
      console.log(JSON.stringify({ target, error: String(error) }))
    }
  }
}))
if (failed) Deno.exitCode = 1

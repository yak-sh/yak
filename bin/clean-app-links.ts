#!/usr/bin/env -S deno run --allow-run=yak
// Report by default. Pass --release to publish changes as regular versions.
// With no target, scan every live app. A target is written as space/app.

type Row = {
  entity: { eid: string }
  app?: { slug: string; space: string; version?: number }
  space?: { slug: string }
  content?: { body: string }
  refusal?: { code: string }
  output?: { value?: Report }
}
type Report = {
  deployed: boolean
  version: number
  files: { path: string; count: number }[]
  skipped: { path: string; href: string; reason: string }[]
}

let yak = async (...args: string[]): Promise<Row[]> => {
  let result = await new Deno.Command('yak', {
    args: [...args, '--as', 'admin', '--json'],
    stdout: 'piped',
    stderr: 'piped',
  }).output()
  let decode = new TextDecoder()
  let output = decode.decode(result.stdout).trim()
  if (!output) {
    throw Error(
      decode.decode(result.stderr).trim() ||
        `yak exited ${result.code} without a reply`,
    )
  }
  let rows = JSON.parse(output).result as Row[]
  let refusal = rows.find((row) => row.refusal)
  if (refusal || !result.success) {
    throw Error(refusal?.content?.body ?? `yak exited ${result.code}`)
  }
  return rows
}

let census = async (kind: 'app' | 'space') => {
  let rows: Row[] = [], after = ''
  let limit = 250
  do {
    let page = await yak(
      'admin',
      'query',
      'yak/platform',
      `.${kind}&!trashed`,
      `.fields=${kind}`,
      `.limit=${limit}`,
      '.order=entity.eid',
      ...after ? [after] : [],
    )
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
  let at = [`space=${space}`, `app=${app}`]
  let run = async (mode: string, ...args: string[]) => {
    let [row] = await yak(
      'app_deploy',
      ...at,
      `clean_page_links=${mode}`,
      ...args,
    )
    let result = row?.output?.value
    if (!result?.files) {
      throw Error('the platform did not return a page-link report')
    }
    return result
  }
  let report = await run('report')
  if (release && report.files.length) {
    report = await run('release', `base=${report.version}`)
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

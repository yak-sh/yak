#!/usr/bin/env -S deno run -A
// The independent build door uses the workspace's pinned Wrangler package
// and deploys the tracker alone.
import { wrangling } from '@yaks/cloudflare/wrangler'
import { fileURLToPath } from 'node:url'
import { installed } from '@yaks/cli/dependencies'

export let root = fileURLToPath(new URL('./', import.meta.url)).replace(
  /\/$/,
  '',
)
export let ready = () => installed()
export let run = async (args: string[]): Promise<number> => {
  await ready()
  return (await wrangling(root)(args).spawn().status).code
}
if (import.meta.main) Deno.exit(await run(Deno.args))

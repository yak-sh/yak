#!/usr/bin/env -S deno run -A
// The executor's deploy door: @yaks/cloudflare/release, told which Worker.
import { release } from '@yaks/cloudflare/release'
import { installed } from '@yaks/cli/dependencies'
import * as system from '@yaks/process/system'
import { fileURLToPath } from 'node:url'

export let run = async (args: string[]): Promise<number> => {
  await installed()
  return await release({
    root: fileURLToPath(new URL('.', import.meta.url)).replace(/\/$/, ''),
    tag: 'model-bundle',
    needs: { binding: 'KERNEL', service: 'yak', entrypoint: 'ModelHost' },
  }, args)
}

if (import.meta.main) system.exit(await run(system.args))

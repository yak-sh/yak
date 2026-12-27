// Writes what this Worker's connector answers @yaks/connector/capture's corpus
// as one JSON file, to diff against another checkout's.
//
//   deno run -A workers/yak/connector-capture.ts out.json
import { capture } from '@yaks/connector/capture'
import * as io from '@yaks/file/io'
import * as system from '@yaks/process/system'
import { kernel, seed } from './probe.ts'

let k = await kernel()
let { cookie } = await seed(k, [{ slug: 'capture', apps: ['notes'] }])
let heard = await capture((path, init) => k.at(k.host, path, init), cookie)
io.writeTextFileSync(system.args[0], JSON.stringify(heard, null, 2) + '\n')
system.exit(0)

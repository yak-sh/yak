// The kernel's modules under Deno, with the compatibility flags wrangler.toml
// gives the Worker: the OAuth provider identity.ts is built on imports
// `cloudflare:workers`, and learns from a flag whether it may fetch a client's
// metadata document (identity.ts `cimd`). The in-process kernel (probe.ts)
// imports this, so it serves sign-in under any runner; the test runner
// preloads it too (bin/test-runtime.ts), for modules that import the name
// statically.
import * as io from '@yaks/file/io'
import { parse } from 'smol-toml'
import { workersRuntime } from '../../packages/workerd/resolve_testing.ts'

workersRuntime(() =>
  (parse(
    io.readTextFileSync(new URL('./wrangler.toml', import.meta.url)),
  ) as { compatibility_flags: string[] }).compatibility_flags
)

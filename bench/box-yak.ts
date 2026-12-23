/** Run the checkout's CLI without the installed launcher's runtime snapshot.
 * The benchmark measures command execution, not dependency installation or
 * runtime-slot maintenance, which require permissions its children lack. */
import { main } from '../packages/cli/main.ts'

Deno.exit(await main(Deno.args))

// The compiler's binding in memory (not part of the published package).
import { compiled, strip } from './strip.ts'

/**
 * The compiler as a Worker binds it: it strips TypeScript with sucrase, as
 * the Worker in front of the container does, and answers a compile job as
 * `compile` says, by default with a compiler that cannot be reached.
 */
export let compiler = (
  compile: (req: Request) => Promise<Response> = () =>
    Promise.resolve(new Response('no compiler here', { status: 500 })),
): {
  fetch: (req: Request) => Promise<Response>
  strip: typeof strip
  compiled: typeof compiled
  warm: () => Promise<void>
} => ({
  fetch: compile,
  strip,
  compiled,
  warm: () => Promise.resolve(),
})

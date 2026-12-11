/** How long the worker waited on each call to its bindings, said in the
 * answer's `x-app-timing` header in Server-Timing's form, beside the
 * platform's own Server-Timing (which takes the place of an app's): a slow
 * page names the hop it waited on. */

export let TIMING = 'x-app-timing'

type Binding = {
  fetch: (path: string, init?: RequestInit) => Promise<Response>
}

// What a call asked for, short: its path, and the first component a query
// names, never a value it was given.
let said = (path: string) => {
  let url = new URL(path, 'https://app.invalid')
  let q = url.searchParams.get('q')?.split(/[&\s=]/)[0]
  return (url.pathname + (q ? ' ' + q : '')).replace(/["\\]/g, '').slice(0, 60)
}

/** `env` with each of its `names` bindings timed into `spans`. */
export let timed = <E>(env: E, names: string[], spans: string[]): E => {
  let calls = 0
  let wrap = (name: string, binding: Binding): Binding => ({
    fetch: async (path, init) => {
      let at = performance.now(), n = ++calls
      try {
        return await binding.fetch(path, init)
      } finally {
        let took = Math.round(performance.now() - at)
        spans.push(`${name}${n};dur=${took};desc="${said(path)}"`)
      }
    },
  })
  let bound = { ...env } as Record<string, unknown>
  for (let name of names) {
    let binding = bound[name] as Binding | undefined
    if (binding?.fetch) bound[name] = wrap(name.toLowerCase(), binding)
  }
  return bound as E
}

/** `response` saying `spans` and the whole worker's time. */
export let saying = (response: Response, spans: string[], took: number) => {
  let said = new Response(response.body, response)
  for (let span of [...spans, `app;dur=${Math.round(took)}`]) {
    said.headers.append(TIMING, span)
  }
  return said
}

// Combine reads from one invocation into a single object request.
export let EPOCH: string = 'x-yak-directory-revision'
export let READS: string = '/reads'

export type ReadBatchOptions = {
  elapsed: <T>(name: string, run: () => Promise<T>, what?: string) => Promise<T>
  waiting: ReadBatchOptions['elapsed']
  invocationKey: () => object | undefined
  turn: () => Promise<void>
  /** Requests which need an individual response, even inside a batch scope. */
  direct?: (request: Request) => boolean
}

export type Fetcher = {
  fetch(req: Request, init?: Pick<RequestInit, 'signal'>): Promise<Response>
}

let ROOM = 8_000

/** Reads a host invocation asks in one turn travel as one trip, with a
 * response body for each caller. A directory client can outlive its first
 * request, and a timing tally can span invocations. Each
 * queue belongs to the invocation that owns its response bodies. Outside an
 * invocation, or when the store answers 404 to the batch route, reads go
 * individually. */
export let gatherReads = (
  { elapsed, waiting, invocationKey, turn, direct }: ReadBatchOptions,
): (via: Fetcher) => Fetcher =>
(via) => {
  type Asked = {
    req: Request
    q: string
    answer: (r: Response) => void
    fail: (e: unknown) => void
  }
  let queues = new WeakMap<object, Map<string, Asked[]>>()
  let fetch = (req: Request) =>
    waiting('directory_batch_send_wait', () => via.fetch(req))
  let single = ({ req, answer, fail }: Asked) => fetch(req).then(answer, fail)
  // A batch can carry a refusal from an older store. The single-query door
  // can distinguish an invalid line from a word the store has yet to load.
  let refusedRead = ({ status, body }: ReadAnswer) =>
    status == 400 && ['Unknown', 'Unsupported'].includes(refusalName(body))
  let send = async (asked: Asked[]) => {
    if (asked.length == 1) return await single(asked[0])
    let url = new URL(READS, asked[0].req.url)
    for (let { q } of asked) url.searchParams.append('q', q)
    try {
      let r = await fetch(
        new Request(url, { headers: asked[0].req.headers }),
      )
      if (r.status == 404) {
        await r.body?.cancel()
        return void await Promise.all(asked.map(single))
      }
      if (!r.ok) {
        let body = await r.text()
        for (let { answer } of asked) answer(new Response(body, r))
        return
      }
      let answers = await elapsed(
        'directory_batch_body_wait',
        () => r.json() as Promise<ReadAnswer[]>,
        `reads of ${asked.length}`,
      )
      await Promise.all(asked.map(async (one, n) => {
        let { status, epoch, body } = answers[n]
        if (refusedRead(answers[n])) return await single(one)
        one.answer(
          new Response(body, {
            status,
            headers: {
              'content-type': 'application/json',
              ...epoch == null ? {} : { [EPOCH]: epoch },
            },
          }),
        )
      }))
    } catch (e) {
      for (let { fail } of asked) fail(e)
    }
  }
  let flush = (asked: Asked[]) => {
    let trip: Asked[] = [], room = ROOM
    for (let one of asked) {
      let size = encodeURIComponent(one.q).length + 3
      if (trip.length && size > room) {
        void send(trip)
        trip = [], room = ROOM
      }
      trip.push(one)
      room -= size
    }
    void send(trip)
  }
  return {
    fetch: (req: Request) => {
      let url = new URL(req.url)
      let q = url.searchParams.get('q')
      if (
        req.method != 'GET' || url.pathname != '/query' || q == null ||
        direct?.(req)
      ) return via.fetch(req)
      let owner = invocationKey()
      if (!owner) return via.fetch(req)
      let queued = queues.get(owner)
      if (!queued) queues.set(owner, queued = new Map())
      // The batch sends one set of headers for every line. Keep callers with
      // different authorization, routing, or revision headers apart.
      let key = JSON.stringify([url.origin, [...req.headers]])
      let at = queued.get(key)
      if (!at) queued.set(key, at = [])
      return new Promise<Response>((answer, fail) => {
        if (!at.length) {
          void waiting(
            'directory_batch_turn_wait',
            turn,
          )
            .then(() => {
              queued.delete(key)
              flush(at)
            }, (error) => {
              queued.delete(key)
              for (let { fail } of at) fail(error)
            })
        }
        at.push({ req, q, answer, fail })
      })
    },
  }
}
/** One line of a READS answer: what `/query` would have answered it. */
export type ReadAnswer = { status: number; epoch: string | null; body: string }

/** The READS answer for what `/query` answered each line. A reset is the
 * store's, not one line's, so it fails the whole trip: only the trip's answer
 * reaches the door that sends it again (door.ts `thrown`). */
export let readsAnswer = async (
  lines: Response[],
  reset?: (answer: Response) => unknown | Promise<unknown>,
): Promise<Response> => {
  if (reset) { for (let line of lines) if (await reset(line)) return line }
  return Response.json(
    await Promise.all(lines.map(async (line): Promise<ReadAnswer> => ({
      status: line.status,
      epoch: line.headers.get(EPOCH),
      body: await line.text(),
    }))),
  )
}
let refusalName = (text: string): string => {
  try {
    let { error } = JSON.parse(text)
    if (typeof error == 'string') return error
  } catch { /* Some older refusals are plain text. */ }
  return ''
}

/** Answer each `/reads?q=…` line over the same door as `/query`. A host can
 * identify a response that must fail and retry the entire batch. */
export let readBatch = async (
  request: Request,
  query: (request: Request) => Response | Promise<Response>,
  reset?: (answer: Response) => unknown | Promise<unknown>,
): Promise<Response> => {
  let url = new URL(request.url)
  let answers: Response[] = []
  for (let q of url.searchParams.getAll('q')) {
    let line = new URL('/query', url)
    line.searchParams.set('q', q)
    answers.push(await query(new Request(line, { headers: request.headers })))
  }
  let answer = await readsAnswer(answers, reset)
  let revision = Math.max(
    0,
    ...answers.map((r) => Number(r.headers.get(EPOCH))),
  )
  answer.headers.set(EPOCH, String(revision))
  return answer
}

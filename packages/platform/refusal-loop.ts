import type { Bundle, Comp } from '@yaks/graph'
import type { Keys } from '@yaks/durable-object/keys'

type Streak = { signature: string; count: number; at: number }
type Streaks = [string, Streak][]
export type Attempt = { lane: string; signature?: string }

let WARN = 3
let STOP = 5
let AGE = 10 * 60_000
let KEPT = 64

let canonical = (value: unknown): unknown =>
  Array.isArray(value)
    ? value.map(canonical)
    : value && typeof value == 'object'
    ? Object.fromEntries(
      Object.entries(value).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)
        .map(([key, item]) => [key, canonical(item)]),
    )
    : value

/** Argument order in a JSON object does not change a call. */
export let refusalSignature = (
  args: unknown,
  code: string,
  message: string,
): string => JSON.stringify([canonical(args ?? {}), code, message])

let again = (
  was: Streak | undefined,
  signature: string,
  at: number,
): Streak => ({
  signature,
  count: was?.signature == signature && at - was.at < AGE ? was.count + 1 : 1,
  at,
})

/** One person's connector streaks, shared across Worker isolates. */
export let refusalWire = (
  keys: Pick<Keys, 'get' | 'put'>,
  now: () => number,
): (attempt: Attempt) => Promise<boolean> => {
  let key = 'refusal streaks'
  let saved: Streaks | undefined
  let tail = Promise.resolve<unknown>(undefined)
  return ({ lane, signature }) => {
    let next = tail.then(async () => {
      saved ??= await keys.get<Streaks>(key) ?? []
      let previous = saved.find(([name]) => name == lane)?.[1]
      if (!previous && !signature) return false
      let at = now()
      let streak = signature ? again(previous, signature, at) : undefined
      let kept = saved.filter(([name, was]) =>
        name != lane && at - was.at < AGE
      )
      if (streak) kept.push([lane, streak])
      kept = kept.slice(-KEPT)
      await keys.put(key, kept)
      saved = kept
      return (streak?.count ?? 0) >= WARN
    })
    tail = next.catch(() => {})
    return next
  }
}

export let STOP_RETRY: string =
  'Stop retrying this exact call. Change the arguments, follow the refusal’s guidance, or report what is blocking you.'

let comp = (row: Bundle, name: string) => row[name] as Comp | undefined

/** Whether this turn's tool results are repeating the same refusal. */
export let operatorRefusal = (entries: Bundle[]): string | undefined => {
  let calls = new Map<string, Comp>()
  let streaks = new Map<string, Streak & { body: string }>()
  for (let row of entries) {
    let call = comp(row, 'call')
    if (call) calls.set(row.entity.eid, call)
    let result = calls.get(String(comp(row, 'result')?.call ?? ''))
    if (!result) continue
    let lane = String(result.name ?? result.to)
    let code = comp(row, 'refusal')?.code
    if (!code) {
      streaks.delete(lane)
      continue
    }
    let body = String(comp(row, 'content')?.body ?? '')
    let streak = again(
      streaks.get(lane),
      refusalSignature(result.args, String(code), body),
      Date.parse(String(comp(row, 'created')?.at ?? '')) || 0,
    )
    streaks.set(lane, { ...streak, body })
  }
  return [...streaks.values()].find((streak) => streak.count >= STOP)?.body
}

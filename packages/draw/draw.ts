// An agent's own pictures: one door, `image_draw`, that draws small unless
// asked to proof, holds each drawing to its session's budget, says what the
// drawing cost and what the session has spent, and keeps a `drawing` row with
// its `cost` so the spend is read in the graph rather than on the bill. The
// mock draws for free. The key is the box's own, so no agent mints one.

/** The image model a drawing is made with unless it names another. */
export let MODEL = 'gpt-image-2.6-sunburst'

/** The box's key for drawings, in its vault: a service account of OpenAI's
 * "yak image pilot" project, which allows image models only. */
export let KEY = 'OPENAI_DRAW_KEY'

/** The box's service account for Google's image model, on its Google Cloud
 * credits. */
export let GOOGLE_KEY = 'GOOGLE_VERTEX_SERVICE_ACCOUNT'

/** The dollars a session spends on drawings unless it names a budget. */
export let BUDGET = 5

/** The most drawings at full quality a session makes on the default budget:
 * a few to proof the quality. A session that names a budget, as a customer's
 * book does, draws full quality within it. */
export let PROOF = 3

/** The fewest pixels the image model draws. A smaller size is refused by the
 * model as below its minimum pixel budget. */
export let MIN_PIXELS = 655_360

let round16 = (n: number) => Math.max(16, Math.round(n / 16) * 16)
let up16 = (n: number) => Math.max(16, Math.ceil(n / 16) * 16)
let fmt = (w: number, h: number) => `${w}x${h}`

/// atLeast(512, 512) -> [816, 816]
/// atLeast(2400, 3040) -> [2400, 3040]
/** A size grown to the model's minimum pixel budget, keeping its shape, each
 * side a multiple of 16 as the image models take it. A size already at the
 * minimum stays as it is. */
export let atLeast = (w: number, h: number): [number, number] => {
  if (w * h >= MIN_PIXELS) return [w, h]
  let g = Math.sqrt(MIN_PIXELS / (w * h))
  return [up16(w * g), up16(h * g)]
}

/// atMost(2400, 3040, 2048 * 2048) -> [1792, 2304]
/// atMost(1808, 2288, 2048 * 2048) -> [1792, 2272]
/// atMost(2560, 1600, 2048 * 2048) -> [2560, 1600]
/** A size shrunk to at most `most` pixels in all, keeping its shape, each side
 * a multiple of 32. A size within it, counting each side rounded up to a
 * multiple of 32, stays as it is. */
export let atMost = (w: number, h: number, most: number): [number, number] => {
  let up = (n: number) => Math.ceil(n / 32) * 32
  if (up(w) * up(h) <= most) return [w, h]
  let k = Math.min(1, Math.sqrt(most / (w * h)))
  let down = (n: number) => Math.max(32, Math.floor(n * k / 32) * 32)
  return [down(w), down(h)]
}

/// tiny('2784x2176') -> '1024x800'
/// tiny('640x480') -> '944x704'
/// tiny('512x512') -> '816x816'
/** A picture's size shrunk to at most `long` pixels on its longer side, then
 * grown to the model's minimum pixel budget if it falls below it, each side a
 * multiple of 16 as the image models take it. */
export let tiny = (size: string, long = 1024): string => {
  let [w, h] = size.split('x').map(Number)
  let k = Math.min(1, long / Math.max(w, h))
  return fmt(...atLeast(round16(w * k), round16(h * k)))
}

/** How a drawing is made: small and cheap, or at full quality to proof. */
export type Look = { quality: string; size: string }

/// look('2400x3040', false) -> { quality: 'low', size: '816x1024' }
/// look('2400x3040', true) -> { quality: 'max', size: '2400x3040' }
/// look('512x512', true) -> { quality: 'max', size: '816x816' }
/// look('2400x3040', false, 'medium') -> { quality: 'medium', size: '2400x3040' }
/// look('2400x3040', true, undefined, 2048 * 2048) -> { quality: 'max', size: '1792x2304' }
/** A drawing's quality and size: Jeff's "Use tiny images if you want the
 * whole book. Use few images if you want to proof the quality". A proof is
 * drawn at the requested size, grown to the minimum if it falls below it, and
 * so is a drawing that names its quality, to compare one with another. Either
 * is shrunk to `most`, the most pixels its model draws, where it has one. */
export let look = (
  size: string,
  proof: boolean,
  quality?: string,
  most = Infinity,
): Look => {
  let small = !proof && !quality
  let [w, h] = (small ? tiny(size) : size).split('x').map(Number)
  return {
    quality: small ? 'low' : quality ?? 'max',
    size: fmt(...atMost(...atLeast(w, h), most)),
  }
}

/** What a session's drawings so far have spent, and how many were full
 * quality, from their rows' `cost.dollars` and `drawing.quality`. */
export let spentBy = (
  rows: Record<string, unknown>[],
): { dollars: number; proofs: number } => ({
  dollars: rows.reduce((n, r) => n + (Number(r['cost.dollars']) || 0), 0),
  proofs: rows.filter((r) => r['drawing.quality'] == 'max').length,
})

/** Why a session may not draw this at full quality, or nothing when it may. */
export let unproofed = (
  proofs: number,
  named: boolean,
): string | undefined =>
  named || proofs < PROOF
    ? undefined
    : `This session drew ${proofs} pictures at full quality. Proof a few; draw the rest small (no proof), or with mock for free, or name the budget a customer's book needs.`

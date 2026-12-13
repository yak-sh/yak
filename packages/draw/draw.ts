// An agent's own pictures: one door, `image_draw`, that draws small unless
// asked to proof, holds each drawing to its session's budget, says what the
// drawing cost and what the session has spent, and keeps a `drawing` row with
// its `cost` so the spend is read in the graph rather than on the bill. The
// mock draws for free. The key is the box's own, so no agent mints one.

/** The image model a drawing is made with. */
export let MODEL = 'gpt-image-2.6-sunburst'

/** The box's key for drawings, in its vault: a service account of OpenAI's
 * "yak image pilot" project, which allows image models only. */
export let KEY = 'OPENAI_DRAW_KEY'

/** The dollars a session spends on drawings unless it names a budget. */
export let BUDGET = 5

/** The most drawings at full quality a session makes on the default budget:
 * a few to proof the quality. A session that names a budget, as a customer's
 * book does, draws full quality within it. */
export let PROOF = 3

/// tiny('2784x2176') -> '1024x800'
/// tiny('640x480') -> '640x480'
/** A picture's size shrunk to at most `long` pixels on its longer side, each
 * side a multiple of 16 as the image models take it. */
export let tiny = (size: string, long = 1024): string => {
  let [w, h] = size.split('x').map(Number)
  let k = Math.min(1, long / Math.max(w, h))
  let side = (n: number) => Math.max(16, Math.round(n * k / 16) * 16)
  return `${side(w)}x${side(h)}`
}

/** How a drawing is made: small and cheap, or at full quality to proof. */
export type Look = { quality: 'low' | 'max'; size: string }

/// look('2400x3040', false) -> { quality: 'low', size: '816x1024' }
/// look('2400x3040', true) -> { quality: 'max', size: '2400x3040' }
/** A drawing's quality and size: Jeff's "Use tiny images if you want the
 * whole book. Use few images if you want to proof the quality". */
export let look = (size: string, proof: boolean): Look =>
  proof ? { quality: 'max', size } : { quality: 'low', size: tiny(size) }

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

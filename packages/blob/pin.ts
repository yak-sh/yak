/** The one key space pinned bytes live in: the sha alone, so two apps holding
 * the same file hold one object (D-34942). */
export let SHA = 'sha/'

/** Where bytes with this address are pinned, for the whole bucket. */
/// addressed('ab12') -> 'sha/ab12'
export let addressed = (sha: string) => SHA + sha

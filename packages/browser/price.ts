// What a browser costs.

/** What Browser Rendering charges for a browser kept open `ms`. */
export let browserDollars = (ms: number): number => ms / 1000 * 0.09 / 3600

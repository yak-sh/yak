// React's Scheduler ships without declarations; these are the parts the
// testing export uses.

/** A queued task. Each task queued takes the next id. */
export type Task = { id: number }

/** The priority of a task that runs after every other queued before it. */
export declare let unstable_IdlePriority: number

/** Queue `run` at `priority`. */
export declare let unstable_scheduleCallback: (
  priority: number,
  run: () => void,
) => Task

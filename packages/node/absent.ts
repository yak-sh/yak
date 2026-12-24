// What stands in for a Node module a host lacks. The program loads, and each
// use says what is missing, so a host without a disk can still list a plugin
// whose other parts it runs.

/** Thrown by a use of what this host has none of. */
export class Absent extends Error {
  /** The code Node gives a call its system does not implement. */
  code = 'ENOSYS'
  /** Says which one was used. */
  constructor(name: string) {
    super(`This host has no ${name}`)
    this.name = 'Absent'
  }
}

/// absent('node:os').tmpdir() throws 'This host has no node:os tmpdir'
/** A module whose every function throws `Absent`. */
export let absent = <T extends object>(module: string): T =>
  new Proxy({}, {
    get: (_, name) => () => {
      throw new Absent(`${module} ${String(name)}`)
    },
  }) as T

/** A module of promises, whose every function rejects with `Absent`. */
export let absentLater = <T extends object>(module: string): T =>
  new Proxy({}, {
    get: (_, name) => () =>
      Promise.reject(new Absent(`${module} ${String(name)}`)),
  }) as T

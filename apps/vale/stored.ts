// This browser's localStorage, for a page that may be refused it: a read
// answers null and a write is dropped. A value an open tab kept in its
// sessionStorage before it was kept here is still read.
let quietly = <T>(run: () => T): T | null => {
  try {
    return run()
  } catch {
    return null
  }
}

export let stored = {
  get: (key: string): string | null =>
    quietly(() => localStorage.getItem(key)) ??
      quietly(() => sessionStorage.getItem(key)),
  set: (key: string, value: string): void => {
    quietly(() => localStorage.setItem(key, value))
  },
}

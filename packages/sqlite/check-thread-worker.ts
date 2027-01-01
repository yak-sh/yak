// Workerd has no local SQLite file to check on another thread.
export let checkFile: typeof import('./check-thread.ts').checkFile = () => {
  throw new Error('SQLite file checks require local threads')
}

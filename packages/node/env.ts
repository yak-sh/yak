// The process's own facts: what @yaks/process's `./env` and `./platform` need,
// apart from ./process.ts so that reading a variable loads no files, sockets or
// streams. workerd has them too.

export { default as process } from 'node:process'

// Timers whose handles can be unref'd, on every runtime: the web's
// `setTimeout` answers a number on some. workerd has them too.

export {
  clearInterval,
  clearTimeout,
  setInterval,
  setTimeout,
} from 'node:timers'

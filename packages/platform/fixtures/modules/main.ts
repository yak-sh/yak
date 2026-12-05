import { n } from './lib/n.ts'
let m: number = n
console.log(m)
new Worker(new URL('./grow.ts', import.meta.url), { type: 'module' })

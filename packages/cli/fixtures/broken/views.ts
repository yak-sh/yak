// An import of a module that is absent, named at run time so that no module
// graph follows it.
let missing = './missing'
await import(`${missing}.ts`)
export {}

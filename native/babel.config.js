// Expo's preset, with TypeScript stripped first. The preset runs its Flow
// stripping on every file, TypeScript's too, and Flow refuses a `declare`
// class field, which packages/ written for Deno use (@yaks/graph errors.ts).
// A project's plugins run before its presets', so this strips TypeScript,
// `declare` fields included, before Flow sees the file.
const preset = require.resolve('babel-preset-expo')
const typescript = require.resolve('@babel/plugin-transform-typescript', {
  paths: [preset],
})
const strip = (isTSX) => [
  typescript,
  { isTSX, allowNamespaces: true, allowDeclareFields: true },
]

// A type imported under the name of a value the module declares
// (`import type { Called }` beside `let Called`, as TypeScript allows) is
// gone before Babel reads the module's scope, which takes the two for one
// name declared twice. A type import holds nothing at run time.
const typeless = () => ({
  parserOverride(code, opts, parse) {
    const ast = parse(code, opts)
    ast.program.body = ast.program.body.flatMap((s) => {
      if (s.type != 'ImportDeclaration') return [s]
      if (s.importKind == 'type') return []
      const kept = s.specifiers.filter((p) => p.importKind != 'type')
      if (kept.length == s.specifiers.length) return [s]
      return kept.length ? [{ ...s, specifiers: kept }] : []
    })
    return ast
  },
})

const ts = (isTSX) => (file) => !!file?.endsWith(isTSX ? '.tsx' : '.ts')

module.exports = (api) => {
  api.cache(true)
  return {
    presets: ['babel-preset-expo'],
    overrides: [
      { test: ts(false), plugins: [typeless, strip(false)] },
      { test: ts(true), plugins: [typeless, strip(true)] },
    ],
  }
}

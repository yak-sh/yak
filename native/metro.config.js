// The shell's bundle reaches into the repository for what it is made of: the
// kit's parts, the in-memory DOM they render into, the painter, and the
// Operator's drawing of its lines (@yaks/platform/operator-draw). A
// `@yaks/<name>/<path>` import is the file packages/<name>'s package.json
// exports at `./<path>`. Every package the
// shell itself holds (React, React Native, Preact) resolves from here, so a
// file in packages/ shares the shell's one copy.
const { getDefaultConfig } = require('expo/metro-config')
const path = require('node:path')
const fs = require('node:fs')

const repo = path.resolve(__dirname, '..')
const config = getDefaultConfig(__dirname)

config.watchFolders = [path.join(repo, 'packages')]

// The file a package exports at a subpath, by its package.json.
const exported = (name) => {
  let [, pkg, sub] = name.match(/^@yaks\/([^/]+)(?:\/(.+))?$/) ?? []
  if (!pkg) return null
  let dir = path.join(repo, 'packages', pkg)
  let file = path.join(dir, 'package.json')
  if (!fs.existsSync(file)) return null
  // `exports` is a map of subpaths, or the one file a package exports.
  let exports = JSON.parse(fs.readFileSync(file, 'utf8')).exports
  let to = typeof exports == 'string'
    ? sub ? null : exports
    : exports?.[sub ? `./${sub}` : '.']
  return typeof to == 'string' ? path.join(dir, to) : null
}
const here = path.join(__dirname, 'index.ts')
// The package a bare import names: `@scope/name` or `name`.
const packageOf = (name) =>
  name.split('/').slice(0, name.startsWith('@') ? 2 : 1).join('/')
// Whether the shell holds this package itself (its own node_modules), as it
// does Preact and its signals, React and React Native: then it is the shell's
// one copy wherever it is imported from, and a file in packages/ needs no
// install of its own beside it.
const own = (name) =>
  !name.startsWith('.') && !path.isAbsolute(name) &&
  fs.existsSync(path.join(__dirname, 'node_modules', packageOf(name)))

// What the shell gives in place of a package's file: @yaks/api/asset reads a
// file through the module loader, which a React Native bundle lacks.
const hosted = {
  '@yaks/api/asset': path.join(__dirname, 'asset.ts'),
}

config.resolver.resolveRequest = (context, name, platform) => {
  if (hosted[name]) return { type: 'sourceFile', filePath: hosted[name] }
  let file = exported(name)
  if (file) return { type: 'sourceFile', filePath: file }
  if (context.originModulePath.startsWith(path.join(repo, 'packages') + '/')) {
    if (name == 'react-dom/client') {
      return {
        type: 'sourceFile',
        filePath: path.join(repo, 'packages/preact/client.ts'),
      }
    }
    let compat = {
      react: 'preact/compat',
      'react-dom': 'preact/compat',
      'react/jsx-runtime': 'preact/jsx-runtime',
    }
    name = compat[name] ?? name
  }
  // A package the shell installed finds its own dependencies as npm laid them
  // out: the version nested beside it, not the shell's top one.
  if (!context.originModulePath.startsWith(__dirname + path.sep) && own(name)) {
    return context.resolveRequest(
      { ...context, originModulePath: here },
      name,
      platform,
    )
  }
  return context.resolveRequest(context, name, platform)
}

module.exports = config

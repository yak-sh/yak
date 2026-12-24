// A release changing executable files or their serving rules needs a reload
// unless every changed entry is explicitly allowed to run again.
export let isCode = (path) =>
  /\.(?:[cm]?[jt]s|[jt]sx|wasm)$/i.test(path) ||
  /(^|\/)wrangler\.(?:toml|jsonc?)$/i.test(path)

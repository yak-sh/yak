/**
 * Photo filters as data. A filter's steps are CSS filter functions read as
 * one color matrix, its vignette a number; a photo's row keeps the chosen
 * filter as its `photo_filter` setting, and `./draw` draws it with WebGL.
 * Nothing here touches a browser, so every part runs and tests anywhere.
 * @module
 */
export * from './color.ts'
export * from './filters.ts'
export * from './shade.ts'

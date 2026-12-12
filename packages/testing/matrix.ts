import { test } from './suite.ts'

/** Declare the same tests for each named variant, with its own setup. */
export let matrix = async <Name extends string>(
  variants: readonly Name[],
  declare: (variant: Name, it: typeof test) => unknown,
): Promise<void> => {
  for (let variant of variants) {
    let it: typeof test = (name, body, options) =>
      test(`${name} [${variant}]`, body, options)
    try {
      await declare(variant, it)
    } catch (error) {
      it('fixture setup', () => {
        throw error
      })
    }
  }
}

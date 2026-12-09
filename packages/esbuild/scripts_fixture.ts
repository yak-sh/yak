// A function a page runs alone, naming one inside it (scripts_test.ts).
export let twice = (n: number): number => {
  let double = (m: number) => m * 2
  return double(n)
}

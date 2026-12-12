/** One set of directions for a whole book. The page artist receives just
 * `references` alongside the two pictures and this page's scene. */
export const style: string =
  'Make one wordless style swatch. Show the artist the approved examples and ask for a completely unrelated scene in their style, without naming a style. For a garden story, try a lighthouse keeper tuning a radio. If starting from scratch, agree on a sample first.'

export const card: string =
  'Keep the supplied character sheet unchanged. If there is none, make one and check it together. In every prompt, repeat the outfit and distinctive features of each character in the scene. For example, if one child is missing just the two upper front teeth, specify that the teeth on either side and the sibling’s teeth are intact.'

export const scene: string =
  'Give each character a fresh pose and expression for this moment. Describe the action, where their weight falls, where they look and what their eyes, brows and mouth do. One page might show a child balancing on one foot, lips pressed, studying a lifted shoe. On the next, the child springs up, grinning at a friend.'

export const references: string =
  'Take only the drawing style from image 1. Leave its subjects, props and setting out. Use image 2 for identity, age, proportions and clothing. Give each character the pose and expression called for in this scene.'

export const repair: string =
  'Keep the original drawing. For a small fix, mask just the affected area and keep every pixel outside it. Start each fix from the original. Never edit an edit. Combine independent fixes on the original. If masking is unavailable or the scene needs a redraw, draw afresh from the same references.'

export const guide: string = [
  style,
  card,
  scene,
  'Attach the same swatch and sheet in that order to each new scene. Include this instruction in the prompt. ' +
  references,
  repair,
].join('\n\n')

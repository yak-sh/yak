import { canvas, count, geometry, type Product } from './layout.ts'

/** Keep the style swatch independent of each book’s private references. */
export const style: string =
  'Make one wordless style swatch. Show the artist the approved examples and ask for a completely unrelated scene in their style, without naming a style. For a garden story, try a lighthouse keeper tuning a radio. If starting from scratch, agree on a sample first.'

export const card: string =
  'Keep the supplied character sheet unchanged. If there is none, make one and check it together. In every prompt, repeat the outfit and distinctive features of each character in the scene. For example, if one child is missing just the two upper front teeth, specify that the teeth on either side and the sibling’s teeth are intact.'

export const scene: string =
  'Give each character a fresh pose and expression for this moment. Describe the action, where their weight falls, where they look and what their eyes, brows and mouth do. One page might show a child balancing on one foot, lips pressed, studying a lifted shoe. On the next, the child springs up, grinning at a friend.'

export const references: string =
  'Take only the drawing style from image 1. Leave its subjects, props and setting out. Use image 2 for identity, age, proportions and clothing. Give each character the pose and expression called for in this scene.'

export let wrapSize = (spec: Product, pages: number): string => {
  let { width, height } = canvas(spec, geometry(spec, count(spec, pages)))
  return `${width}x${height}`
}

/** All measurements refer to the flat sheet, including the turn-ins. */
export let wrapPrompt = (
  spec: Product,
  pages: number,
  title: string,
): string => {
  let n = count(spec, pages), box = geometry(spec, n)
  let percent = (x: number) => (100 * x / box.width).toFixed(2) + '%'
  let left = box.front - box.spine
  let margin = Math.ceil((box.edge + box.safe) / box.height * 100)
  let clearance = Math.ceil((box.front + box.safe) / box.width * 100)
  let middle = percent(box.front + spec.width / 2)
  return [
    `Draw one continuous panoramic illustration at ${
      wrapSize(spec, n)
    } pixels for a flat wraparound book cover. Paint to all four edges. Carry the same setting, light and perspective across the whole width without seams, panels, stripes, guides or a book mockup.`,
    `Zoom out for a wide establishing shot. Draw only the characters in this scene, each exactly once. Multiple views on the sheet depict the same individual. Group the action and lettering together on the FAR RIGHT, centered around ${middle} of the image width. Make the group small enough to float in ample scenery on every side. Keep the first ${clearance}% of the panorama entirely free of figures and lettering. Even tails, paws and flourishes must stay well to the right of center.`,
    `Reserve a sweeping canopy of sky or scenery above the action. Leave the entire upper ${
      spec.binding == 'casewrap' ? 'third' : 'sixth'
    } as uninterrupted background above even the title. Keep generous foreground below. The top ${margin}% and bottom ${margin}% of the entire picture must contain ONLY background. Show a broad expanse of scenery above the highest letter and below the lowest foot. Give the right edge the same breathing room. Keep the painting continuous through these margins.`,
    references,
    `The printed sheet is ${box.width} × ${box.height} pt for ${n} pages on ${spec.ppi} pages-per-inch paper. Each board trims to ${
      spec.width / 72
    } × ${
      spec.height / 72
    } inches. The outer ${box.edge} pt on all sides is bleed${
      spec.binding == 'casewrap' ? ' and turn-in' : ''
    }. Keep a further ${box.safe} pt clear of characters, faces and lettering inside the trim and away from both folds.`,
    `From the left edge the back is on the left, the ${box.spine} pt spine runs from x=${left} to ${box.front} pt (${
      percent(left)
    } to ${
      percent(box.front)
    }), and the front is on the right. Run quiet background through the spine and hinges. The printer will add the spine title and back imprint separately.`,
    'Let the scenery on the left become a quiet decorative motif from the story, without characters or words. Keep the lower right of this back clear for the imprint.',
    `Compose the figures and title entirely on the right, between ${
      percent(box.front + box.safe)
    } and ${
      percent(box.front + spec.width - box.safe)
    } of the canvas width. Letter the title once, beautifully integrated into the art. No byline or other lettering. The exact title is ${
      JSON.stringify(title)
    }.`,
  ].join('\n\n')
}

let photos =
  'Use the photos only as visual references for a family-friendly illustration. Never identify anyone, infer sensitive traits or reproduce personal information in the background. Keep children fully clothed and age-appropriate.'

export const photoSheet: string =
  'Draw the character sheet from the supplied photos and cast description. Preserve the distinctive shapes, features, hairstyles, markings and proportions that make each subject recognizable. Keep each subject’s details separate. Include the places and objects the story calls for. ' +
  photos

export const photoScene: string =
  'Images after the first two are the original photos. Keep the sheet’s designs recognizable from these photos. Draw only the subjects called for in this scene. ' +
  photos

export const repair: string =
  'Keep the original drawing. For a small fix, mask just the affected area and keep every pixel outside it. Start each fix from the original. Never edit an edit. Combine independent fixes on the original. If masking is unavailable or the scene needs a redraw, draw afresh from the same references.'

export const guide: string = [
  style,
  card,
  scene,
  'Attach the same swatch and sheet in that order to each new scene. Include this instruction in the prompt. ' +
  references,
  'For a book with reference photos, make the sheet from the originals. ' +
  photoSheet,
  'Draw each scene in one full-quality pass with the original photos after the swatch and sheet. ' +
  photoScene,
  repair,
].join('\n\n')

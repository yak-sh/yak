import { graph } from '@yaks/graph'
import { admitSchema } from '@yaks/graph/schema'
import { ram } from '@yaks/ram'
import { equal, ok, suite, throws } from '@yaks/testing'
import { loadVocab } from '@yaks/vocab'
import {
  apply,
  chosen,
  filters,
  identity,
  matrix,
  shade,
  steps,
  uniforms,
} from './mod.ts'
import { photoFilterDoc } from './vocab.ts'

// A color through a filter, to three places.
let through = (css: string, rgb: number[], strength = 1) =>
  apply(matrix(css, strength), rgb).map((c) => Math.round(c * 1000) / 1000)

suite('a filter step', ({ it }) => {
  it('is the matrix the Filter Effects specification gives it', () => {
    let cases: [string, number[], number[]][] = [
      ['grayscale(1)', [1, 0, 0], [0.213, 0.213, 0.213]],
      ['saturate(0)', [0, 1, 0], [0.715, 0.715, 0.715]],
      ['sepia(1)', [1, 1, 1], [1, 1, 0.937]],
      ['brightness(2)', [0.3, 0.1, 0], [0.6, 0.2, 0]],
      ['contrast(.5)', [0, 1, 0.5], [0.25, 0.75, 0.5]],
      ['invert(1)', [0.2, 0.5, 1], [0.8, 0.5, 0]],
      ['hue-rotate(180deg)', [0.5, 0.5, 0.5], [0.5, 0.5, 0.5]],
      [
        'hue-rotate(.5turn)',
        [1, 0, 0],
        through('hue-rotate(180deg)', [1, 0, 0]),
      ],
      ['sepia(50%)', [1, 0, 0], through('sepia(.5)', [1, 0, 0])],
    ]
    for (let [css, rgb, out] of cases) equal(through(css, rgb), out, css)
  })

  it('composes in the order written', () => {
    equal(through('brightness(.5) contrast(2)', [0.5, 0.5, 0.5]), [0, 0, 0])
    equal(through('contrast(2) brightness(.5)', [0.5, 0.5, 0.5]), [
      0.25,
      0.25,
      0.25,
    ])
  })

  it('moves from changing nothing toward its amount as strength rises', () => {
    equal(matrix('sepia(1) contrast(1.4) hue-rotate(30deg)', 0), identity)
    equal(
      through('grayscale(1)', [1, 0, 0], 0.5),
      through('grayscale(.5)', [1, 0, 0]),
    )
  })

  it("refuses what isn't a color filter function", async () => {
    for (
      let css of [
        'blur(2px)',
        'url(#f)',
        'sepia(.2',
        'sepia(2deg)',
        'hue-rotate(5%)',
        'warm',
      ]
    ) {
      await throws(() => steps(css))
    }
  })
})

suite('a photo filter', ({ it }) => {
  it('offers filters that all read', () => {
    for (let f of filters) ok(uniforms(chosen(f)).matrix.length == 12, f.name)
  })

  it('draws the photo as it is with no setting, or a name no list offers', () => {
    equal(uniforms(), { matrix: identity, vignette: 0 })
    equal(uniforms({ name: 'gone' }), uniforms())
  })

  it('draws the steps its row kept, not what its name reads now', () => {
    let kept = { ...chosen('warm'), steps: 'grayscale(1)' }
    equal(
      apply(uniforms(kept).matrix, [1, 0, 0]),
      apply(matrix('grayscale(1)'), [1, 0, 0]),
    )
  })

  it('reads a named filter when its row kept only the name', () => {
    equal(
      uniforms({ name: 'vintage', strength: 0.5 }),
      uniforms(chosen('vintage', 0.5)),
    )
  })
})

suite('shading pixels', ({ it }) => {
  let gray = () => new Uint8ClampedArray(9 * 9 * 4).fill(200)
  let at = (pixels: Uint8ClampedArray, x: number, y: number) =>
    pixels[(y * 9 + x) * 4]

  it('darkens the corners by the vignette and leaves the middle', () => {
    let shaded = shade(gray(), 9, 9, uniforms(chosen('vintage')))
    let plain = shade(gray(), 9, 9, {
      ...uniforms(chosen('vintage')),
      vignette: 0,
    })
    equal(at(shaded, 4, 4), at(plain, 4, 4))
    ok(at(shaded, 0, 0) < at(plain, 0, 0))
    equal(at(shaded, 0, 0), at(shaded, 8, 8))
  })

  it('keeps alpha', () => {
    equal(
      shade(
        new Uint8ClampedArray([9, 9, 9, 7]),
        1,
        1,
        uniforms(chosen('mono')),
      )[3],
      7,
    )
  })
})

// A store speaking photo_filter, holding every filter as chosen.
let vocab = loadVocab([photoFilterDoc])
let g = graph({ vocab, storage: ram(vocab), plugins: [admitSchema(vocab)] })
await g.apply(
  filters.map((f) => ({
    entity: { eid: f.name },
    photo_filter: chosen(f, 0.6),
  })),
)

suite('the photo_filter word', ({ it }) => {
  it('keeps every filter as chosen', async () => {
    let kept = await g.read('.photo_filter')
    equal(
      Object.fromEntries(kept.map((b) => [b.entity.eid, b.photo_filter])),
      Object.fromEntries(filters.map((f) => [f.name, chosen(f, 0.6)])),
    )
  })

  it("refuses steps the shader can't draw, and settings out of range", async () => {
    let bad = [
      { steps: 'blur(2px)' },
      { steps: 'hue-rotate(5%)' },
      { steps: 'sepia(2deg)' },
      { strength: 2 },
    ]
    for (let photo_filter of bad) {
      await throws(() => g.apply([{ entity: { eid: 'bad' }, photo_filter }]))
    }
  })
})

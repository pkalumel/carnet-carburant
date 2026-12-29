import { describe, expect, it } from 'vitest'
import { textBoxes } from './boxes'

/** Carte de probabilité avec des bandes pleines, inclinées de `angle` radians */
function mapWith(w: number, h: number, bands: { cx: number; cy: number; width: number; height: number; angle: number }[]) {
  const map = new Float32Array(w * h)
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++)
      for (const b of bands) {
        const u = (x - b.cx) * Math.cos(b.angle) + (y - b.cy) * Math.sin(b.angle)
        const v = -(x - b.cx) * Math.sin(b.angle) + (y - b.cy) * Math.cos(b.angle)
        if (Math.abs(u) <= b.width / 2 && Math.abs(v) <= b.height / 2) map[y * w + x] = 0.9
      }
  return map
}

describe('textBoxes', () => {
  it('retrouve deux lignes inclinées, de haut en bas', () => {
    const angle = 0.15
    const boxes = textBoxes(
      mapWith(200, 160, [
        { cx: 100, cy: 110, width: 120, height: 16, angle },
        { cx: 100, cy: 50, width: 120, height: 16, angle },
      ]),
      200,
      160,
    )
    expect(boxes).toHaveLength(2)
    expect(boxes[0].cy).toBeCloseTo(50, 0)
    expect(boxes[1].cy).toBeCloseTo(110, 0)
    for (const b of boxes) {
      expect(b.angle).toBeCloseTo(angle, 1)
      expect(b.width).toBeGreaterThan(120) // élargie autour du texte
      expect(b.width).toBeGreaterThan(b.height * 3)
    }
  })
  it('ignore une carte vide et les points isolés', () => {
    expect(textBoxes(new Float32Array(64 * 64), 64, 64)).toEqual([])
    expect(textBoxes(mapWith(64, 64, [{ cx: 30, cy: 30, width: 1, height: 1, angle: 0 }]), 64, 64)).toEqual([])
  })
})

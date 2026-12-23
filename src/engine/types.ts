export interface Pt { x: number; y: number }
/** Corners in reading order: top left, top right, bottom right, bottom left. */
export type Quad = [Pt, Pt, Pt, Pt]
export type RGB = [number, number, number]

export interface Face {
  key: string
  family: string // CSS family name
  weight: number
  italic: boolean
  label: string
  src: 'lib' | 'sys' | 'pdf' | 'user'
  tier: number
  /** Embedded PDF fonts store letters under their own codes. */
  map?: Record<string, string>
  /** Width of a space in thousandths, since embedded fonts rarely include one. */
  space?: number
  /** Letter pair adjustments seen in the PDF, in thousandths. */
  kern?: Record<string, number>
}

/** Where and how a run of text sits, in crop pixels. (x, y) is the left end of the baseline. */
export interface Geom {
  x: number; y: number; angle: number
  size: number; sx: number; skew: number
  track: number // extra px between letters
  gap: number // extra px per space
  sigma: number // blur
  gamma: number // edge contrast
  // Only photos have these.
  fat?: number // thicker or thinner strokes than the font has, per side, in em
  halo?: number // how strongly the camera sharpened
  bend?: number // how fast the line curves away, per px squared
  wide?: number[]; apart?: boolean // letters such as fi or ti are not joined
  taper?: number // how fast the letters grow along the line, per px
}

export interface Outline { w: number; sharp?: boolean; color: RGB }
export interface Shadow { dx: number; dy: number; blur: number; color: RGB }

export interface Style {
  face: Face
  geom: Geom
  fill: RGB
  fill2: RGB | null // set when the fill runs from fill (top) to fill2 (bottom)
  outline: Outline | null
  shadow: Shadow | null
  lcd: 0 | 1 | -1
  native: boolean
  paper?: RGB // set on photos: the ink colours count on paper of this colour
}

export interface FitResult {
  style: Style
  match: number // 0..1
  textured: boolean
  alternatives: { face: Face; match: number }[]
}

export type Align = 'left' | 'center' | 'right'

export interface Overrides {
  faceKey?: string
  fill?: RGB
  sizeMul?: number
  trackAdd?: number
  blurAdd?: number
  align?: Align
  dx?: number
  dy?: number
  fitWidth?: boolean
  redraw?: boolean // draw every letter again, even those that did not change. For testing
}

export interface Patch { x: number; y: number; w: number; h: number; data: Uint8ClampedArray }

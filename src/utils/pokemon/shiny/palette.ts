// Copied unchanged from Scott's stp-shiny project (src/palette.ts). Change it there and copy it back here, so the two stay the same.
/** [normal colour, shiny colour, pixel count in the sprite] */
export type ColorPair = [string, string, number]

/** data/palettes/<game>.json */
export interface PaletteFile {
  game: string
  source: string
  /** National dex number -> colour pairs, most common first. */
  species: Record<string, ColorPair[]>
}

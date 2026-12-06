import type { NativeImage } from 'electron'

export const menuSymbols = {
  export: 'square.and.arrow.up',
  import: 'square.and.arrow.down',
} as const

export type MenuIcons = Record<keyof typeof menuSymbols, NativeImage>

export function createMenuIcons(createSymbol: (name: string) => NativeImage): MenuIcons {
  return {
    export: createSymbol(menuSymbols.export),
    import: createSymbol(menuSymbols.import),
  }
}

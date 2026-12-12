export const DEFAULT_NOTE_SIZE = 15
export const MIN_NOTE_SIZE = 10
export const MAX_NOTE_SIZE = 32

export function isNoteSize(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= MIN_NOTE_SIZE && value <= MAX_NOTE_SIZE
}

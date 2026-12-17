import { validateAttachmentBytes } from '../shared/png-validation'

/** Accepts only PNG bytes within the attachment limits that the browser can decode (PRODUCT §17). */
export async function validatePngAttachment(bytes: Uint8Array): Promise<void> {
  validateAttachmentBytes(bytes, () => true)
  await decodePngAttachment(bytes)
}

export async function decodePngAttachment(bytes: Uint8Array): Promise<void> {
  const bitmap = await createImageBitmap(new Blob([bytes.slice()], { type: 'image/png' }))
  bitmap.close()
}

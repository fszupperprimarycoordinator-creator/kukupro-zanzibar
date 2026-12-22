import { AppError } from '../domain/errors'
import { MAX_FILE_BYTES, type FarmDocument } from '../domain/schemas'

const LONGEST_SIDE = 1600
export interface PreparedFile { data: ArrayBuffer; mime: FarmDocument['mime'] }
/**
 * Makes a chosen file ready to keep. A photo is drawn again at a moderate size:
 * that saves mobile data, and leaves out the location, time and phone details
 * cameras hide inside pictures. A PDF is kept as it is.
 */
export async function prepareFile(file: File): Promise<PreparedFile> {
  if (file.type === 'application/pdf') {
    if (file.size > MAX_FILE_BYTES) throw new AppError('file_too_big')
    const data = await file.arrayBuffer()
    if (new TextDecoder().decode(data.slice(0, 5)) !== '%PDF-') throw new AppError('file_type')
    return { data, mime: 'application/pdf' }
  }
  let picture: ImageBitmap
  try { picture = await createImageBitmap(file, { imageOrientation: 'from-image' }) } catch { throw new AppError('file_type') }
  const scale = Math.min(1, LONGEST_SIDE / Math.max(picture.width, picture.height))
  const canvas = window.document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(picture.width * scale))
  canvas.height = Math.max(1, Math.round(picture.height * scale))
  const context = canvas.getContext('2d')
  if (!context) throw new AppError('file_type')
  context.fillStyle = '#fff'
  context.fillRect(0, 0, canvas.width, canvas.height)
  context.drawImage(picture, 0, 0, canvas.width, canvas.height)
  picture.close()
  const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, 'image/jpeg', 0.8))
  if (!blob) throw new AppError('file_type')
  if (blob.size > MAX_FILE_BYTES) throw new AppError('file_too_big')
  return { data: await blob.arrayBuffer(), mime: 'image/jpeg' }
}

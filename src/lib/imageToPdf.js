import {
  PDFDocument,
  clip,
  degrees,
  endPath,
  popGraphicsState,
  pushGraphicsState,
  rectangle,
  rgb,
} from 'pdf-lib'

export const MM_TO_PT = 72 / 25.4
export const MAX_PDF_DIMENSION_PT = 14400
export const DEFAULT_GRID_GAP_MM = 4
export const MAX_CUSTOM_MARGIN_MM = 100
export const OUTPUT_FILENAME = 'pdfzero-images.pdf'

export const SUPPORTED_MIME_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
])

export const PAPER_SIZES = {
  A4: [595.28, 841.89],
  A3: [841.89, 1190.55],
  A5: [419.53, 595.28],
  Letter: [612, 792],
  Legal: [612, 1008],
}

export const PAPER_OPTIONS = [
  { id: 'A4', label: 'A4' },
  { id: 'A3', label: 'A3' },
  { id: 'A5', label: 'A5' },
  { id: 'Letter', label: 'US Letter' },
  { id: 'Legal', label: 'Legal' },
  { id: 'Original', label: 'Original' },
]

export const ORIENTATION_OPTIONS = [
  { id: 'auto', label: 'Auto' },
  { id: 'portrait', label: 'Portrait' },
  { id: 'landscape', label: 'Landscape' },
]

export const FIT_OPTIONS = [
  { id: 'contain', label: 'Contain', desc: 'Full image, no crop' },
  { id: 'cover', label: 'Cover', desc: 'Fill area, crop edges' },
  { id: 'stretch', label: 'Stretch', desc: 'Fill exact bounds' },
]

export const MARGIN_PRESETS = [
  { id: 'none', label: 'None', mm: 0 },
  { id: 'small', label: 'Small', mm: 10 },
  { id: 'medium', label: 'Medium', mm: 20 },
  { id: 'custom', label: 'Custom', mm: null },
]

export const BACKGROUND_PRESETS = [
  { id: 'white', label: 'White', hex: '#ffffff' },
  { id: 'black', label: 'Black', hex: '#000000' },
  { id: 'custom', label: 'Custom', hex: null },
]

export const QUALITY_PRESETS = [
  {
    id: 'high',
    label: 'High Quality',
    maxDimension: Infinity,
    jpegQuality: 0.94,
    reencodeExisting: false,
    desc: 'Preserves original JPEG/PNG fidelity',
  },
  {
    id: 'balanced',
    label: 'Balanced',
    maxDimension: 2000,
    jpegQuality: 0.82,
    reencodeExisting: true,
    desc: 'Sharp pages up to 2000 px, optimized size',
  },
  {
    id: 'small',
    label: 'Smaller File Size',
    maxDimension: 1200,
    jpegQuality: 0.58,
    reencodeExisting: true,
    desc: 'Compact 1200 px output for easy sharing',
  },
]

export const GRID_PRESETS = [
  { id: '2', count: 2, label: '2 per page', portrait: [1, 2], landscape: [2, 1] },
  { id: '4', count: 4, label: '4 per page', portrait: [2, 2], landscape: [2, 2] },
  { id: '6', count: 6, label: '6 per page', portrait: [2, 3], landscape: [3, 2] },
]

export const DEFAULT_SETTINGS = {
  paper: 'A4',
  orientation: 'auto',
  fit: 'contain',
  marginPreset: 'none',
  customMarginMm: 15,
  backgroundPreset: 'white',
  customBackground: '#f4f4f6',
  quality: 'balanced',
  arrangement: 'single',
  perPage: 4,
}

export function readableFileSize(bytes) {
  if (!Number.isFinite(bytes) || bytes < 0) return '0 B'
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

export function normalizeRotation(angle) {
  const numeric = Math.round(Number(angle) || 0)
  const normalized = ((numeric % 360) + 360) % 360
  return [0, 90, 180, 270].includes(normalized) ? normalized : 0
}

export function getRotatedDimensions(width, height, rotation = 0) {
  const normalized = normalizeRotation(rotation)
  return normalized % 180
    ? { width: height, height: width, rotation: normalized }
    : { width, height, rotation: normalized }
}

export function normalizeHexColor(value) {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  const shortMatch = trimmed.match(/^#([0-9a-f]{3})$/i)
  if (shortMatch) {
    const [r, g, b] = shortMatch[1].toLowerCase().split('')
    return `#${r}${r}${g}${g}${b}${b}`
  }
  const fullMatch = trimmed.match(/^#([0-9a-f]{6})$/i)
  if (fullMatch) {
    return `#${fullMatch[1].toLowerCase()}`
  }
  return null
}

export function resolveBackgroundHex(settings) {
  if (!settings) return '#ffffff'
  if (settings.backgroundPreset === 'black') return '#000000'
  if (settings.backgroundPreset === 'custom') {
    const normalized = normalizeHexColor(settings.customBackground)
    if (!normalized) {
      throw new Error('Enter a valid hex color such as #ffffff or #1e293b.')
    }
    return normalized
  }
  if (settings.backgroundPreset === 'white') return '#ffffff'
  if (settings.backgroundColor) {
    const normalized = normalizeHexColor(settings.backgroundColor)
    if (!normalized) {
      throw new Error('Enter a valid hex color such as #ffffff or #1e293b.')
    }
    return normalized
  }
  return '#ffffff'
}

export function hexToRgbTuple(hex) {
  const normalized = normalizeHexColor(hex) || '#ffffff'
  return rgb(
    parseInt(normalized.slice(1, 3), 16) / 255,
    parseInt(normalized.slice(3, 5), 16) / 255,
    parseInt(normalized.slice(5, 7), 16) / 255,
  )
}

export function resolveMarginMm(settings = {}) {
  if (settings.marginMm !== undefined && settings.marginMm !== null && !settings.marginPreset) {
    const numeric = Number(settings.marginMm)
    if (settings.marginMm === '' || !Number.isFinite(numeric) || numeric < 0 || numeric > MAX_CUSTOM_MARGIN_MM) {
      throw new Error(`Margins must be between 0 and ${MAX_CUSTOM_MARGIN_MM} mm.`)
    }
    return numeric
  }
  const preset = settings.marginPreset || 'none'
  if (preset === 'none') return 0
  if (preset === 'small') return 10
  if (preset === 'medium') return 20
  if (preset === 'custom') {
    const raw = settings.customMarginMm
    const numeric = Number(raw)
    if (raw === '' || raw === null || raw === undefined || !Number.isFinite(numeric) || numeric < 0 || numeric > MAX_CUSTOM_MARGIN_MM) {
      throw new Error(`Custom margin must be between 0 and ${MAX_CUSTOM_MARGIN_MM} mm.`)
    }
    return numeric
  }
  throw new Error('Select a valid margin preset.')
}

export function detectImageFormatFromBytes(input) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input || 0)
  if (bytes.length < 12) return null

  // JPEG: FF D8 FF
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'image/jpeg'
  }

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return 'image/png'
  }

  // WebP: "RIFF" <4 bytes> "WEBP"
  if (
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return 'image/webp'
  }

  return null
}

export function parseJpegExifOrientation(input) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input || 0)
  if (bytes.length < 12 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return 1

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  let offset = 2

  while (offset + 4 <= view.byteLength) {
    if (view.getUint8(offset) !== 0xff) break
    while (offset < view.byteLength && view.getUint8(offset) === 0xff) offset += 1
    if (offset >= view.byteLength) break

    const marker = view.getUint8(offset)
    offset += 1

    if (marker === 0xd9 || marker === 0xda) break // EOI or SOS
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue
    if (offset + 2 > view.byteLength) break

    const segmentLength = view.getUint16(offset, false)
    if (segmentLength < 2 || offset + segmentLength > view.byteLength) break

    if (marker === 0xe1 && segmentLength >= 16) {
      // Check "Exif\0\0"
      const isExif =
        view.getUint8(offset + 2) === 0x45 &&
        view.getUint8(offset + 3) === 0x78 &&
        view.getUint8(offset + 4) === 0x69 &&
        view.getUint8(offset + 5) === 0x66 &&
        view.getUint8(offset + 6) === 0x00 &&
        view.getUint8(offset + 7) === 0x00

      if (isExif) {
        const tiffStart = offset + 8
        const endianMark = view.getUint16(tiffStart, false)
        const little = endianMark === 0x4949
        if (!little && endianMark !== 0x4d4d) return 1
        if (tiffStart + 8 > offset + segmentLength) return 1

        const ifdOffset = view.getUint32(tiffStart + 4, little)
        const ifdStart = tiffStart + ifdOffset
        if (ifdStart + 2 > offset + segmentLength) return 1

        const entries = view.getUint16(ifdStart, little)
        for (let i = 0; i < entries; i += 1) {
          const entryOffset = ifdStart + 2 + i * 12
          if (entryOffset + 12 > offset + segmentLength) break
          const tag = view.getUint16(entryOffset, little)
          if (tag === 0x0112) {
            const orientation = view.getUint16(entryOffset + 8, little)
            return orientation >= 1 && orientation <= 8 ? orientation : 1
          }
        }
      }
    }

    offset += segmentLength
  }

  return 1
}

export function parseImageDimensionsFromBytes(input, mimeHint) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input || 0)
  const mime = mimeHint || detectImageFormatFromBytes(bytes)
  if (!mime) return null

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)

  if (mime === 'image/png') {
    if (bytes.length < 24) return null
    const isIhdr =
      bytes[12] === 0x49 &&
      bytes[13] === 0x48 &&
      bytes[14] === 0x44 &&
      bytes[15] === 0x52
    if (!isIhdr) return null
    const width = view.getUint32(16, false)
    const height = view.getUint32(20, false)
    return width > 0 && height > 0 ? { width, height } : null
  }

  if (mime === 'image/jpeg') {
    let offset = 2
    while (offset + 4 <= view.byteLength) {
      if (view.getUint8(offset) !== 0xff) break
      while (offset < view.byteLength && view.getUint8(offset) === 0xff) offset += 1
      if (offset >= view.byteLength) break
      const marker = view.getUint8(offset)
      offset += 1
      if (marker === 0xd9 || marker === 0xda) break
      if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue
      if (offset + 2 > view.byteLength) break
      const length = view.getUint16(offset, false)
      if (length < 2 || offset + length > view.byteLength) break

      // SOF markers (baseline, progressive, etc., excluding DHT 0xC4, DAC 0xCC, JPG 0xC8)
      const isSof =
        marker >= 0xc0 &&
        marker <= 0xcf &&
        marker !== 0xc4 &&
        marker !== 0xc8 &&
        marker !== 0xcc

      if (isSof && offset + 7 <= view.byteLength) {
        const height = view.getUint16(offset + 3, false)
        const width = view.getUint16(offset + 5, false)
        if (width > 0 && height > 0) {
          const exif = parseJpegExifOrientation(bytes)
          return exif >= 5 && exif <= 8 ? { width: height, height: width } : { width, height }
        }
        return null
      }
      offset += length
    }
    return null
  }

  if (mime === 'image/webp' && bytes.length >= 30) {
    const chunk = String.fromCharCode(bytes[12], bytes[13], bytes[14], bytes[15])
    if (chunk === 'VP8X') {
      const width = 1 + (bytes[24] | (bytes[25] << 8) | (bytes[26] << 16))
      const height = 1 + (bytes[27] | (bytes[28] << 8) | (bytes[29] << 16))
      return width > 0 && height > 0 ? { width, height } : null
    }
    if (chunk === 'VP8 ') {
      if (bytes[23] === 0x9d && bytes[24] === 0x01 && bytes[25] === 0x2a) {
        const width = view.getUint16(26, true) & 0x3fff
        const height = view.getUint16(28, true) & 0x3fff
        return width > 0 && height > 0 ? { width, height } : null
      }
    }
    if (chunk === 'VP8L') {
      if (bytes[20] === 0x2f) {
        const b1 = bytes[21]
        const b2 = bytes[22]
        const b3 = bytes[23]
        const b4 = bytes[24]
        const width = 1 + (((b2 & 0x3f) << 8) | b1)
        const height = 1 + (((b4 & 0x0f) << 10) | (b3 << 2) | ((b2 & 0xc0) >> 6))
        return width > 0 && height > 0 ? { width, height } : null
      }
    }
  }

  return null
}

function scaleToPdfBounds(width, height) {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    throw new Error('Image dimensions are invalid.')
  }
  const maxEdge = Math.max(width, height)
  if (maxEdge <= MAX_PDF_DIMENSION_PT) return [width, height]
  const factor = MAX_PDF_DIMENSION_PT / maxEdge
  return [width * factor, height * factor]
}

export function getCellRect(layout, slot) {
  const col = slot % layout.columns
  const row = Math.floor(slot / layout.columns)
  return {
    x: layout.margin + col * (layout.cellWidth + layout.gapX),
    y: layout.height - layout.margin - (row + 1) * layout.cellHeight - row * layout.gapY,
    width: layout.cellWidth,
    height: layout.cellHeight,
  }
}

export function calculateImagePlacement(imageWidth, imageHeight, rotationAngle, cell, fit = 'contain') {
  if (!Number.isFinite(imageWidth) || !Number.isFinite(imageHeight) || imageWidth <= 0 || imageHeight <= 0) {
    throw new Error('Image dimensions must be positive numbers.')
  }
  if (!cell || cell.width <= 0 || cell.height <= 0) {
    throw new Error('Target layout cell has no available space.')
  }

  const rotation = normalizeRotation(rotationAngle)
  const isSwapped = rotation % 180 !== 0
  const rotW = isSwapped ? imageHeight : imageWidth
  const rotH = isSwapped ? imageWidth : imageHeight

  let fittedWidth
  let fittedHeight

  if (fit === 'cover') {
    const scale = Math.max(cell.width / rotW, cell.height / rotH)
    fittedWidth = rotW * scale
    fittedHeight = rotH * scale
  } else if (fit === 'stretch') {
    fittedWidth = cell.width
    fittedHeight = cell.height
  } else {
    const scale = Math.min(cell.width / rotW, cell.height / rotH)
    fittedWidth = rotW * scale
    fittedHeight = rotH * scale
  }

  const drawWidth = isSwapped ? fittedHeight : fittedWidth
  const drawHeight = isSwapped ? fittedWidth : fittedHeight
  const left = cell.x + (cell.width - fittedWidth) / 2
  const bottom = cell.y + (cell.height - fittedHeight) / 2

  // pdf-lib rotates counter-clockwise around (drawX, drawY); negate rotation for clockwise visual output.
  const drawX = rotation === 180 ? left + drawWidth : rotation === 270 ? left + drawHeight : left
  const drawY = rotation === 180 ? bottom + drawHeight : rotation === 90 ? bottom + drawWidth : bottom

  return {
    x: left,
    y: bottom,
    width: drawWidth,
    height: drawHeight,
    fittedWidth,
    fittedHeight,
    drawX,
    drawY,
    rotation,
    needsClip: fit === 'cover',
  }
}

function getBasePaperDimensions(paper, referenceImage) {
  if (paper === 'Original') {
    if (!referenceImage) {
      throw new Error('Original page dimensions require at least one image.')
    }
    const rotated = getRotatedDimensions(referenceImage.width, referenceImage.height, referenceImage.rotation)
    return scaleToPdfBounds(rotated.width, rotated.height)
  }
  const dimensions = PAPER_SIZES[paper]
  if (!dimensions) {
    throw new Error(`Unsupported paper size: ${paper}`)
  }
  return [...dimensions]
}

function buildGridPageGeometry({ baseWidth, baseHeight, orientation, perPage, marginPt, gapPt }) {
  let width = baseWidth
  let height = baseHeight
  if ((orientation === 'landscape') !== (width > height)) {
    [width, height] = [height, width]
  }

  let columns = 1
  let rows = 1
  if (perPage > 1) {
    const preset = GRID_PRESETS.find((item) => item.count === perPage)
    if (!preset) {
      throw new Error('Choose 2, 4, or 6 images per page.')
    }
    [columns, rows] = preset[orientation]
  }

  const gapX = perPage > 1 ? gapPt : 0
  const gapY = perPage > 1 ? gapPt : 0
  const availableWidth = width - marginPt * 2 - gapX * (columns - 1)
  const availableHeight = height - marginPt * 2 - gapY * (rows - 1)

  if (availableWidth <= 0 || availableHeight <= 0) {
    throw new Error('Margins leave no room for images on this page size. Reduce the margins or choose a larger paper size.')
  }

  return {
    width,
    height,
    orientation,
    columns,
    rows,
    margin: marginPt,
    gapX,
    gapY,
    cellWidth: availableWidth / columns,
    cellHeight: availableHeight / rows,
  }
}

function scoreOrientationFit(geometry, sliceImages, fit) {
  let score = 0
  for (let i = 0; i < sliceImages.length; i += 1) {
    const img = sliceImages[i]
    const cell = getCellRect(geometry, i)
    const rotated = getRotatedDimensions(img.width, img.height, img.rotation)
    if (fit === 'cover') {
      const cellRatio = cell.width / cell.height
      const imgRatio = rotated.width / rotated.height
      const ratioMatch = Math.min(cellRatio / imgRatio, imgRatio / cellRatio)
      score += ratioMatch * cell.width * cell.height
    } else {
      const scale = Math.min(cell.width / rotated.width, cell.height / rotated.height)
      score += rotated.width * scale * (rotated.height * scale)
    }
  }
  return score
}

function resolvePageOrientation({ orientation, baseWidth, baseHeight, perPage, sliceImages, marginPt, gapPt, fit }) {
  if (orientation === 'portrait' || orientation === 'landscape') {
    return orientation
  }
  if (orientation !== 'auto') {
    throw new Error(`Unsupported orientation: ${orientation}`)
  }

  if (perPage === 1 && sliceImages.length === 1) {
    const rotated = getRotatedDimensions(sliceImages[0].width, sliceImages[0].height, sliceImages[0].rotation)
    return rotated.width > rotated.height ? 'landscape' : 'portrait'
  }

  const portraitGeo = buildGridPageGeometry({
    baseWidth,
    baseHeight,
    orientation: 'portrait',
    perPage,
    marginPt,
    gapPt,
  })
  const landscapeGeo = buildGridPageGeometry({
    baseWidth,
    baseHeight,
    orientation: 'landscape',
    perPage,
    marginPt,
    gapPt,
  })

  const portraitScore = scoreOrientationFit(portraitGeo, sliceImages, fit)
  const landscapeScore = scoreOrientationFit(landscapeGeo, sliceImages, fit)

  return landscapeScore > portraitScore + 1e-6 ? 'landscape' : 'portrait'
}

export function calculateDocumentLayout(images, rawSettings = {}) {
  if (!Array.isArray(images) || images.length === 0) {
    throw new Error('Add at least one image to generate a PDF.')
  }

  const settings = { ...DEFAULT_SETTINGS, ...rawSettings }
  const arrangement = settings.arrangement === 'grid' ? 'grid' : 'single'
  const perPage = arrangement === 'grid' ? Number(settings.perPage) : 1
  if (arrangement === 'grid' && ![2, 4, 6].includes(perPage)) {
    throw new Error('Grid layout supports 2, 4, or 6 images per page.')
  }

  const fit = ['contain', 'cover', 'stretch'].includes(settings.fit) ? settings.fit : 'contain'
  const marginMm = resolveMarginMm(settings)
  const marginPt = marginMm * MM_TO_PT
  const gapMm = arrangement === 'grid'
    ? (settings.gapMm !== undefined ? Number(settings.gapMm) : DEFAULT_GRID_GAP_MM)
    : 0
  if (!Number.isFinite(gapMm) || gapMm < 0 || gapMm > 40) {
    throw new Error('Grid spacing must be between 0 and 40 mm.')
  }
  const gapPt = gapMm * MM_TO_PT
  const backgroundColor = resolveBackgroundHex(settings)

  const totalPages = Math.ceil(images.length / perPage)
  const pages = []

  for (let pageIndex = 0; pageIndex < totalPages; pageIndex += 1) {
    const startIndex = pageIndex * perPage
    const endIndex = Math.min(startIndex + perPage, images.length)
    const slice = images.slice(startIndex, endIndex)
    const referenceImage = arrangement === 'single' ? slice[0] : images[0]
    const [baseWidth, baseHeight] = getBasePaperDimensions(settings.paper, referenceImage)
    const resolvedOrientation = resolvePageOrientation({
      orientation: settings.orientation,
      baseWidth,
      baseHeight,
      perPage,
      sliceImages: slice,
      marginPt,
      gapPt,
      fit,
    })

    const geometry = buildGridPageGeometry({
      baseWidth,
      baseHeight,
      orientation: resolvedOrientation,
      perPage,
      marginPt,
      gapPt,
    })

    const items = slice.map((img, slot) => {
      const cell = getCellRect(geometry, slot)
      const placement = calculateImagePlacement(img.width, img.height, img.rotation, cell, fit)
      return {
        imageIndex: startIndex + slot,
        imageId: img.id,
        slot,
        cell,
        placement,
      }
    })

    pages.push({
      pageIndex,
      pageNumber: pageIndex + 1,
      ...geometry,
      items,
    })
  }

  return {
    totalPages: pages.length,
    totalImages: images.length,
    arrangement,
    perPage,
    fit,
    marginMm,
    marginPt,
    gapMm,
    gapPt,
    backgroundColor,
    quality: settings.quality,
    pages,
  }
}

export function isDuplicateFile(candidate, existingImages) {
  return existingImages.some((item) => (
    item.name === candidate.name &&
    item.size === candidate.size &&
    item.lastModified === candidate.lastModified
  ))
}

function yieldToBrowser() {
  return new Promise((resolve) => setTimeout(resolve, 0))
}

function loadHtmlImage(blob) {
  return new Promise((resolve, reject) => {
    if (typeof Image === 'undefined' || typeof URL === 'undefined') {
      reject(new Error('Image decoding is unavailable in this environment.'))
      return
    }
    const url = URL.createObjectURL(blob)
    const img = new Image()
    img.onload = () => {
      resolve({
        source: img,
        width: img.naturalWidth || img.width,
        height: img.naturalHeight || img.height,
        release: () => URL.revokeObjectURL(url),
      })
    }
    img.onerror = () => {
      URL.revokeObjectURL(url)
      reject(new Error('Image file is corrupted or unreadable.'))
    }
    img.src = url
  })
}

export async function decodeImageSource(blob) {
  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(blob, { imageOrientation: 'from-image' })
      return {
        source: bitmap,
        width: bitmap.width,
        height: bitmap.height,
        release: () => bitmap.close?.(),
      }
    } catch {
      try {
        const bitmap = await createImageBitmap(blob)
        return {
          source: bitmap,
          width: bitmap.width,
          height: bitmap.height,
          release: () => bitmap.close?.(),
        }
      } catch {
        // Fall through to HTMLImageElement fallback
      }
    }
  }

  return loadHtmlImage(blob)
}

function canvasToBlobAsync(canvas, type, quality) {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (!blob) {
        reject(new Error(`Could not encode image as ${type}.`))
        return
      }
      resolve(blob)
    }, type, quality)
  })
}

function disposeCanvas(canvas) {
  if (!canvas) return
  canvas.width = 1
  canvas.height = 1
}

export async function createThumbnailUrl(decoded, maxEdge = 240) {
  if (typeof document === 'undefined') return ''
  const scale = Math.min(1, maxEdge / Math.max(decoded.width, decoded.height))
  const width = Math.max(1, Math.round(decoded.width * scale))
  const height = Math.max(1, Math.round(decoded.height * scale))
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d')
  ctx.drawImage(decoded.source, 0, 0, width, height)

  try {
    const blob = await canvasToBlobAsync(canvas, 'image/png')
    return URL.createObjectURL(blob)
  } finally {
    disposeCanvas(canvas)
  }
}

export async function decodePreviewCanvas(file, maxEdge = 1400) {
  const decoded = await decodeImageSource(file)
  try {
    const scale = Math.min(1, maxEdge / Math.max(decoded.width, decoded.height))
    const width = Math.max(1, Math.round(decoded.width * scale))
    const height = Math.max(1, Math.round(decoded.height * scale))
    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    const ctx = canvas.getContext('2d')
    ctx.drawImage(decoded.source, 0, 0, width, height)
    return {
      canvas,
      width,
      height,
      release: () => disposeCanvas(canvas),
    }
  } finally {
    decoded.release()
  }
}

export async function inspectAndLoadImage(file, id) {
  if (!file || typeof file.slice !== 'function') {
    throw new Error('Unreadable file.')
  }
  if (!file.size) {
    throw new Error(`${file.name || 'File'} is empty (0 bytes).`)
  }

  const headerBuffer = await file.slice(0, 65536).arrayBuffer()
  const headerBytes = new Uint8Array(headerBuffer)
  const detectedMime = detectImageFormatFromBytes(headerBytes)

  if (!detectedMime || !SUPPORTED_MIME_TYPES.has(detectedMime)) {
    throw new Error(`${file.name} is not a supported JPG, PNG, or WebP image.`)
  }

  let decoded
  try {
    decoded = await decodeImageSource(file)
  } catch {
    throw new Error(`${file.name} appears corrupted or cannot be decoded by this browser.`)
  }

  try {
    if (!decoded.width || !decoded.height) {
      throw new Error(`${file.name} has invalid image dimensions.`)
    }
    const thumbnailUrl = await createThumbnailUrl(decoded)
    return {
      id,
      file,
      name: file.name,
      size: file.size,
      lastModified: file.lastModified || 0,
      mimeType: detectedMime,
      width: decoded.width,
      height: decoded.height,
      rotation: 0,
      thumbnailUrl,
    }
  } finally {
    decoded.release()
  }
}

function detectCanvasTransparency(ctx, width, height) {
  try {
    // Sample rows (including top/bottom edges) one 1px strip at a time to avoid full-frame buffer allocation.
    const rowCount = Math.min(height, 64)
    const stepX = Math.max(1, Math.floor(width / 64))
    for (let i = 0; i < rowCount; i += 1) {
      const y = rowCount === 1 ? 0 : Math.round((i * (height - 1)) / (rowCount - 1))
      const rowData = ctx.getImageData(0, y, width, 1).data
      for (let x = 0; x < width; x += stepX) {
        if (rowData[x * 4 + 3] < 252) return true
      }
      if (rowData[(width - 1) * 4 + 3] < 252) return true
    }
    return false
  } catch {
    return false
  }
}

async function encodeImageViaCanvas(fileOrBlob, { maxDimension, jpegQuality, backgroundColor, outputFormat = 'auto' }) {
  const decoded = await decodeImageSource(fileOrBlob)
  const canvas = document.createElement('canvas')
  try {
    const maxEdge = Math.max(decoded.width, decoded.height)
    const scale = Number.isFinite(maxDimension) && maxEdge > maxDimension ? maxDimension / maxEdge : 1
    const width = Math.max(1, Math.round(decoded.width * scale))
    const height = Math.max(1, Math.round(decoded.height * scale))
    canvas.width = width
    canvas.height = height
    const ctx = canvas.getContext('2d')

    let targetFormat = outputFormat
    if (outputFormat === 'auto') {
      ctx.clearRect(0, 0, width, height)
      ctx.drawImage(decoded.source, 0, 0, width, height)
      targetFormat = detectCanvasTransparency(ctx, width, height) ? 'png' : 'jpeg'
    }

    if (targetFormat === 'png') {
      if (outputFormat !== 'auto') {
        ctx.clearRect(0, 0, width, height)
        ctx.drawImage(decoded.source, 0, 0, width, height)
      }
      const pngBlob = await canvasToBlobAsync(canvas, 'image/png')
      return { format: 'png', bytes: new Uint8Array(await pngBlob.arrayBuffer()) }
    }

    ctx.fillStyle = backgroundColor || '#ffffff'
    ctx.fillRect(0, 0, width, height)
    ctx.drawImage(decoded.source, 0, 0, width, height)
    const jpgBlob = await canvasToBlobAsync(canvas, 'image/jpeg', jpegQuality)
    return { format: 'jpeg', bytes: new Uint8Array(await jpgBlob.arrayBuffer()) }
  } finally {
    disposeCanvas(canvas)
    decoded.release()
  }
}

async function readImageBytes(image) {
  if (image.bytes instanceof Uint8Array) return image.bytes
  if (image.bytes instanceof ArrayBuffer) return new Uint8Array(image.bytes)
  if (image.file && typeof image.file.arrayBuffer === 'function') {
    return new Uint8Array(await image.file.arrayBuffer())
  }
  throw new Error(`Unable to read image data for ${image.name || 'image'}.`)
}

export async function prepareImageForPdf(image, qualityId, backgroundColor, customEncoder) {
  const preset = QUALITY_PRESETS.find((item) => item.id === qualityId) || QUALITY_PRESETS[1]
  const rawBytes = await readImageBytes(image)
  const detectedMime = detectImageFormatFromBytes(rawBytes) || image.mimeType

  if (!detectedMime || !SUPPORTED_MIME_TYPES.has(detectedMime)) {
    throw new Error(`${image.name || 'Image'} is not a supported JPG, PNG, or WebP file.`)
  }

  const exifOrientation = detectedMime === 'image/jpeg' ? parseJpegExifOrientation(rawBytes) : 1
  const maxEdge = Math.max(image.width, image.height)

  if (customEncoder) {
    return customEncoder({ image, rawBytes, detectedMime, exifOrientation, preset, backgroundColor })
  }

  if (preset.id === 'high') {
    if (detectedMime === 'image/jpeg' && exifOrientation === 1) {
      return { format: 'jpeg', bytes: rawBytes }
    }
    if (detectedMime === 'image/jpeg') {
      return encodeImageViaCanvas(new Blob([rawBytes], { type: detectedMime }), {
        maxDimension: Infinity,
        jpegQuality: preset.jpegQuality,
        backgroundColor,
        outputFormat: 'jpeg',
      })
    }
    if (detectedMime === 'image/png') {
      return { format: 'png', bytes: rawBytes }
    }
    // WebP in High Quality: PNG if transparent, high-quality JPEG if opaque.
    return encodeImageViaCanvas(new Blob([rawBytes], { type: detectedMime }), {
      maxDimension: Infinity,
      jpegQuality: 0.92,
      backgroundColor,
      outputFormat: 'auto',
    })
  }

  const sourceBlob = image.file || new Blob([rawBytes], { type: detectedMime })
  let encoded = await encodeImageViaCanvas(sourceBlob, {
    maxDimension: preset.maxDimension,
    jpegQuality: preset.jpegQuality,
    backgroundColor,
    outputFormat: 'jpeg',
  })

  // If downscaling slightly blurred sharp edges and bloated output past the original,
  // try encoding at original dimensions (for moderately sized images) or keep original bytes.
  if (encoded.bytes.byteLength >= rawBytes.byteLength) {
    if (maxEdge > preset.maxDimension && maxEdge <= 2000) {
      const unscaled = await encodeImageViaCanvas(sourceBlob, {
        maxDimension: Infinity,
        jpegQuality: preset.jpegQuality,
        backgroundColor,
        outputFormat: 'jpeg',
      })
      if (unscaled.bytes.byteLength < encoded.bytes.byteLength) {
        encoded = unscaled
      }
    }

    if (encoded.bytes.byteLength >= rawBytes.byteLength) {
      if (detectedMime === 'image/jpeg' && exifOrientation === 1) {
        return { format: 'jpeg', bytes: rawBytes }
      }
      if (detectedMime === 'image/png') {
        return { format: 'png', bytes: rawBytes }
      }
    }
  }

  return encoded
}

export async function renderPreviewPage({ canvas, page, imageMap, getPreviewBitmap, backgroundColor, dpr = 1, isCancelled }) {
  if (!canvas || !page) return

  // Decode/fetch all preview bitmaps before mutating canvas dimensions so frames never flash blank.
  const loadedItems = []
  for (const item of page.items) {
    if (isCancelled?.()) return
    const image = imageMap.get(item.imageId)
    if (!image) continue
    const preview = await getPreviewBitmap(image)
    if (isCancelled?.()) return
    loadedItems.push({ item, preview })
  }

  if (isCancelled?.()) return

  const parent = canvas.parentElement
  const targetWidth = Math.max(1, parent ? parent.getBoundingClientRect().width : canvas.clientWidth || 600)
  const safeDpr = Math.min(Math.max(dpr || 1, 1), 1.5)
  const scaleCss = targetWidth / page.width
  const displayWidth = Math.max(1, Math.round(page.width * scaleCss))
  const displayHeight = Math.max(1, Math.round(page.height * scaleCss))
  const pixelWidth = Math.max(1, Math.round(displayWidth * safeDpr))
  const pixelHeight = Math.max(1, Math.round(displayHeight * safeDpr))

  if (canvas.width !== pixelWidth) canvas.width = pixelWidth
  if (canvas.height !== pixelHeight) canvas.height = pixelHeight

  const ctx = canvas.getContext('2d', { alpha: false })
  ctx.setTransform(safeDpr, 0, 0, safeDpr, 0, 0)
  ctx.fillStyle = backgroundColor || '#ffffff'
  ctx.fillRect(0, 0, displayWidth, displayHeight)

  for (const { item, preview } of loadedItems) {
    if (!preview || !preview.canvas) continue
    const { cell, placement } = item
    const cellX = cell.x * scaleCss
    const cellY = (page.height - cell.y - cell.height) * scaleCss
    const cellW = cell.width * scaleCss
    const cellH = cell.height * scaleCss

    const centerX = (placement.x + placement.fittedWidth / 2) * scaleCss
    const centerY = (page.height - (placement.y + placement.fittedHeight / 2)) * scaleCss
    const drawW = placement.width * scaleCss
    const drawH = placement.height * scaleCss

    ctx.save()
    ctx.beginPath()
    ctx.rect(cellX, cellY, cellW, cellH)
    ctx.clip()
    ctx.translate(centerX, centerY)
    ctx.rotate((placement.rotation * Math.PI) / 180)
    ctx.drawImage(preview.canvas, -drawW / 2, -drawH / 2, drawW, drawH)
    ctx.restore()
  }
}

export async function exportImagesToPdf(images, settings = {}, options = {}) {
  const { onProgress, signal, encodeImage } = options
  const layout = calculateDocumentLayout(images, settings)
  const pdfDoc = await PDFDocument.create()
  pdfDoc.setCreator('PDFZero')
  pdfDoc.setProducer('PDFZero Image to PDF Studio')

  const bgRgb = hexToRgbTuple(layout.backgroundColor)
  let processed = 0

  for (let p = 0; p < layout.pages.length; p += 1) {
    if (signal?.aborted) {
      const error = new Error('Export cancelled.')
      error.name = 'AbortError'
      throw error
    }

    const pageSpec = layout.pages[p]
    const outPage = pdfDoc.addPage([pageSpec.width, pageSpec.height])
    outPage.drawRectangle({
      x: 0,
      y: 0,
      width: pageSpec.width,
      height: pageSpec.height,
      color: bgRgb,
    })

    for (const item of pageSpec.items) {
      if (signal?.aborted) {
        const error = new Error('Export cancelled.')
        error.name = 'AbortError'
        throw error
      }

      const image = images[item.imageIndex]
      const prepared = await prepareImageForPdf(image, layout.quality, layout.backgroundColor, encodeImage)

      let embedded
      try {
        embedded = prepared.format === 'png'
          ? await pdfDoc.embedPng(prepared.bytes)
          : await pdfDoc.embedJpg(prepared.bytes)
      } catch (embedError) {
        if (prepared.format === 'png' && typeof document !== 'undefined') {
          const fallback = await encodeImageViaCanvas(image.file || new Blob([prepared.bytes], { type: 'image/png' }), {
            maxDimension: Infinity,
            jpegQuality: 0.94,
            backgroundColor: layout.backgroundColor,
            outputFormat: 'jpeg',
          })
          embedded = await pdfDoc.embedJpg(fallback.bytes)
        } else {
          throw new Error(`Could not embed ${image.name || 'image'}: ${embedError.message}`)
        }
      }

      const { cell, placement } = item
      outPage.pushOperators(
        pushGraphicsState(),
        rectangle(cell.x, cell.y, cell.width, cell.height),
        clip(),
        endPath(),
      )
      outPage.drawImage(embedded, {
        x: placement.drawX,
        y: placement.drawY,
        width: placement.width,
        height: placement.height,
        rotate: degrees(-placement.rotation),
      })
      outPage.pushOperators(popGraphicsState())

      processed += 1
      onProgress?.({
        completed: processed,
        total: images.length,
        page: p + 1,
        totalPages: layout.pages.length,
      })
      await yieldToBrowser()
    }
  }

  if (signal?.aborted) {
    const error = new Error('Export cancelled.')
    error.name = 'AbortError'
    throw error
  }

  const bytes = await pdfDoc.save({ useObjectStreams: true, addDefaultPage: false })
  return { bytes, layout, filename: OUTPUT_FILENAME }
}

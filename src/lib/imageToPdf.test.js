import test from 'node:test'
import assert from 'node:assert/strict'
import zlib from 'node:zlib'
import { PDFDocument } from 'pdf-lib'
import {
  DEFAULT_GRID_GAP_MM,
  MM_TO_PT,
  OUTPUT_FILENAME,
  PAPER_SIZES,
  calculateDocumentLayout,
  calculateImagePlacement,
  detectImageFormatFromBytes,
  exportImagesToPdf,
  isDuplicateFile,
  normalizeHexColor,
  parseImageDimensionsFromBytes,
  parseJpegExifOrientation,
  prepareImageForPdf,
} from './imageToPdf.js'

function crc32(buf) {
  let c = 0xffffffff
  for (let i = 0; i < buf.length; i += 1) {
    c ^= buf[i]
    for (let k = 0; k < 8; k += 1) {
      c = (c >>> 1) ^ (c & 1 ? 0xedb88320 : 0)
    }
  }
  return (c ^ 0xffffffff) >>> 0
}

function makePngChunk(type, data) {
  const typeBytes = Buffer.from(type, 'ascii')
  const len = Buffer.alloc(4)
  len.writeUInt32BE(data.length, 0)
  const body = Buffer.concat([typeBytes, data])
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(body), 0)
  return Buffer.concat([len, body, crc])
}

function createTestPng(width = 4, height = 4, rgba = [255, 0, 0, 128]) {
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(width, 0)
  ihdr.writeUInt32BE(height, 4)
  ihdr[8] = 8 // bit depth
  ihdr[9] = 6 // RGBA
  ihdr[10] = 0
  ihdr[11] = 0
  ihdr[12] = 0

  const rowStride = 1 + width * 4
  const raw = Buffer.alloc(rowStride * height)
  for (let y = 0; y < height; y += 1) {
    const rowStart = y * rowStride
    raw[rowStart] = 0 // filter none
    for (let x = 0; x < width; x += 1) {
      const px = rowStart + 1 + x * 4
      raw[px] = rgba[0]
      raw[px + 1] = rgba[1]
      raw[px + 2] = rgba[2]
      raw[px + 3] = rgba[3]
    }
  }
  const idat = zlib.deflateSync(raw)
  return new Uint8Array(
    Buffer.concat([
      signature,
      makePngChunk('IHDR', ihdr),
      makePngChunk('IDAT', idat),
      makePngChunk('IEND', Buffer.alloc(0)),
    ]),
  )
}

// Valid 1x1 baseline JPEG (can be patched at SOF0 dimensions for header tests or embedded directly in pdf-lib).
function createTestJpeg() {
  return new Uint8Array([
    0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01,
    0x01, 0x01, 0x00, 0x48, 0x00, 0x48, 0x00, 0x00, 0xff, 0xdb, 0x00, 0x43,
    0x00, 0x03, 0x02, 0x02, 0x03, 0x02, 0x02, 0x03, 0x03, 0x03, 0x03, 0x04,
    0x03, 0x03, 0x04, 0x05, 0x08, 0x05, 0x05, 0x04, 0x04, 0x05, 0x0a, 0x07,
    0x07, 0x06, 0x08, 0x0c, 0x0a, 0x0c, 0x0c, 0x0b, 0x0a, 0x0b, 0x0b, 0x0d,
    0x0e, 0x12, 0x10, 0x0d, 0x0e, 0x11, 0x0e, 0x0b, 0x0b, 0x10, 0x16, 0x10,
    0x11, 0x13, 0x14, 0x15, 0x15, 0x15, 0x0c, 0x0f, 0x17, 0x18, 0x16, 0x14,
    0x18, 0x12, 0x14, 0x15, 0x14, 0xff, 0xc0, 0x00, 0x0b, 0x08, 0x00, 0x01,
    0x00, 0x01, 0x01, 0x01, 0x11, 0x00, 0xff, 0xc4, 0x00, 0x14, 0x00, 0x01,
    0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
    0x00, 0x00, 0x00, 0x09, 0xff, 0xc4, 0x00, 0x14, 0x10, 0x01, 0x00, 0x00,
    0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
    0x00, 0x00, 0xff, 0xda, 0x00, 0x08, 0x01, 0x01, 0x00, 0x00, 0x3f, 0x00,
    0xd2, 0xcf, 0x20, 0xff, 0xd9,
  ])
}

function createFakeWebpBytes(width = 640, height = 480) {
  const buf = new Uint8Array(30)
  // "RIFF" + size + "WEBP" + "VP8X"
  buf.set([0x52, 0x49, 0x46, 0x46, 0x16, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50], 0)
  buf.set([0x56, 0x50, 0x38, 0x58, 0x0a, 0x00, 0x00, 0x00, 0x10, 0x00, 0x00, 0x00], 12)
  const wMinus1 = width - 1
  const hMinus1 = height - 1
  buf[24] = wMinus1 & 0xff
  buf[25] = (wMinus1 >> 8) & 0xff
  buf[26] = (wMinus1 >> 16) & 0xff
  buf[27] = hMinus1 & 0xff
  buf[28] = (hMinus1 >> 8) & 0xff
  buf[29] = (hMinus1 >> 16) & 0xff
  return buf
}

test('detectImageFormatFromBytes identifies JPEG, PNG, WebP and rejects invalid bytes', () => {
  assert.equal(detectImageFormatFromBytes(createTestJpeg()), 'image/jpeg')
  assert.equal(detectImageFormatFromBytes(createTestPng()), 'image/png')
  assert.equal(detectImageFormatFromBytes(createFakeWebpBytes()), 'image/webp')
  assert.equal(detectImageFormatFromBytes(Buffer.from('%PDF-1.7\n...')), null)
  assert.equal(detectImageFormatFromBytes(Buffer.from('hello world')), null)
  assert.equal(detectImageFormatFromBytes(new Uint8Array(4)), null)
})

test('parseImageDimensionsFromBytes and parseJpegExifOrientation handle PNG, WebP, and EXIF JPEG', () => {
  const png = createTestPng(320, 240)
  assert.deepEqual(parseImageDimensionsFromBytes(png), { width: 320, height: 240 })

  const webp = createFakeWebpBytes(1280, 720)
  assert.deepEqual(parseImageDimensionsFromBytes(webp), { width: 1280, height: 720 })

  const jpeg = createTestJpeg()
  assert.deepEqual(parseImageDimensionsFromBytes(jpeg), { width: 1, height: 1 })
  assert.equal(parseJpegExifOrientation(jpeg), 1)

  // Build JPEG with APP1 Exif orientation = 6 (90 deg CW) little-endian
  const app1 = new Uint8Array([
    0xff, 0xe1, 0x00, 0x1e,
    0x45, 0x78, 0x69, 0x66, 0x00, 0x00, // Exif\0\0
    0x49, 0x49, 0x2a, 0x00, 0x08, 0x00, 0x00, 0x00, // II* + offset 8
    0x01, 0x00, // 1 IFD entry
    0x12, 0x01, // tag 0x0112 (Orientation)
    0x03, 0x00, // SHORT
    0x01, 0x00, 0x00, 0x00, // count 1
    0x06, 0x00, 0x00, 0x00, // value 6
  ])
  const jpegWithExif = new Uint8Array(jpeg.length + app1.length)
  jpegWithExif.set(jpeg.slice(0, 2), 0)
  jpegWithExif.set(app1, 2)
  jpegWithExif.set(jpeg.slice(2), 2 + app1.length)
  assert.equal(parseJpegExifOrientation(jpegWithExif), 6)
})

test('calculateDocumentLayout supports all paper sizes, auto orientation, and single/grid arrangements', () => {
  const images = [
    { id: '1', name: 'portrait.jpg', width: 800, height: 1200, rotation: 0 },
    { id: '2', name: 'landscape.jpg', width: 1600, height: 900, rotation: 0 },
    { id: '3', name: 'rotated.png', width: 1000, height: 500, rotation: 90 },
  ]

  for (const [paper, [w, h]] of Object.entries(PAPER_SIZES)) {
    const layout = calculateDocumentLayout(images, { paper, orientation: 'portrait', arrangement: 'single' })
    assert.equal(layout.totalPages, 3)
    for (const page of layout.pages) {
      assert.equal(page.width, w)
      assert.equal(page.height, h)
    }
  }

  // Auto orientation in single mode adapts per image (including rotated 90° image becoming portrait)
  const autoSingle = calculateDocumentLayout(images, { paper: 'A4', orientation: 'auto', arrangement: 'single' })
  assert.equal(autoSingle.pages[0].orientation, 'portrait')
  assert.equal(autoSingle.pages[1].orientation, 'landscape')
  assert.equal(autoSingle.pages[2].orientation, 'portrait')
  assert.ok(autoSingle.pages[1].width > autoSingle.pages[1].height)

  // Original dimensions respect rotation on single page mode
  const originalSingle = calculateDocumentLayout(images, { paper: 'Original', orientation: 'auto', arrangement: 'single', marginPreset: 'none' })
  assert.equal(originalSingle.pages[0].width, 800)
  assert.equal(originalSingle.pages[0].height, 1200)
  assert.equal(originalSingle.pages[1].width, 1600)
  assert.equal(originalSingle.pages[1].height, 900)
  assert.equal(originalSingle.pages[2].width, 500)
  assert.equal(originalSingle.pages[2].height, 1000)

  // Incomplete final grid page for 5 images with 4 per page and 7 images with 6 per page
  const five = Array.from({ length: 5 }, (_, i) => ({ id: `img-${i}`, name: `${i}.jpg`, width: 1000, height: 800, rotation: 0 }))
  const grid4 = calculateDocumentLayout(five, { paper: 'A4', orientation: 'portrait', arrangement: 'grid', perPage: 4, marginPreset: 'small' })
  assert.equal(grid4.totalPages, 2)
  assert.equal(grid4.pages[0].items.length, 4)
  assert.equal(grid4.pages[1].items.length, 1)
  assert.equal(grid4.pages[1].items[0].imageIndex, 4)
  assert.ok(Math.abs(grid4.pages[0].gapX - DEFAULT_GRID_GAP_MM * MM_TO_PT) < 1e-6)

  const seven = Array.from({ length: 7 }, (_, i) => ({ id: `img-${i}`, name: `${i}.jpg`, width: 800, height: 1200, rotation: 0 }))
  const grid6 = calculateDocumentLayout(seven, { paper: 'Letter', orientation: 'landscape', arrangement: 'grid', perPage: 6 })
  assert.equal(grid6.totalPages, 2)
  assert.equal(grid6.pages[0].columns, 3)
  assert.equal(grid6.pages[0].rows, 2)
  assert.equal(grid6.pages[1].items.length, 1)
})

test('calculateImagePlacement handles contain, cover, and stretch across all 4 rotations accurately', () => {
  const cell = { x: 30, y: 50, width: 240, height: 320 }
  const srcW = 400
  const srcH = 200

  for (const rotation of [0, 90, 180, 270]) {
    // Contain keeps image inside cell and preserves aspect ratio
    const contain = calculateImagePlacement(srcW, srcH, rotation, cell, 'contain')
    assert.ok(Math.abs(contain.width / srcW - contain.height / srcH) < 1e-9)
    assert.ok(contain.x >= cell.x - 1e-7)
    assert.ok(contain.y >= cell.y - 1e-7)
    assert.ok(contain.x + contain.fittedWidth <= cell.x + cell.width + 1e-7)
    assert.ok(contain.y + contain.fittedHeight <= cell.y + cell.height + 1e-7)

    // Cover fills at least the whole cell and preserves aspect ratio
    const cover = calculateImagePlacement(srcW, srcH, rotation, cell, 'cover')
    assert.ok(Math.abs(cover.width / srcW - cover.height / srcH) < 1e-9)
    assert.ok(cover.fittedWidth >= cell.width - 1e-7)
    assert.ok(cover.fittedHeight >= cell.height - 1e-7)
    assert.equal(cover.needsClip, true)

    // Stretch fills exact cell dimensions after rotation
    const stretch = calculateImagePlacement(srcW, srcH, rotation, cell, 'stretch')
    assert.ok(Math.abs(stretch.fittedWidth - cell.width) < 1e-7)
    assert.ok(Math.abs(stretch.fittedHeight - cell.height) < 1e-7)

    // Verify pdf-lib corner transform matches (x, y, fittedWidth, fittedHeight)
    const angle = (-stretch.rotation * Math.PI) / 180
    const corners = [
      [0, 0],
      [stretch.width, 0],
      [0, stretch.height],
      [stretch.width, stretch.height],
    ].map(([u, v]) => [
      stretch.drawX + u * Math.cos(angle) - v * Math.sin(angle),
      stretch.drawY + u * Math.sin(angle) + v * Math.cos(angle),
    ])
    const minX = Math.min(...corners.map(([x]) => x))
    const maxX = Math.max(...corners.map(([x]) => x))
    const minY = Math.min(...corners.map(([, y]) => y))
    const maxY = Math.max(...corners.map(([, y]) => y))
    assert.ok(Math.abs(minX - cell.x) < 1e-6)
    assert.ok(Math.abs(minY - cell.y) < 1e-6)
    assert.ok(Math.abs(maxX - (cell.x + cell.width)) < 1e-6)
    assert.ok(Math.abs(maxY - (cell.y + cell.height)) < 1e-6)
  }
})

test('margins and background color validation rejects invalid values', () => {
  const images = [{ id: '1', name: 'a.jpg', width: 400, height: 600, rotation: 0 }]

  assert.equal(normalizeHexColor('#ABC'), '#aabbcc')
  assert.equal(normalizeHexColor('#1E293B'), '#1e293b')
  assert.equal(normalizeHexColor('red'), null)

  assert.throws(
    () => calculateDocumentLayout(images, { marginPreset: 'custom', customMarginMm: '' }),
    /Custom margin/,
  )
  assert.throws(
    () => calculateDocumentLayout(images, { marginPreset: 'custom', customMarginMm: -5 }),
    /Custom margin/,
  )
  assert.throws(
    () => calculateDocumentLayout(images, { paper: 'A5', marginPreset: 'custom', customMarginMm: 80 }),
    /Margins leave no room/,
  )
  assert.throws(
    () => calculateDocumentLayout(images, { backgroundPreset: 'custom', customBackground: '#12' }),
    /valid hex color/,
  )
})

test('isDuplicateFile prevents accidental duplicate imports', () => {
  const existing = [{ name: 'photo.jpg', size: 12345, lastModified: 1700000000 }]
  assert.equal(isDuplicateFile({ name: 'photo.jpg', size: 12345, lastModified: 1700000000 }, existing), true)
  assert.equal(isDuplicateFile({ name: 'photo-2.jpg', size: 12345, lastModified: 1700000000 }, existing), false)
  assert.equal(isDuplicateFile({ name: 'photo.jpg', size: 99999, lastModified: 1700000000 }, existing), false)
})

test('exportImagesToPdf generates valid multi-page PDFs across modes, rotations, backgrounds, and cancellation', async () => {
  const jpegBytes = createTestJpeg()
  const pngBytes = createTestPng(8, 6, [16, 185, 129, 180])
  const webpBytes = createFakeWebpBytes(100, 50)

  const images = [
    { id: 'a', name: 'first.jpg', width: 800, height: 600, rotation: 0, mimeType: 'image/jpeg', bytes: jpegBytes },
    { id: 'b', name: 'second.png', width: 600, height: 800, rotation: 90, mimeType: 'image/png', bytes: pngBytes },
    { id: 'c', name: 'third.webp', width: 1000, height: 500, rotation: 180, mimeType: 'image/webp', bytes: webpBytes },
  ]

  // In Node without DOM canvas, stub WebP transcoding via encodeImage hook
  const encodeImage = async ({ detectedMime }) => (
    detectedMime === 'image/webp'
      ? { format: 'png', bytes: pngBytes }
      : { format: detectedMime === 'image/png' ? 'png' : 'jpeg', bytes: detectedMime === 'image/png' ? pngBytes : jpegBytes }
  )

  const progressEvents = []
  const singleResult = await exportImagesToPdf(
    images,
    {
      paper: 'Legal',
      orientation: 'auto',
      fit: 'cover',
      marginPreset: 'medium',
      backgroundPreset: 'custom',
      customBackground: '#1e293b',
      quality: 'high',
      arrangement: 'single',
    },
    {
      onProgress: (p) => progressEvents.push(p),
      encodeImage,
    },
  )

  assert.equal(singleResult.filename, OUTPUT_FILENAME)
  assert.equal(progressEvents.length, 3)
  assert.deepEqual(progressEvents[2], { completed: 3, total: 3, page: 3, totalPages: 3 })

  const singleDoc = await PDFDocument.load(singleResult.bytes)
  assert.equal(singleDoc.getPageCount(), 3)
  assert.equal(singleDoc.getPages()[0].getWidth(), 1008)
  assert.equal(singleDoc.getPages()[0].getHeight(), 612)
  // Second image (600x800) rotated 90 deg becomes landscape (800x600)
  assert.equal(singleDoc.getPages()[1].getWidth(), 1008)
  assert.equal(singleDoc.getPages()[1].getHeight(), 612)

  // Grid mode 2 per page with 3 images -> 2 pages (2 on page 1, 1 on page 2)
  const gridResult = await exportImagesToPdf(
    images,
    {
      paper: 'A5',
      orientation: 'portrait',
      fit: 'contain',
      marginPreset: 'small',
      backgroundPreset: 'black',
      quality: 'high',
      arrangement: 'grid',
      perPage: 2,
    },
    { encodeImage },
  )
  const gridDoc = await PDFDocument.load(gridResult.bytes)
  assert.equal(gridDoc.getPageCount(), 2)
  assert.equal(gridDoc.getPages()[0].getWidth(), PAPER_SIZES.A5[0])
  assert.equal(gridDoc.getPages()[0].getHeight(), PAPER_SIZES.A5[1])

  // High Quality without custom encodeImage keeps raw JPEG & PNG bytes directly
  const rawHigh = await prepareImageForPdf(images[0], 'high', '#ffffff')
  assert.equal(rawHigh.format, 'jpeg')
  assert.equal(rawHigh.bytes, jpegBytes)

  const rawPngHigh = await prepareImageForPdf(images[1], 'high', '#000000')
  assert.equal(rawPngHigh.format, 'png')
  assert.equal(rawPngHigh.bytes, pngBytes)

  // AbortSignal cancellation
  const controller = new AbortController()
  controller.abort()
  await assert.rejects(
    () => exportImagesToPdf(images, { paper: 'A4', quality: 'high' }, { signal: controller.signal, encodeImage }),
    (err) => err.name === 'AbortError',
  )
})

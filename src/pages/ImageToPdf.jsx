import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useDropzone } from 'react-dropzone'
import {
  AlertCircle,
  ArrowDownToLine,
  Check,
  ChevronLeft,
  ChevronRight,
  FileText,
  Images,
  Info,
  Loader2,
  Minus,
  Plus,
  RotateCcw,
  RotateCw,
  Share2,
  Trash2,
  Upload,
  X,
} from 'lucide-react'
import Navbar from '../components/layout/Navbar.jsx'
import {
  BACKGROUND_PRESETS,
  DEFAULT_SETTINGS,
  FIT_OPTIONS,
  GRID_PRESETS,
  MARGIN_PRESETS,
  MM_TO_PT,
  ORIENTATION_OPTIONS,
  OUTPUT_FILENAME,
  PAPER_OPTIONS,
  QUALITY_PRESETS,
  calculateDocumentLayout,
  decodePreviewCanvas,
  exportImagesToPdf,
  getRotatedDimensions,
  inspectAndLoadImage,
  isDuplicateFile,
  normalizeHexColor,
  normalizeRotation,
  readableFileSize,
  renderPreviewPage,
} from '../lib/imageToPdf.js'
import styles from './ImageToPdf.module.css'

const MAX_PREVIEW_CACHE = 8

function PreviewCanvas({ page, imageMap, getPreviewBitmap, backgroundColor, zoom, onError }) {
  const canvasRef = useRef(null)
  const renderTokenRef = useRef(0)

  useEffect(() => {
    let disposed = false
    let frame = null
    const canvas = canvasRef.current
    if (!canvas || !page) return undefined

    const runRender = () => {
      frame = null
      const parent = canvas.parentElement
      if (!parent) return
      const rect = parent.getBoundingClientRect()
      if (rect.width < 2 || rect.height < 2) return

      const token = ++renderTokenRef.current
      renderPreviewPage({
        canvas,
        page,
        imageMap,
        getPreviewBitmap,
        backgroundColor,
        dpr: window.devicePixelRatio || 1,
        isCancelled: () => disposed || token !== renderTokenRef.current,
      }).catch((err) => {
        if (!disposed && token === renderTokenRef.current) {
          onError(err?.message || 'Unable to render page preview.')
        }
      })
    }

    const schedule = () => {
      if (frame !== null) cancelAnimationFrame(frame)
      frame = requestAnimationFrame(runRender)
    }

    schedule()
    const observer = typeof ResizeObserver !== 'undefined'
      ? new ResizeObserver(() => schedule())
      : null
    if (observer && canvas.parentElement) {
      observer.observe(canvas.parentElement)
    }

    return () => {
      disposed = true
      renderTokenRef.current += 1
      if (frame !== null) cancelAnimationFrame(frame)
      observer?.disconnect()
      canvas.width = 1
      canvas.height = 1
    }
  }, [page, imageMap, getPreviewBitmap, backgroundColor, zoom, onError])

  return (
    <canvas
      ref={canvasRef}
      className={styles.pageCanvas}
      aria-label={`Preview of PDF page ${page?.pageNumber || 1}`}
    />
  )
}

export default function ImageToPdf() {
  const [images, setImages] = useState([])
  const [settings, setSettings] = useState(DEFAULT_SETTINGS)
  const [customHexDraft, setCustomHexDraft] = useState(DEFAULT_SETTINGS.customBackground)
  const [pageIndex, setPageIndex] = useState(0)
  const [zoom, setZoom] = useState(100)
  const [stageSize, setStageSize] = useState({ width: 540, height: 520 })
  const [importing, setImporting] = useState(false)
  const [importProgress, setImportProgress] = useState(null)
  const [fileError, setFileError] = useState('')
  const [fileNotice, setFileNotice] = useState('')
  const [previewError, setPreviewError] = useState('')
  const [exporting, setExporting] = useState(false)
  const [exportProgress, setExportProgress] = useState(null)
  const [exportError, setExportError] = useState('')
  const [output, setOutput] = useState(null)
  const [draggingId, setDraggingId] = useState(null)
  const [dragOverId, setDragOverId] = useState(null)

  const stageRef = useRef(null)
  const imagesRef = useRef([])
  const nextIdRef = useRef(1)
  const importGenRef = useRef(0)
  const exportGenRef = useRef(0)
  const exportAbortRef = useRef(null)
  const outputUrlRef = useRef(null)
  const previewCacheRef = useRef(new Map())
  const previewInFlightRef = useRef(new Map())
  const dragIdRef = useRef(null)
  const unmountedRef = useRef(false)

  imagesRef.current = images

  useEffect(() => {
    const previousTitle = document.title
    document.title = 'Image to PDF Studio · PDFZero'
    return () => {
      document.title = previousTitle
    }
  }, [])

  useEffect(() => {
    const node = stageRef.current
    if (!node || typeof ResizeObserver === 'undefined') return undefined

    const updateSize = () => {
      const rect = node.getBoundingClientRect()
      if (rect.width > 0 && rect.height > 0) {
        setStageSize({ width: rect.width, height: rect.height })
      }
    }

    updateSize()
    const observer = new ResizeObserver(updateSize)
    observer.observe(node)
    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    // Reset on mount (including React.StrictMode dev double-invocation).
    unmountedRef.current = false
    const cache = previewCacheRef.current
    const inFlight = previewInFlightRef.current

    return () => {
      unmountedRef.current = true
      importGenRef.current += 1
      exportGenRef.current += 1
      exportAbortRef.current?.abort()
      if (outputUrlRef.current) {
        URL.revokeObjectURL(outputUrlRef.current)
        outputUrlRef.current = null
      }
      for (const img of imagesRef.current) {
        if (img.thumbnailUrl) URL.revokeObjectURL(img.thumbnailUrl)
      }
      for (const entry of cache.values()) {
        entry.release?.()
      }
      cache.clear()
      inFlight.clear()
    }
  }, [])

  const invalidateOutput = useCallback(() => {
    if (outputUrlRef.current) {
      URL.revokeObjectURL(outputUrlRef.current)
      outputUrlRef.current = null
    }
    setOutput(null)
  }, [])

  const evictPreviewBitmap = useCallback((id) => {
    const cache = previewCacheRef.current
    const existing = cache.get(id)
    if (existing) {
      existing.release?.()
      cache.delete(id)
    }
  }, [])

  const getPreviewBitmap = useCallback((image) => {
    const cache = previewCacheRef.current
    const cached = cache.get(image.id)
    if (cached) {
      cache.delete(image.id)
      cache.set(image.id, cached)
      return Promise.resolve(cached)
    }

    const inFlight = previewInFlightRef.current
    if (inFlight.has(image.id)) {
      return inFlight.get(image.id)
    }

    const promise = decodePreviewCanvas(image.file)
      .then((entry) => {
        inFlight.delete(image.id)
        if (unmountedRef.current || !imagesRef.current.some((item) => item.id === image.id)) {
          entry.release?.()
          return null
        }
        if (cache.has(image.id)) {
          cache.get(image.id)?.release?.()
          cache.delete(image.id)
        }
        cache.set(image.id, entry)
        while (cache.size > MAX_PREVIEW_CACHE) {
          const oldestKey = cache.keys().next().value
          const oldest = cache.get(oldestKey)
          oldest?.release?.()
          cache.delete(oldestKey)
        }
        return entry
      })
      .catch((err) => {
        inFlight.delete(image.id)
        throw err
      })

    inFlight.set(image.id, promise)
    return promise
  }, [])

  const importFiles = useCallback(async (candidates = [], rejectedFiles = []) => {
    const incoming = Array.from(candidates || [])
    const rejected = Array.from(rejectedFiles || [])
    if (!incoming.length && !rejected.length) return

    const generation = ++importGenRef.current
    setFileError('')
    setFileNotice('')
    setPreviewError('')
    setExportError('')

    const rejectedNames = rejected
      .map((entry) => entry?.file?.name || entry?.name)
      .filter(Boolean)

    if (!incoming.length) {
      const msg = rejectedNames.length
        ? `Unsupported file type (${rejectedNames.slice(0, 3).join(', ')}${rejectedNames.length > 3 ? '…' : ''}). Please choose JPG, PNG, or WebP images.`
        : 'Only JPG, PNG, and WebP images are supported.'
      setFileError(msg)
      return
    }

    setImporting(true)
    setImportProgress({ completed: 0, total: incoming.length })

    const loaded = []
    const failed = []
    let skippedDuplicates = 0
    const known = [...imagesRef.current]

    try {
      for (let i = 0; i < incoming.length; i += 1) {
        if (unmountedRef.current || generation !== importGenRef.current) break

        const candidate = incoming[i]
        if (isDuplicateFile(candidate, known)) {
          skippedDuplicates += 1
          setImportProgress({ completed: i + 1, total: incoming.length })
          continue
        }

        try {
          const id = `img-${nextIdRef.current++}`
          const item = await inspectAndLoadImage(candidate, id)
          if (unmountedRef.current || generation !== importGenRef.current) {
            if (item.thumbnailUrl) URL.revokeObjectURL(item.thumbnailUrl)
            break
          }
          loaded.push(item)
          known.push(item)
        } catch (err) {
          failed.push(err?.message || `${candidate.name} could not be loaded.`)
        }

        setImportProgress({ completed: i + 1, total: incoming.length })
        if (i < incoming.length - 1) {
          await new Promise((resolve) => setTimeout(resolve, 0))
        }
      }

      if (unmountedRef.current || generation !== importGenRef.current) return

      if (loaded.length > 0) {
        setImages((prev) => [...prev, ...loaded])
        invalidateOutput()
      }

      const errorParts = []
      if (rejectedNames.length) {
        errorParts.push(`Unsupported format: ${rejectedNames.slice(0, 3).join(', ')}${rejectedNames.length > 3 ? ` (+${rejectedNames.length - 3} more)` : ''}.`)
      }
      if (failed.length) {
        errorParts.push(failed.slice(0, 2).join(' ') + (failed.length > 2 ? ` (+${failed.length - 2} more unreadable)` : ''))
      }
      if (errorParts.length) {
        setFileError(errorParts.join(' '))
      }

      if (skippedDuplicates > 0) {
        setFileNotice(`Skipped ${skippedDuplicates} duplicate ${skippedDuplicates === 1 ? 'image' : 'images'}.`)
      }
    } finally {
      if (!unmountedRef.current && generation === importGenRef.current) {
        setImporting(false)
        setImportProgress(null)
      }
    }
  }, [invalidateOutput])

  const onDrop = useCallback((accepted, rejected) => {
    if (dragIdRef.current) return
    importFiles(accepted, rejected)
  }, [importFiles])

  const { getRootProps, getInputProps, isDragActive, open } = useDropzone({
    accept: {
      'image/jpeg': ['.jpg', '.jpeg'],
      'image/png': ['.png'],
      'image/webp': ['.webp'],
    },
    multiple: true,
    noClick: true,
    noKeyboard: true,
    onDrop,
  })

  const updateSetting = useCallback((key, value) => {
    invalidateOutput()
    setExportError('')
    setPreviewError('')
    setSettings((prev) => ({ ...prev, [key]: value }))
  }, [invalidateOutput])

  const resetSettings = useCallback(() => {
    invalidateOutput()
    setExportError('')
    setPreviewError('')
    setSettings(DEFAULT_SETTINGS)
    setCustomHexDraft(DEFAULT_SETTINGS.customBackground)
  }, [invalidateOutput])

  const rotateImage = useCallback((id, delta) => {
    invalidateOutput()
    setPreviewError('')
    setImages((prev) => prev.map((img) => (
      img.id === id
        ? { ...img, rotation: normalizeRotation(img.rotation + delta) }
        : img
    )))
  }, [invalidateOutput])

  const removeImage = useCallback((id) => {
    invalidateOutput()
    setPreviewError('')
    evictPreviewBitmap(id)
    setImages((prev) => {
      const target = prev.find((img) => img.id === id)
      if (target?.thumbnailUrl) URL.revokeObjectURL(target.thumbnailUrl)
      return prev.filter((img) => img.id !== id)
    })
  }, [evictPreviewBitmap, invalidateOutput])

  const clearAllImages = useCallback(() => {
    importGenRef.current += 1
    exportGenRef.current += 1
    exportAbortRef.current?.abort()
    setExporting(false)
    setExportProgress(null)
    setImporting(false)
    setImportProgress(null)
    invalidateOutput()
    setFileError('')
    setFileNotice('')
    setPreviewError('')
    setExportError('')
    setPageIndex(0)
    for (const img of imagesRef.current) {
      if (img.thumbnailUrl) URL.revokeObjectURL(img.thumbnailUrl)
    }
    for (const entry of previewCacheRef.current.values()) {
      entry.release?.()
    }
    previewCacheRef.current.clear()
    previewInFlightRef.current.clear()
    setImages([])
  }, [invalidateOutput])

  const moveImage = useCallback((fromIndex, toIndex) => {
    if (fromIndex === toIndex || fromIndex < 0 || toIndex < 0) return
    invalidateOutput()
    setPreviewError('')
    setImages((prev) => {
      if (fromIndex >= prev.length || toIndex >= prev.length) return prev
      const next = [...prev]
      const [moved] = next.splice(fromIndex, 1)
      next.splice(toIndex, 0, moved)
      return next
    })
  }, [invalidateOutput])

  const handleCardDragStart = (id, e) => {
    dragIdRef.current = id
    setDraggingId(id)
    if (e?.dataTransfer) {
      e.dataTransfer.effectAllowed = 'move'
      try {
        e.dataTransfer.setData('text/plain', id)
      } catch {
        // Ignore restricted dataTransfer environments
      }
    }
  }

  const handleCardDragOver = (e, id) => {
    if (!dragIdRef.current) return
    e.preventDefault()
    if (e.dataTransfer) e.dataTransfer.dropEffect = 'move'
    if (dragOverId !== id) setDragOverId(id)
  }

  const handleCardDrop = (e, targetId) => {
    if (!dragIdRef.current) return
    e.preventDefault()
    e.stopPropagation()
    const sourceId = dragIdRef.current
    dragIdRef.current = null
    setDraggingId(null)
    setDragOverId(null)
    if (sourceId === targetId) return
    const fromIndex = imagesRef.current.findIndex((img) => img.id === sourceId)
    const toIndex = imagesRef.current.findIndex((img) => img.id === targetId)
    if (fromIndex !== -1 && toIndex !== -1) {
      moveImage(fromIndex, toIndex)
    }
  }

  const handleCardDragEnd = () => {
    dragIdRef.current = null
    setDraggingId(null)
    setDragOverId(null)
  }

  const handleOrganizerFileDrop = (e) => {
    if (dragIdRef.current) return
    const droppedFiles = e.dataTransfer?.files
    if (!droppedFiles || !droppedFiles.length) return
    e.preventDefault()
    const accepted = []
    const rejected = []
    for (const f of droppedFiles) {
      const ext = f.name?.toLowerCase() || ''
      const isSupported =
        f.type === 'image/jpeg' ||
        f.type === 'image/png' ||
        f.type === 'image/webp' ||
        /\.(jpe?g|png|webp)$/i.test(ext)
      if (isSupported) accepted.push(f)
      else rejected.push({ file: f })
    }
    importFiles(accepted, rejected)
  }

  const layoutState = useMemo(() => {
    if (!images.length) return { value: null, error: '' }
    try {
      return { value: calculateDocumentLayout(images, settings), error: '' }
    } catch (err) {
      return { value: null, error: err.message || 'Invalid layout configuration.' }
    }
  }, [images, settings])

  const layout = layoutState.value
  const totalPages = layout ? layout.totalPages : 0

  useEffect(() => {
    if (totalPages > 0 && pageIndex >= totalPages) {
      setPageIndex(totalPages - 1)
    }
  }, [totalPages, pageIndex])

  const activePage = layout ? layout.pages[Math.min(pageIndex, layout.pages.length - 1)] : null

  const imageMap = useMemo(() => {
    const map = new Map()
    for (const img of images) map.set(img.id, img)
    return map
  }, [images])

  const activeImageIds = useMemo(() => {
    if (!activePage) return new Set()
    return new Set(activePage.items.map((item) => item.imageId))
  }, [activePage])

  const totalSize = useMemo(
    () => images.reduce((sum, img) => sum + (img.size || 0), 0),
    [images],
  )

  const reportPreviewError = useCallback((message) => {
    setPreviewError(message)
  }, [])

  const sheetDisplayWidth = useMemo(() => {
    if (!activePage) return undefined
    const availW = Math.max(180, stageSize.width - 56)
    const availH = Math.max(180, stageSize.height - 56)
    const aspect = activePage.width / activePage.height
    const fitWidth = Math.min(availW, availH * aspect, 560)
    return Math.max(120, Math.round((fitWidth * zoom) / 100))
  }, [activePage, stageSize, zoom])

  const previewMetaText = useMemo(() => {
    if (!images.length) return 'Live PDF preview'
    if (!activePage) return `${images.length} ${images.length === 1 ? 'image' : 'images'} loaded`
    const firstItem = activePage.items[0]
    const lastItem = activePage.items[activePage.items.length - 1]
    if (!firstItem) return `Page ${activePage.pageNumber} of ${totalPages}`
    if (activePage.items.length === 1) {
      const img = imageMap.get(firstItem.imageId)
      return `Image ${firstItem.imageIndex + 1} of ${images.length}${img ? ` · ${img.name}` : ''}`
    }
    return `Images ${firstItem.imageIndex + 1}–${lastItem.imageIndex + 1} of ${images.length}`
  }, [images.length, activePage, totalPages, imageMap])

  const dimensionsLabel = useMemo(() => {
    if (!activePage) return 'A4 · Auto'
    const mmW = Math.round(activePage.width / MM_TO_PT)
    const mmH = Math.round(activePage.height / MM_TO_PT)
    const orient = activePage.orientation === 'landscape' ? 'Landscape' : 'Portrait'
    if (settings.paper === 'Original' && activePage.items.length === 1) {
      const img = imageMap.get(activePage.items[0].imageId)
      if (img) {
        const rot = getRotatedDimensions(img.width, img.height, img.rotation)
        return `${rot.width} × ${rot.height} px · ${mmW} × ${mmH} mm · ${orient}`
      }
    }
    return `${mmW} × ${mmH} mm · ${orient}`
  }, [activePage, settings.paper, imageMap])

  const handleExport = async () => {
    if (!images.length || !layout || exporting || importing) return

    const generation = ++exportGenRef.current
    const controller = new AbortController()
    exportAbortRef.current = controller

    invalidateOutput()
    setExporting(true)
    setExportError('')
    setExportProgress({ completed: 0, total: images.length, page: 1, totalPages })

    try {
      const result = await exportImagesToPdf(images, settings, {
        signal: controller.signal,
        onProgress: (progress) => {
          if (!unmountedRef.current && generation === exportGenRef.current) {
            setExportProgress(progress)
          }
        },
      })

      if (unmountedRef.current || generation !== exportGenRef.current) return

      const blob = new Blob([result.bytes], { type: 'application/pdf' })
      const url = URL.createObjectURL(blob)
      if (outputUrlRef.current) URL.revokeObjectURL(outputUrlRef.current)
      outputUrlRef.current = url
      setOutput({
        url,
        filename: result.filename || OUTPUT_FILENAME,
        pages: result.layout.totalPages,
        byteLength: result.bytes.byteLength,
      })
    } catch (err) {
      if (err?.name === 'AbortError') return
      if (!unmountedRef.current && generation === exportGenRef.current) {
        const msg = err?.message || 'The PDF could not be created.'
        if (/memory|allocation|out of/i.test(msg)) {
          setExportError('Your browser ran out of memory processing these images. Try Balanced or Smaller File Size quality, or fewer images at once.')
        } else {
          setExportError(msg)
        }
      }
    } finally {
      if (!unmountedRef.current && generation === exportGenRef.current) {
        setExporting(false)
        setExportProgress(null)
        exportAbortRef.current = null
      }
    }
  }

  const cancelExport = () => {
    exportGenRef.current += 1
    exportAbortRef.current?.abort()
    exportAbortRef.current = null
    setExporting(false)
    setExportProgress(null)
  }

  let supportsFileShare = false
  try {
    supportsFileShare = typeof File !== 'undefined' &&
      typeof navigator !== 'undefined' &&
      typeof navigator.share === 'function' &&
      typeof navigator.canShare === 'function' &&
      navigator.canShare({ files: [new File([], OUTPUT_FILENAME, { type: 'application/pdf' })] })
  } catch {
    supportsFileShare = false
  }

  const sharePdf = async () => {
    if (!output || !navigator.canShare || !navigator.share) return
    try {
      const blob = await (await fetch(output.url)).blob()
      const file = new File([blob], output.filename, { type: 'application/pdf' })
      if (navigator.canShare({ files: [file] })) {
        await navigator.share({ files: [file], title: output.filename })
      }
    } catch (err) {
      if (err?.name !== 'AbortError') {
        setExportError('Sharing is unavailable on this browser. Use Save PDF or Open PDF instead.')
      }
    }
  }

  const customColorValid = settings.backgroundPreset !== 'custom' || Boolean(normalizeHexColor(customHexDraft))
  const orientationForGrid = settings.orientation === 'auto'
    ? (activePage?.orientation || 'portrait')
    : settings.orientation
  const activeQualityMeta = QUALITY_PRESETS.find((q) => q.id === settings.quality) || QUALITY_PRESETS[1]

  return (
    <div className={styles.page}>
      <Navbar variant="app" />
      <main className={styles.main}>
        <header className={styles.pageHeader}>
          <div>
            <div className={styles.eyebrow}>
              <Images size={13} /> PDF TOOL · IMAGE CONVERTER
            </div>
            <h1>Image to PDF Studio</h1>
          </div>
          <p>Combine JPG, PNG, and WebP images into a custom, print-ready PDF.</p>
        </header>

        <div className={`${styles.workspace} ${images.length > 0 ? styles.workspaceHasImages : ''}`}>
          <input {...getInputProps({ 'aria-label': 'Choose image files' })} />

          {images.length > 0 && (
            <aside
              className={styles.organizerPanel}
              aria-label="Imported images"
              onDragOver={(e) => {
                if (!dragIdRef.current && e.dataTransfer?.types?.includes('Files')) {
                  e.preventDefault()
                }
              }}
              onDrop={handleOrganizerFileDrop}
            >
              <div className={styles.organizerHeader}>
                <div className={styles.organizerTitleGroup}>
                  <h2>Images</h2>
                  <span className={styles.countBadge}>
                    {images.length} {images.length === 1 ? 'image' : 'images'} · {readableFileSize(totalSize)}
                  </span>
                </div>
                <div className={styles.organizerActions}>
                  <button
                    type="button"
                    className={styles.secondaryBtn}
                    onClick={open}
                    disabled={importing || exporting}
                  >
                    <Plus size={13} /> Add
                  </button>
                  <button
                    type="button"
                    className={styles.dangerGhostBtn}
                    onClick={clearAllImages}
                    disabled={exporting}
                  >
                    <Trash2 size={13} /> Clear all
                  </button>
                </div>
              </div>

              {importing && importProgress && (
                <div className={styles.inlineStatus} role="status">
                  <Loader2 size={13} className={styles.spin} />
                  <span>
                    Adding {importProgress.completed} of {importProgress.total}…
                  </span>
                </div>
              )}

              {(fileError || fileNotice) && (
                <div className={styles.feedbackStack}>
                  {fileError && (
                    <div className={styles.errorBanner} role="alert">
                      <span>{fileError}</span>
                      <button type="button" aria-label="Dismiss error" onClick={() => setFileError('')}>
                        <X size={13} />
                      </button>
                    </div>
                  )}
                  {fileNotice && (
                    <div className={styles.infoBanner} role="status">
                      <span>{fileNotice}</span>
                      <button type="button" aria-label="Dismiss notice" onClick={() => setFileNotice('')}>
                        <X size={13} />
                      </button>
                    </div>
                  )}
                </div>
              )}

              <div className={styles.thumbGrid}>
                {images.map((img, index) => {
                  const rotated = getRotatedDimensions(img.width, img.height, img.rotation)
                  const isOnActivePage = activeImageIds.has(img.id)
                  const isDragging = draggingId === img.id
                  const isOver = dragOverId === img.id && draggingId !== img.id
                  const targetPageIndex = layout ? Math.floor(index / layout.perPage) : 0

                  return (
                    <article
                      key={img.id}
                      draggable={!exporting}
                      onDragStart={(e) => handleCardDragStart(img.id, e)}
                      onDragOver={(e) => handleCardDragOver(e, img.id)}
                      onDrop={(e) => handleCardDrop(e, img.id)}
                      onDragEnd={handleCardDragEnd}
                      className={
                        styles.thumbCard +
                        (isOnActivePage ? ' ' + styles.thumbCardActive : '') +
                        (isDragging ? ' ' + styles.thumbCardDragging : '') +
                        (isOver ? ' ' + styles.thumbCardOver : '')
                      }
                    >
                      <div
                        className={styles.thumbPreviewBox}
                        onClick={() => setPageIndex(targetPageIndex)}
                        role="button"
                        tabIndex={0}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault()
                            setPageIndex(targetPageIndex)
                          }
                        }}
                        title={`Click to preview page ${targetPageIndex + 1}`}
                      >
                        <span className={styles.orderBadge}>#{index + 1}</span>
                        {img.rotation !== 0 && <span className={styles.rotBadge}>{img.rotation}°</span>}
                        <img
                          src={img.thumbnailUrl}
                          alt={img.name}
                          draggable={false}
                          className={styles.thumbImg}
                          style={{ transform: `rotate(${img.rotation}deg)` }}
                        />
                      </div>

                      <div className={styles.thumbMeta}>
                        <strong title={img.name}>{img.name}</strong>
                        <span>
                          {rotated.width} × {rotated.height} · {readableFileSize(img.size)}
                        </span>
                      </div>

                      <div className={styles.thumbControls}>
                        <button
                          type="button"
                          aria-label={`Move ${img.name} earlier`}
                          title="Move earlier"
                          disabled={index === 0 || exporting}
                          onClick={() => moveImage(index, index - 1)}
                        >
                          <ChevronLeft size={14} />
                        </button>
                        <button
                          type="button"
                          aria-label={`Move ${img.name} later`}
                          title="Move later"
                          disabled={index === images.length - 1 || exporting}
                          onClick={() => moveImage(index, index + 1)}
                        >
                          <ChevronRight size={14} />
                        </button>
                        <button
                          type="button"
                          aria-label={`Rotate ${img.name} counterclockwise`}
                          title="Rotate 90° left"
                          disabled={exporting}
                          onClick={() => rotateImage(img.id, -90)}
                        >
                          <RotateCcw size={13} />
                        </button>
                        <button
                          type="button"
                          aria-label={`Rotate ${img.name} clockwise`}
                          title="Rotate 90° right"
                          disabled={exporting}
                          onClick={() => rotateImage(img.id, 90)}
                        >
                          <RotateCw size={13} />
                        </button>
                        <button
                          type="button"
                          className={styles.thumbRemoveBtn}
                          aria-label={`Remove ${img.name}`}
                          title="Remove image"
                          disabled={exporting}
                          onClick={() => removeImage(img.id)}
                        >
                          <X size={14} />
                        </button>
                      </div>
                    </article>
                  )
                })}
              </div>
            </aside>
          )}

          <section className={styles.previewPanel} aria-label="Document preview">
            <div className={styles.previewTopbar}>
              <div>
                <span className={styles.previewHeading}>Document preview</span>
                <span className={styles.previewMeta}>{previewMetaText}</span>
              </div>
              <div className={styles.previewActions}>
                <button
                  type="button"
                  aria-label="Zoom out"
                  onClick={() => setZoom((v) => Math.max(50, v - 10))}
                  disabled={zoom <= 50}
                >
                  <Minus size={14} />
                </button>
                <button
                  type="button"
                  className={styles.zoomValueBtn}
                  onClick={() => setZoom(100)}
                  title="Reset zoom to 100%"
                  aria-label={`Zoom ${zoom} percent, click to reset`}
                >
                  {zoom}%
                </button>
                <button
                  type="button"
                  aria-label="Zoom in"
                  onClick={() => setZoom((v) => Math.min(200, v + 10))}
                  disabled={zoom >= 200}
                >
                  <Plus size={14} />
                </button>
              </div>
            </div>

            <div
              {...getRootProps({
                ref: stageRef,
                className:
                  styles.previewStage +
                  (!images.length ? ' ' + styles.previewStageEmpty : '') +
                  (isDragActive ? ' ' + styles.previewDragActive : ''),
              })}
            >
              {importing && !images.length && (
                <div className={styles.previewState} role="status">
                  <Loader2 className={styles.spin} size={26} />
                  <strong>Reading your images…</strong>
                  <span>
                    {importProgress
                      ? `Preparing ${importProgress.completed} of ${importProgress.total} locally in this browser`
                      : 'Preparing images in this browser'}
                  </span>
                </div>
              )}

              {!importing && !images.length && (
                <div
                  className={styles.emptyPageCard}
                  onClick={() => open()}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault()
                      open()
                    }
                  }}
                >
                  <div className={styles.previewUploadIcon}>
                    <Upload size={24} />
                  </div>
                  <strong>{isDragActive ? 'Drop images here' : 'Drop your images here'}</strong>
                  <span>
                    Drag &amp; drop or browse JPG, PNG, and WebP files to build a custom multi-page PDF.
                  </span>
                  <div className={styles.formatChips} aria-hidden="true">
                    <span>JPG / JPEG</span>
                    <span>PNG (Alpha)</span>
                    <span>WebP</span>
                  </div>
                  <button
                    type="button"
                    className={styles.primaryActionBtn}
                    disabled={importing}
                    onClick={(e) => {
                      e.stopPropagation()
                      open()
                    }}
                  >
                    <Upload size={15} /> Choose images
                  </button>
                  <div className={styles.previewLocalNote}>
                    <AlertCircle size={13} /> 100% local · Files never leave your device
                  </div>
                  {fileError && (
                    <p className={styles.previewFileError} role="alert">
                      {fileError}
                    </p>
                  )}
                </div>
              )}

              {images.length > 0 && activePage && (
                <div
                  className={styles.sheetWrap}
                  style={{
                    width: sheetDisplayWidth ? `${sheetDisplayWidth}px` : undefined,
                    aspectRatio: `${activePage.width} / ${activePage.height}`,
                  }}
                  aria-label={`Output page ${activePage.pageNumber}`}
                >
                  <div
                    className={styles.sheetPaper}
                    style={{ backgroundColor: layout.backgroundColor }}
                  >
                    <PreviewCanvas
                      page={activePage}
                      imageMap={imageMap}
                      getPreviewBitmap={getPreviewBitmap}
                      backgroundColor={layout.backgroundColor}
                      zoom={zoom}
                      onError={reportPreviewError}
                    />
                  </div>
                </div>
              )}

              {images.length > 0 && layoutState.error && (
                <div className={styles.previewState} role="alert">
                  <strong>Layout needs adjustment</strong>
                  <span>{layoutState.error}</span>
                </div>
              )}

              {previewError && (
                <div className={styles.previewFallback} role="status">
                  {previewError} You can still adjust settings or export.
                </div>
              )}

              {isDragActive && images.length > 0 && (
                <div className={styles.dropOverlay}>Drop images to add them to your PDF</div>
              )}
            </div>

            <div className={styles.previewFooter}>
              <div className={styles.sheetNav}>
                <button
                  type="button"
                  aria-label="Previous page"
                  onClick={() => setPageIndex((v) => Math.max(0, v - 1))}
                  disabled={!images.length || pageIndex === 0}
                >
                  <ChevronLeft size={16} />
                </button>
                <span>
                  Page <strong>{images.length ? Math.min(pageIndex + 1, Math.max(totalPages, 1)) : '—'}</strong> of{' '}
                  {images.length ? totalPages : '—'}
                </span>
                <button
                  type="button"
                  aria-label="Next page"
                  onClick={() => setPageIndex((v) => Math.min(totalPages - 1, v + 1))}
                  disabled={!images.length || pageIndex >= totalPages - 1}
                >
                  <ChevronRight size={16} />
                </button>
              </div>
              <span className={styles.sheetDimensions}>{dimensionsLabel}</span>
            </div>
          </section>

          <aside className={styles.settingsPanel}>
            <div className={styles.panelHeading}>
              <div>
                <h2>PDF settings</h2>
                <p>Customize layout &amp; compression</p>
              </div>
              <button type="button" className={styles.resetBtn} onClick={resetSettings} disabled={exporting}>
                <RotateCcw size={12} /> Reset
              </button>
            </div>

            <div className={styles.settingsBody}>
              <section className={styles.uploadSection} aria-labelledby="source-images-heading">
                <div className={styles.sectionTitle}>
                  <h3 id="source-images-heading">Source images</h3>
                  {images.length > 0 && (
                    <span className={styles.readyTag}>
                      <i /> {images.length} {images.length === 1 ? 'image' : 'images'}
                    </span>
                  )}
                </div>

                {images.length === 0 ? (
                  <div className={styles.sourceEmpty}>
                    <span className={styles.sourceUploadIcon}>
                      <Upload size={14} />
                    </span>
                    <span className={styles.sourceInstruction}>JPG, PNG, or WebP files</span>
                    <button
                      type="button"
                      className={styles.sourceUploadBtn}
                      disabled={importing}
                      onClick={open}
                    >
                      <Upload size={13} /> Add images
                    </button>
                    {fileError && (
                      <p className={styles.errorMessage} role="alert">
                        {fileError}
                      </p>
                    )}
                  </div>
                ) : (
                  <div className={styles.sourceSummaryCard}>
                    <div className={styles.sourceSummaryInfo}>
                      <strong>
                        {images.length} {images.length === 1 ? 'image' : 'images'} queued
                      </strong>
                      <span>
                        {readableFileSize(totalSize)} · {totalPages || 0}{' '}
                        {totalPages === 1 ? 'page' : 'pages'}
                      </span>
                    </div>
                    <div className={styles.sourceSummaryBtns}>
                      <button
                        type="button"
                        className={styles.sourceUploadBtn}
                        disabled={importing || exporting}
                        onClick={open}
                      >
                        <Plus size={13} /> Add
                      </button>
                      <button
                        type="button"
                        className={styles.clearInlineBtn}
                        disabled={exporting}
                        onClick={clearAllImages}
                        aria-label="Clear all images"
                      >
                        Clear
                      </button>
                    </div>
                  </div>
                )}
                <p className={styles.privacyNote}>
                  <Info size={12} /> Processed locally on this device.
                </p>
              </section>

              <section className={styles.settingSection}>
                <h3>Page arrangement</h3>
                <div className={styles.segmented} role="group" aria-label="Page arrangement mode">
                  <button
                    type="button"
                    className={settings.arrangement === 'single' ? styles.segmentActive : ''}
                    aria-pressed={settings.arrangement === 'single'}
                    onClick={() => updateSetting('arrangement', 'single')}
                  >
                    Single per page
                  </button>
                  <button
                    type="button"
                    className={settings.arrangement === 'grid' ? styles.segmentActive : ''}
                    aria-pressed={settings.arrangement === 'grid'}
                    onClick={() => updateSetting('arrangement', 'grid')}
                  >
                    Multiple per page
                  </button>
                </div>

                {settings.arrangement === 'grid' && (
                  <div className={styles.presetGrid}>
                    {GRID_PRESETS.map((preset) => {
                      const shape = preset[orientationForGrid]
                      const selected = settings.perPage === preset.count
                      return (
                        <button
                          type="button"
                          key={preset.id}
                          className={styles.presetCard + (selected ? ' ' + styles.presetSelected : '')}
                          onClick={() => updateSetting('perPage', preset.count)}
                          aria-pressed={selected}
                        >
                          <span
                            className={styles.miniGrid}
                            style={{ '--columns': shape[0], '--rows': shape[1] }}
                          >
                            {Array.from({ length: preset.count }, (_, idx) => (
                              <i key={idx} />
                            ))}
                          </span>
                          <span className={styles.presetName}>{preset.label}</span>
                          <span className={styles.presetShape}>
                            {shape[0]} × {shape[1]}
                          </span>
                          {selected && <Check size={13} className={styles.presetCheck} />}
                        </button>
                      )
                    })}
                  </div>
                )}
              </section>

              <section className={styles.settingSection}>
                <h3>Page size</h3>
                <div className={styles.paperGrid} role="group" aria-label="Page size">
                  {PAPER_OPTIONS.map((option) => (
                    <button
                      type="button"
                      key={option.id}
                      className={settings.paper === option.id ? styles.pillActive : ''}
                      aria-pressed={settings.paper === option.id}
                      onClick={() => updateSetting('paper', option.id)}
                    >
                      {option.label}
                    </button>
                  ))}
                </div>
                {settings.paper === 'Original' && (
                  <div className={styles.infoNote}>
                    <Info size={13} />
                    <span>
                      {settings.arrangement === 'single'
                        ? 'Each page matches its image dimensions.'
                        : 'All multi-image sheets use the first image’s dimensions.'}
                    </span>
                  </div>
                )}

                <div className={styles.orientationRow}>
                  <span>Orientation</span>
                  <div className={styles.segmented} role="group" aria-label="Page orientation">
                    {ORIENTATION_OPTIONS.map((option) => (
                      <button
                        type="button"
                        key={option.id}
                        className={settings.orientation === option.id ? styles.segmentActive : ''}
                        aria-pressed={settings.orientation === option.id}
                        onClick={() => updateSetting('orientation', option.id)}
                      >
                        {option.label}
                      </button>
                    ))}
                  </div>
                </div>
              </section>

              <section className={styles.settingSection}>
                <div className={styles.sectionTitle}>
                  <h3>Image fitting</h3>
                  <span className={styles.valueBadge}>
                    {FIT_OPTIONS.find((opt) => opt.id === settings.fit)?.desc}
                  </span>
                </div>
                <div className={styles.segmented} role="group" aria-label="Image fitting mode">
                  {FIT_OPTIONS.map((option) => (
                    <button
                      type="button"
                      key={option.id}
                      className={settings.fit === option.id ? styles.segmentActive : ''}
                      aria-pressed={settings.fit === option.id}
                      onClick={() => updateSetting('fit', option.id)}
                    >
                      {option.label}
                    </button>
                  ))}
                </div>
              </section>

              <section className={styles.settingSection}>
                <div className={styles.sectionTitle}>
                  <h3>Margins</h3>
                  <span className={styles.valueBadge}>
                    {settings.marginPreset === 'custom'
                      ? `${settings.customMarginMm === '' ? '—' : settings.customMarginMm} mm`
                      : `${MARGIN_PRESETS.find((m) => m.id === settings.marginPreset)?.mm ?? 0} mm`}
                  </span>
                </div>

                <div className={styles.segmented} role="group" aria-label="Page margins">
                  {MARGIN_PRESETS.map((preset) => (
                    <button
                      type="button"
                      key={preset.id}
                      className={settings.marginPreset === preset.id ? styles.segmentActive : ''}
                      aria-pressed={settings.marginPreset === preset.id}
                      onClick={() => updateSetting('marginPreset', preset.id)}
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>

                {settings.marginPreset === 'custom' && (
                  <div className={styles.customMarginRow}>
                    <label htmlFor="custom-margin-input">Custom margin</label>
                    <div className={styles.numberControl}>
                      <input
                        id="custom-margin-input"
                        type="number"
                        min={0}
                        max={100}
                        step="0.5"
                        inputMode="decimal"
                        value={settings.customMarginMm}
                        onChange={(e) => {
                          const raw = e.target.value
                          updateSetting('customMarginMm', raw === '' ? '' : Number(raw))
                        }}
                      />
                      <span>mm</span>
                    </div>
                  </div>
                )}
                {layoutState.error && (
                  <p className={styles.validationError} role="alert">
                    {layoutState.error}
                  </p>
                )}
              </section>

              <section className={styles.settingSection}>
                <h3>Background</h3>
                <div className={styles.segmented} role="group" aria-label="Page background">
                  {BACKGROUND_PRESETS.map((preset) => {
                    const swatch = preset.hex || (normalizeHexColor(customHexDraft) || '#f4f4f6')
                    return (
                      <button
                        type="button"
                        key={preset.id}
                        className={settings.backgroundPreset === preset.id ? styles.segmentActive : ''}
                        aria-pressed={settings.backgroundPreset === preset.id}
                        onClick={() => updateSetting('backgroundPreset', preset.id)}
                      >
                        <span
                          className={styles.colorSwatch}
                          style={{ backgroundColor: swatch }}
                          aria-hidden="true"
                        />
                        {preset.label}
                      </button>
                    )
                  })}
                </div>

                {settings.backgroundPreset === 'custom' && (
                  <div className={styles.customColorRow}>
                    <input
                      type="color"
                      aria-label="Pick background color"
                      className={styles.colorPicker}
                      value={normalizeHexColor(customHexDraft) || '#ffffff'}
                      onChange={(e) => {
                        const val = e.target.value
                        setCustomHexDraft(val)
                        updateSetting('customBackground', val)
                      }}
                    />
                    <input
                      type="text"
                      aria-label="Background hex color"
                      className={styles.hexInput}
                      value={customHexDraft}
                      placeholder="#ffffff"
                      onChange={(e) => {
                        const val = e.target.value
                        setCustomHexDraft(val)
                        const valid = normalizeHexColor(val)
                        if (valid) {
                          updateSetting('customBackground', valid)
                        } else {
                          invalidateOutput()
                        }
                      }}
                    />
                  </div>
                )}
                {!customColorValid && (
                  <p className={styles.validationError} role="alert">
                    Enter a valid hex color such as #ffffff or #1e293b.
                  </p>
                )}
              </section>

              <section className={styles.settingSection}>
                <h3>Image quality</h3>
                <div className={styles.segmented} role="group" aria-label="Image quality preset">
                  {QUALITY_PRESETS.map((preset) => {
                    const selected = settings.quality === preset.id
                    return (
                      <button
                        type="button"
                        key={preset.id}
                        className={selected ? styles.segmentActive : ''}
                        aria-pressed={selected}
                        onClick={() => updateSetting('quality', preset.id)}
                      >
                        {preset.label}
                      </button>
                    )
                  })}
                </div>
                <p className={styles.settingCaption}>{activeQualityMeta.desc}</p>
              </section>
            </div>

            <div className={styles.exportWrap}>
              <button
                type="button"
                className={styles.exportBtn}
                onClick={handleExport}
                disabled={!images.length || !layout || !customColorValid || importing || exporting}
              >
                {exporting ? (
                  <>
                    <Loader2 size={16} className={styles.spin} /> Creating PDF…
                  </>
                ) : (
                  <>
                    <ArrowDownToLine size={16} /> Export PDF <ChevronRight size={15} />
                  </>
                )}
              </button>

              {exporting && (
                <div className={styles.progressRow} role="status">
                  <span>
                    {exportProgress
                      ? `Processing image ${exportProgress.completed} of ${exportProgress.total} (page ${exportProgress.page}/${exportProgress.totalPages})`
                      : 'Building your PDF locally…'}
                  </span>
                  <button type="button" className={styles.cancelExportBtn} onClick={cancelExport}>
                    Cancel
                  </button>
                </div>
              )}

              {output && (
                <div className={styles.successBox} role="status">
                  <div className={styles.successHeader}>
                    <span className={styles.successBadge}>
                      <Check size={14} />
                    </span>
                    <div className={styles.successMeta}>
                      <strong>PDF ready</strong>
                      <span>
                        {output.pages} {output.pages === 1 ? 'page' : 'pages'} ·{' '}
                        {readableFileSize(output.byteLength)}
                      </span>
                    </div>
                  </div>
                  <div
                    className={`${styles.successActions} ${supportsFileShare ? styles.successActionsThree : ''}`}
                  >
                    <a
                      href={output.url}
                      download={output.filename}
                      className={styles.successPrimaryBtn}
                    >
                      <ArrowDownToLine size={14} /> Save PDF
                    </a>
                    <a href={output.url} target="_blank" rel="noreferrer">
                      <FileText size={14} /> Open PDF
                    </a>
                    {supportsFileShare && (
                      <button type="button" onClick={sharePdf}>
                        <Share2 size={14} /> Share
                      </button>
                    )}
                  </div>
                </div>
              )}

              {exportError && (
                <p className={styles.errorMessage} role="alert">
                  {exportError}
                </p>
              )}
            </div>
          </aside>
        </div>
      </main>
    </div>
  )
}

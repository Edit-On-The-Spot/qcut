/**
 * Locations of the FFmpeg wasm core and a download helper that reports progress.
 * The core is about 32 MB, so on a first visit it is the slowest thing the app loads.
 */

// Pinned to the core version @ffmpeg/ffmpeg 0.12.15 loads by default (its CORE_VERSION).
// jsDelivr serves the wasm brotli-compressed (7.3 MB); unpkg serves gzip (10.2 MB).
const FFMPEG_CORE_BASE_URL = "https://cdn.jsdelivr.net/npm/@ffmpeg/core@0.12.9/dist/esm"

export const FFMPEG_CORE_JS_URL = `${FFMPEG_CORE_BASE_URL}/ffmpeg-core.js`
const FFMPEG_CORE_WASM_URL = `${FFMPEG_CORE_BASE_URL}/ffmpeg-core.wasm`

// Decompressed size of that wasm. The response is compressed, so Content-Length cannot give the total.
export const FFMPEG_CORE_WASM_BYTES = 32_232_419

// Abort when no bytes arrive for this long, so a dead connection shows an error instead of spinning forever.
const DOWNLOAD_STALL_TIMEOUT_MS = 30_000

/**
 * Downloads the FFmpeg wasm on the main thread and returns a blob URL for FFmpeg.load().
 * Exists because the worker's own fetch gives no progress, which left users staring at
 * "Loading Qcut..." for up to 49 s. The browser HTTP cache still serves repeat visits.
 * @param onProgress - Called with the decompressed byte count after each chunk
 * @returns Object URL of the wasm; the caller revokes it once FFmpeg has loaded
 */
export async function downloadFFmpegWasm(onProgress: (loadedBytes: number) => void): Promise<string> {
  const controller = new AbortController()
  let stallTimer = setTimeout(() => controller.abort(), DOWNLOAD_STALL_TIMEOUT_MS)
  const resetStallTimer = (): void => {
    clearTimeout(stallTimer)
    stallTimer = setTimeout(() => controller.abort(), DOWNLOAD_STALL_TIMEOUT_MS)
  }

  try {
    const response = await fetch(FFMPEG_CORE_WASM_URL, { signal: controller.signal })
    if (!response.ok || !response.body) {
      throw new Error(`Video engine download failed with HTTP ${response.status}`)
    }

    let loadedBytes = 0
    const countedBody = response.body.pipeThrough(
      new TransformStream<Uint8Array, Uint8Array>({
        transform(chunk, streamController) {
          loadedBytes += chunk.byteLength
          resetStallTimer()
          onProgress(loadedBytes)
          streamController.enqueue(chunk)
        },
      })
    )
    // Response.blob() lets the browser keep the bytes in blob storage instead of a JS array
    const blob = await new Response(countedBody, { headers: { "Content-Type": "application/wasm" } }).blob()
    return URL.createObjectURL(blob)
  } catch (err) {
    if (controller.signal.aborted) {
      throw new Error(`Video engine download stalled: no data for ${DOWNLOAD_STALL_TIMEOUT_MS / 1000} s`)
    }
    throw err
  } finally {
    clearTimeout(stallTimer)
  }
}

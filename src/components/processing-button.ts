import type { Component, ActionConfig } from "../types"
import { VideoProcessor } from "../lib/video-processor"
import { getState, subscribe, resetVideo, loadFFmpeg } from "../store"
import { iconSvg } from "../lib/icons"
import { FFMPEG_CORE_WASM_BYTES } from "../lib/ffmpeg-core"
import { createLogger } from "../lib/logger"

const log = createLogger("processing-button")

/**
 * Formats a duration in milliseconds to a human-readable string.
 */
function formatDuration(ms: number): string {
  const totalSeconds = Math.ceil(ms / 1000)
  if (totalSeconds < 60) return `${totalSeconds}s`
  const minutes = Math.floor(totalSeconds / 60)
  const seconds = totalSeconds % 60
  return seconds === 0 ? `${minutes}m` : `${minutes}m ${seconds}s`
}

/** Formats a byte count as megabytes with one decimal, e.g. "12.3". */
function formatMegabytes(bytes: number): string {
  return (bytes / 1_000_000).toFixed(1)
}

function formatWallClockTime(date: Date): string {
  return date.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })
}

/** Wall-clock time with seconds, so each Download Again click visibly changes the status line. */
function formatWallClockTimeWithSeconds(date: Date): string {
  return date.toLocaleTimeString([], { hour: "numeric", minute: "2-digit", second: "2-digit" })
}

interface ProcessingButtonOptions {
  config: ActionConfig
  onReset?: () => void
  /** When set, Process & Download is disabled and this text says why. */
  disabledReason?: string
}

/**
 * Button component that handles video processing and download.
 * Shows loading state during processing and download/reset options when complete.
 */
export function createProcessingButton(options: ProcessingButtonOptions): Component & { processor: VideoProcessor } {
  const container = document.createElement("div")
  const processor = new VideoProcessor()
  let etaInterval: ReturnType<typeof setInterval> | null = null
  /** Result of the last Download Again click, shown in place of the completion line until the next run. */
  let redownloadResult: { text: string; isError: boolean } | null = null

  const storeUnsub = subscribe(() => render())

  function render(): void {
    const ps = processor.getState()
    const appState = getState()
    const isLoaded = appState.isFFmpegLoaded
    const requiresFfmpeg = !(options.config.type === "frame-extract" && options.config.params.mode === "single")

    container.innerHTML = ""

    if (ps.error) {
      container.innerHTML = `
        <div class="space-y-3">
          <div class="p-3 bg-destructive/10 text-destructive rounded-lg text-sm">${ps.error}</div>
          <button id="pb-retry" class="inline-flex items-center justify-center rounded-md text-sm font-medium border border-input bg-background hover:bg-accent hover:text-accent-foreground h-10 px-4 py-2 w-full">Try Again</button>
        </div>
      `
      container.querySelector("#pb-retry")?.addEventListener("click", () => { processor.reset(); render() })
      return
    }

    if (ps.isProcessing) {
      const now = performance.now()
      const progress = Math.max(0, Math.min(100, Math.round(ps.progress)))
      const isEncoding = ps.stage === "processing"
      const hasProgress = isEncoding && progress > 0
      const label = ps.stage === "preparing" ? "Preparing video..." : ps.stage === "saving" ? "Saving file..." : hasProgress ? `Processing... ${progress}%` : "Processing..."
      const elapsedText = ps.runStartTimeMs ? `${formatDuration(now - ps.runStartTimeMs)} elapsed` : ""
      let statusText = elapsedText
      if (hasProgress && ps.processingStartTimeMs && progress < 100) {
        const encodeElapsedMs = now - ps.processingStartTimeMs
        const remainingMs = Math.max(0, encodeElapsedMs / (progress / 100) - encodeElapsedMs)
        const completionTime = new Date(Date.now() + remainingMs)
        statusText = `${formatDuration(remainingMs)} remaining · Done by ${formatWallClockTime(completionTime)}`
      } else if (ps.stage === "preparing") {
        statusText = `Loading the video into the editor · ${elapsedText}`
      }
      // Without a percent, a full pulsing bar says "working" rather than a bar stuck at 0%
      const barHtml = hasProgress
        ? `<div class="h-full bg-accent transition-all duration-300" style="width:${progress}%"></div>`
        : `<div class="h-full w-full bg-accent/60 animate-pulse"></div>`

      container.innerHTML = `
        <div class="space-y-3">
          <button disabled class="inline-flex items-center justify-center rounded-md text-sm font-medium bg-accent text-accent-foreground h-10 px-4 py-2 w-full opacity-80 cursor-not-allowed">
            ${iconSvg("Loader2", 16, "w-4 h-4 mr-2 animate-spin")} ${label}
          </button>
          <div class="h-2 bg-secondary rounded-full overflow-hidden" role="progressbar" aria-valuemin="0" aria-valuemax="100" ${hasProgress ? `aria-valuenow="${progress}"` : ""}>
            ${barHtml}
          </div>
          <div class="text-sm text-muted-foreground text-center">${statusText}</div>
        </div>
      `
      return
    }

    if (ps.isComplete) {
      const statusClass = redownloadResult?.isError ? "text-destructive" : "text-green-800 dark:text-green-400"
      const statusIcon = redownloadResult?.isError ? "AlertTriangle" : "CheckCircle2"
      const statusText = redownloadResult?.text ?? "Complete! File downloaded."
      container.innerHTML = `
        <div class="space-y-3">
          <div id="pb-complete" role="status" class="flex items-center gap-2 ${statusClass} text-sm">
            ${iconSvg(statusIcon, 16, "w-4 h-4 shrink-0")}
            <span>${statusText}</span>
          </div>
          <div class="flex gap-3">
            <button id="pb-download" class="inline-flex items-center justify-center rounded-md text-sm font-medium border border-input bg-background hover:bg-accent hover:text-accent-foreground h-10 px-4 py-2 flex-1">
              ${iconSvg("Download", 16, "w-4 h-4 mr-2")} Download Again
            </button>
            <button id="pb-reset" class="inline-flex items-center justify-center rounded-md text-sm font-medium border border-input bg-background hover:bg-accent hover:text-accent-foreground h-10 px-4 py-2 flex-1">
              ${iconSvg("RotateCcw", 16, "w-4 h-4 mr-2")} Start Over
            </button>
          </div>
        </div>
      `
      container.querySelector("#pb-download")?.addEventListener("click", () => {
        redownloadResult = processor.download(options.config)
          ? { text: `Downloaded again at ${formatWallClockTimeWithSeconds(new Date())}. Check your browser's downloads.`, isError: false }
          : { text: "This file is no longer available. Click Start Over and process the video again.", isError: true }
        render()
      })
      container.querySelector("#pb-reset")?.addEventListener("click", () => {
        redownloadResult = null
        processor.reset()
        if (options.onReset) options.onReset()
        else resetVideo()
        render()
      })
      return
    }

    if (requiresFfmpeg && !isLoaded) {
      renderEngineLoading(appState.ffmpegLoadedBytes, appState.ffmpegLoadError)
      return
    }

    // Default: Process button
    const isDisabled = Boolean(options.disabledReason)
    container.innerHTML = `
      ${options.disabledReason ? `<p class="text-sm text-muted-foreground text-center mb-2">${options.disabledReason}</p>` : ""}
      <button id="pb-process" class="inline-flex items-center justify-center rounded-md text-sm font-medium bg-accent text-accent-foreground hover:bg-accent/90 h-10 px-4 py-2 w-full ${isDisabled ? "opacity-50 cursor-not-allowed" : ""}" ${isDisabled ? "disabled" : ""}>
        ${iconSvg("Download", 16, "w-4 h-4 mr-2")} Process & Download
      </button>
    `
    container.querySelector("#pb-process")?.addEventListener("click", async () => {
      redownloadResult = null
      await processor.process(options.config)
      render()
    })
  }

  /**
   * Shows how far the FFmpeg core download has got, or a retry after it failed.
   * The old bare "Loading Qcut..." gave no sign of progress during a 13 to 49 s download.
   */
  function renderEngineLoading(loadedBytes: number, loadError: string | null): void {
    if (loadError) {
      container.innerHTML = `
        <div class="space-y-3">
          <div class="p-3 bg-destructive/10 text-destructive rounded-lg text-sm">${loadError}</div>
          <button id="pb-engine-retry" class="inline-flex items-center justify-center rounded-md text-sm font-medium border border-input bg-background hover:bg-accent hover:text-accent-foreground h-10 px-4 py-2 w-full">Try Again</button>
        </div>
      `
      container.querySelector("#pb-engine-retry")?.addEventListener("click", () => {
        loadFFmpeg().catch((err) => log.error("FFmpeg retry failed:", err))
      })
      return
    }

    const isDownloaded = loadedBytes >= FFMPEG_CORE_WASM_BYTES
    const percent = Math.min(100, Math.floor((loadedBytes / FFMPEG_CORE_WASM_BYTES) * 100))
    const label = isDownloaded ? "Starting video engine..." : `Loading video engine... ${percent}%`
    const detail = isDownloaded
      ? "Almost ready."
      : `Downloading ${formatMegabytes(loadedBytes)} of ${formatMegabytes(FFMPEG_CORE_WASM_BYTES)} MB. Usually needed only on your first visit.`
    container.innerHTML = `
      <div class="space-y-2">
        <button id="pb-process" disabled class="inline-flex items-center justify-center rounded-md text-sm font-medium bg-accent text-accent-foreground h-10 px-4 py-2 w-full opacity-50 cursor-not-allowed">
          ${iconSvg("Loader2", 16, "w-4 h-4 mr-2 animate-spin")} ${label}
        </button>
        <div class="h-1 bg-secondary rounded-full overflow-hidden">
          <div class="h-full bg-accent transition-all duration-300" style="width:${percent}%"></div>
        </div>
        <p id="pb-engine-detail" class="text-xs text-muted-foreground text-center">${detail}</p>
      </div>
    `
  }

  // Subscribe to processor state changes
  const processorUnsub = processor.subscribe(() => render())

  // Initial render
  render()

  // Refresh the elapsed time and ETA every second while processing
  etaInterval = setInterval(() => {
    if (processor.getState().isProcessing) render()
  }, 1000)

  return {
    element: container,
    processor,
    destroy: () => {
      storeUnsub()
      processorUnsub()
      if (etaInterval) clearInterval(etaInterval)
    },
  }
}

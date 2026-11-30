import { createLogger } from "./logger"

const log = createLogger("video-playback")

/** Shown when the browser cannot open the selected file at all. */
export const UNSUPPORTED_VIDEO_MESSAGE =
  "Unable to load video. Your browser can't open this file's format or codec (for example HEVC/H.265 or ProRes, common on iPhones and cameras). Convert it to an H.264 MP4 or try another browser."

/** Shown over a player whose picture the browser cannot decode but whose audio still plays. */
const UNDECODABLE_PICTURE_MESSAGE =
  "Your browser can't display this video's picture (often HEVC/H.265 or ProRes), so Play plays the sound only. Processing may still work, or convert it to an H.264 MP4 to preview it."

/** Shown over a player that cannot play the file at all. */
const UNPLAYABLE_PREVIEW_MESSAGE =
  "Your browser can't preview this video (often HEVC/H.265 or ProRes), so Play is turned off. Processing may still work, or convert it to an H.264 MP4 to preview it."

/**
 * Returns the media error code and message for the logger. The user-facing text
 * stays generic, so the raw browser detail is kept here for diagnosis.
 */
export function describeMediaError(video: HTMLVideoElement): string {
  const error = video.error
  return error ? `code ${error.code}: ${error.message || "no message"}` : "no MediaError"
}

/**
 * Overlays a notice on a preview player when the browser cannot decode the video,
 * and makes its Play button say what it will do. Without this an unsupported codec
 * leaves a black player whose Play button looks like it previews the video: the
 * browser either fires an error event (nothing plays, so Play is disabled) or loads
 * metadata with a 0x0 video track (only the sound plays, so Play is relabelled).
 */
export function watchVideoPlayback(video: HTMLVideoElement, wrapper: HTMLElement, playButton: HTMLButtonElement | null): void {
  const showNotice = (message: string): void => {
    let notice = wrapper.querySelector<HTMLElement>("[data-playback-notice]")
    if (!notice) {
      notice = document.createElement("div")
      notice.dataset.playbackNotice = ""
      notice.className = "absolute inset-0 flex items-center justify-center p-4 text-center text-sm text-white bg-black/80"
      wrapper.appendChild(notice)
    }
    notice.textContent = message
  }

  const labelPlayButton = (label: string): void => {
    if (!playButton) return
    playButton.title = label
    playButton.setAttribute("aria-label", label)
  }

  video.addEventListener("error", () => {
    // Clearing src on destroy also fires error with an empty source; ignore that.
    if (!video.getAttribute("src")) return
    log.warn("Preview cannot play video: %s", describeMediaError(video))
    showNotice(UNPLAYABLE_PREVIEW_MESSAGE)
    if (playButton) {
      playButton.disabled = true
      playButton.classList.add("opacity-50", "cursor-not-allowed")
      labelPlayButton("Preview unavailable: your browser can't play this video")
    }
  })
  video.addEventListener("loadedmetadata", () => {
    if (video.videoWidth === 0 && video.videoHeight === 0) {
      log.warn("Preview loaded metadata without a decodable video track")
      showNotice(UNDECODABLE_PICTURE_MESSAGE)
      labelPlayButton("Play sound only: your browser can't show this video's picture")
    }
  })
}

/**
 * Starts playback and logs a rejected play() instead of leaving it unhandled.
 * The player's error listener (see watchVideoPlayback) shows the user-facing notice.
 */
export function playVideo(video: HTMLVideoElement): void {
  video.play().catch((err: unknown) => {
    log.warn("play() rejected: %s (%s)", err instanceof Error ? err.message : String(err), describeMediaError(video))
  })
}

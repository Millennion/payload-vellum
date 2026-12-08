/** Waiting for the admin to render: Payload mounts fields over several frames. */

export const nextFrame = () => new Promise((resolve) => requestAnimationFrame(resolve))

/** Runs `step` once a frame until it returns true, for at most `frames` frames. */
export const until = async (step: () => boolean, frames: number) => {
  for (let frame = 0; frame < frames; frame++) {
    if (step()) {
      return true
    }
    await nextFrame()
  }
  return false
}

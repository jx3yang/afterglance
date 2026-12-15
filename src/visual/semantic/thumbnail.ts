import { side } from "./clip";

// Reuse the Library URL and CORS policy. The browser can reuse its image cache.
export async function thumbnail(videoId: string, signal: AbortSignal) {
  if (!/^[\w-]{11}$/.test(videoId) || signal.aborted) return;
  const image = new Image();
  image.crossOrigin = "anonymous";
  image.referrerPolicy = "no-referrer";
  const cancel = () => image.removeAttribute("src");
  const timer = window.setTimeout(cancel, 8000);
  signal.addEventListener("abort", cancel);
  try {
    image.src = "https://i.ytimg.com/vi/" + videoId + "/mqdefault.jpg";
    await image.decode();
    if (signal.aborted) return;
    const crop = Math.min(image.naturalWidth, image.naturalHeight);
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = side;
    const context = canvas.getContext("2d");
    if (!crop || !context) return;
    context.imageSmoothingQuality = "high";
    context.drawImage(
      image,
      (image.naturalWidth - crop) / 2,
      (image.naturalHeight - crop) / 2,
      crop,
      crop,
      0,
      0,
      side,
      side,
    );
    return context.getImageData(0, 0, side, side).data;
  } catch {
    // Skip unavailable images, decode failures and unreadable CORS responses.
    return;
  } finally {
    window.clearTimeout(timer);
    signal.removeEventListener("abort", cancel);
  }
}

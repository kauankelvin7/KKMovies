type LegacyElement = HTMLElement & { webkitRequestFullscreen?: () => void | Promise<void> };
type LegacyVideo = HTMLVideoElement & { webkitEnterFullscreen?: () => void };
type LegacyDocument = Document & { webkitFullscreenElement?: Element; webkitExitFullscreen?: () => void | Promise<void> };
export function fullscreenElement(doc: Document = document) {
  return doc.fullscreenElement || (doc as LegacyDocument).webkitFullscreenElement;
}
export async function enterFullscreen(element: HTMLElement): Promise<boolean> {
  try {
    if (element.requestFullscreen) await element.requestFullscreen();
    else if ((element as LegacyElement).webkitRequestFullscreen) await (element as LegacyElement).webkitRequestFullscreen!();
    else return false;
    return true;
  } catch { return false; }
}
export function enterVideoFullscreen(video: HTMLVideoElement): boolean {
  try {
    const legacy = video as LegacyVideo;
    if (legacy.webkitEnterFullscreen) {
      legacy.webkitEnterFullscreen();
      return true;
    }
    return false;
  } catch { return false; }
}
export async function leaveFullscreen(doc: Document = document) {
  if (!fullscreenElement(doc)) return;
  if (doc.exitFullscreen) await doc.exitFullscreen();
  else await (doc as LegacyDocument).webkitExitFullscreen?.();
}

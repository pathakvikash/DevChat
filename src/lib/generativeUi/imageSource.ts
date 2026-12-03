const CSP_IMAGE_HOST = "lh3.googleusercontent.com";
const SAME_ORIGIN = "https://orrery.invalid";

/** Allows only paths on this app or HTTPS images from the host in the app's img-src CSP. */
export function isSafeKnowledgeImageSrc(src: string): boolean {
  if (src.startsWith("/") && !src.startsWith("//") && !src.includes("\\")) {
    try {
      return new URL(src, SAME_ORIGIN).origin === SAME_ORIGIN;
    } catch {
      return false;
    }
  }

  try {
    const url = new URL(src);
    return url.protocol === "https:" && url.hostname === CSP_IMAGE_HOST && !url.port && !url.username && !url.password;
  } catch {
    return false;
  }
}

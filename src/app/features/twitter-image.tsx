import { FEATURES_HUB } from "@/lib/marketing/pages";
import { renderOgImage } from "@/lib/ogImage";

export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

export default function Image() {
  return renderOgImage(FEATURES_HUB.h1);
}

import NextImage, { type ImageProps } from "next/image";

// Vite's local review pages expose the CommonJS module around the component.
const Image = (NextImage as { default?: typeof NextImage }).default ?? NextImage;

// Authenticated files and Street View must go directly to the department API
// with the viewer's cookies. Local blob previews must stay in this browser.
export default function PreplanImage({ alt, loading = "eager", ...props }: ImageProps) {
  return <Image {...props} alt={alt} loading={loading} unoptimized />;
}

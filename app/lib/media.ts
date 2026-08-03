import { API_URL } from "./api";

/**
 * Turn a backend media path into something the browser can load.
 *
 * Uploads are stored as site-relative paths ("/uploads/abc.png"), which the
 * browser resolves against the Next.js origin rather than the API's — so an
 * unprefixed avatar or attachment silently 404s. Absolute and data URLs are
 * already usable and pass through untouched.
 */
export function resolveMediaUrl(url?: string | null): string | null {
  if (!url) return null;
  if (/^(https?:|data:|blob:)/.test(url)) return url;
  return `${API_URL}${url.startsWith("/") ? "" : "/"}${url}`;
}

/** Deterministic stand-in for someone who has not uploaded a photo. */
export function fallbackAvatar(seed: string) {
  return `https://api.dicebear.com/9.x/initials/svg?seed=${encodeURIComponent(seed || "user")}`;
}

/** The avatar to render for a user, resolved and with a fallback. */
export function avatarUrlFor(user: {
  id?: string;
  username?: string | null;
  display_name?: string | null;
  avatar_url?: string | null;
}) {
  return resolveMediaUrl(user.avatar_url)
    ?? fallbackAvatar(user.display_name || user.username || user.id || "user");
}

export type AttachmentKind = "image" | "video" | "audio" | "document";

const IMAGE_EXT = /\.(png|jpe?g|gif|webp|avif|bmp|svg)$/i;
const VIDEO_EXT = /\.(mp4|webm|mov|m4v|ogv)$/i;
const AUDIO_EXT = /\.(mp3|wav|ogg|m4a|aac|webm)$/i;

/**
 * What an attachment should render as. `message_type` is authoritative when the
 * backend set it, but messages sent before it was recorded — and forwarded ones
 * — only carry a file name, so fall back to the extension.
 */
export function attachmentKind(messageType?: string | null, fileUrl?: string | null, name?: string | null): AttachmentKind {
  const type = (messageType || "").toLowerCase();
  if (type === "image" || type === "video" || type === "audio") return type;
  const probe = `${fileUrl || ""} ${name || ""}`;
  if (IMAGE_EXT.test(probe)) return "image";
  if (VIDEO_EXT.test(probe)) return "video";
  if (AUDIO_EXT.test(probe)) return "audio";
  return "document";
}

const GITHUB_AVATAR_HOST = "avatars.githubusercontent.com";
const GOOGLE_AVATAR_SUFFIX = ".googleusercontent.com";

/**
 * Profile image from GitHub or Google, or null when the stored value is
 * missing or not one of those https hosts. The header uses this so a
 * provider avatar can replace the name without loading an arbitrary URL.
 */
export function accountAvatarUrl(
  image: string | null | undefined,
): string | null {
  if (!image) return null;
  let url: URL;
  try {
    url = new URL(image);
  } catch {
    return null;
  }
  if (url.protocol !== "https:") return null;
  if (url.username !== "" || url.password !== "") return null;
  const host = url.hostname;
  if (host === GITHUB_AVATAR_HOST) return image;
  if (host.endsWith(GOOGLE_AVATAR_SUFFIX) && host !== GOOGLE_AVATAR_SUFFIX) {
    return image;
  }
  return null;
}

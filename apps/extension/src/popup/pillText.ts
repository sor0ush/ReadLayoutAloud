/** Keep download pills short so changing filenames cannot reflow the popup header. */
export function compactPillText(detail: string): string {
  const trimmed = detail.trim();
  if (trimmed.startsWith("Loading") && trimmed.includes(" · ")) {
    return trimmed.slice(0, trimmed.indexOf(" · ")).trim();
  }
  return trimmed;
}

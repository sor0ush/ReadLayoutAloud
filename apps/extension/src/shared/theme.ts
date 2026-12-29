import type { ThemePreference } from "./protocol.ts";

/** Apply the user's theme preference ("system" | "light" | "dark") to the document root. */
export function applyThemeToDocument(
  theme: ThemePreference,
  doc: Document = document,
): void {
  if (!doc?.documentElement) return;
  doc.documentElement.dataset.theme = theme;
}

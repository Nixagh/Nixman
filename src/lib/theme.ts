export type ThemeMode = "system" | "dark" | "light";
export type ResolvedTheme = "dark" | "light";

/** Resolve the effective theme from the user's mode and the OS preference. */
export function resolveTheme(mode: ThemeMode, prefersDark: boolean): ResolvedTheme {
  if (mode === "system") {
    return prefersDark ? "dark" : "light";
  }
  return mode;
}

/** Apply the effective theme to the document root. */
export function applyTheme(theme: ResolvedTheme): void {
  document.documentElement.dataset.theme = theme;
  document.documentElement.style.setProperty("color-scheme", theme);
}

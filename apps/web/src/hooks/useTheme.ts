import type { DesktopBridge } from "@t3tools/contracts";
import { safeErrorLogAttributes } from "@t3tools/client-runtime/errors";
import { useSyncExternalStore } from "react";
import {
  applyThemePalette,
  getThemePreviewAppearance,
  subscribeToThemePreview,
  THEME_PREVIEW_ID,
  type ThemeAppearance,
  type ThemeHalves,
  type ThemePreference,
  type ThemePreferenceMode,
} from "../themePalette";

type ThemeSnapshot = {
  theme: ThemePreference;
  resolvedTheme: ThemeAppearance;
  systemDark: boolean;
  followSystem: boolean;
  appearanceMode: ThemePreferenceMode;
  themeHalves: ThemeHalves | null;
};

type DesktopThemeBridge = Pick<DesktopBridge, "setTheme">;

// The Factory is light only. Whatever is stored or the system prefers, the app renders the cream
// light palette, so no setting can produce a dark surface.
const LIGHT_ONLY_SNAPSHOT: ThemeSnapshot = {
  theme: "light",
  resolvedTheme: "light",
  systemDark: false,
  followSystem: false,
  appearanceMode: "light",
  themeHalves: null,
};

export function readThemeHalves(): ThemeHalves | null {
  return null;
}

export function readThemeHalvesRaw(): { light?: string; dark?: string } {
  return {};
}

export function readAppearanceModePreference(): ThemePreferenceMode {
  return LIGHT_ONLY_SNAPSHOT.appearanceMode;
}

export function readThemePreference(): ThemePreference {
  return LIGHT_ONLY_SNAPSHOT.theme;
}

const THEME_COLOR_META_NAME = "theme-color";
const DYNAMIC_THEME_COLOR_SELECTOR = `meta[name="${THEME_COLOR_META_NAME}"][data-dynamic-theme-color="true"]`;

function ensureThemeColorMetaTag(): HTMLMetaElement {
  let element = document.querySelector<HTMLMetaElement>(DYNAMIC_THEME_COLOR_SELECTOR);
  if (element) {
    return element;
  }

  element = document.createElement("meta");
  element.name = THEME_COLOR_META_NAME;
  element.setAttribute("data-dynamic-theme-color", "true");
  document.head.append(element);
  return element;
}

function normalizeThemeColor(value: string | null | undefined): string | null {
  const normalizedValue = value?.trim().toLowerCase();
  if (
    !normalizedValue ||
    normalizedValue === "transparent" ||
    normalizedValue === "rgba(0, 0, 0, 0)" ||
    normalizedValue === "rgba(0 0 0 / 0)"
  ) {
    return null;
  }

  return value?.trim() ?? null;
}

function resolveBrowserChromeSurface(): HTMLElement {
  return (
    document.querySelector<HTMLElement>("main[data-slot='sidebar-inset']") ??
    document.querySelector<HTMLElement>("[data-slot='sidebar-inner']") ??
    document.body
  );
}

export function syncBrowserChromeTheme() {
  if (typeof document === "undefined" || typeof getComputedStyle === "undefined") return;
  const rootStyles = getComputedStyle(document.documentElement);
  const themeChromeColor = document.documentElement.dataset.themeId
    ? normalizeThemeColor(rootStyles.getPropertyValue("--app-chrome-background"))
    : null;
  const surfaceColor = normalizeThemeColor(
    getComputedStyle(resolveBrowserChromeSurface()).backgroundColor,
  );
  const fallbackColor = normalizeThemeColor(getComputedStyle(document.body).backgroundColor);
  const backgroundColor = themeChromeColor ?? surfaceColor ?? fallbackColor;
  if (!backgroundColor) return;

  document.documentElement.style.backgroundColor = backgroundColor;
  document.body.style.backgroundColor = backgroundColor;
  const themeColorMetas = document.querySelectorAll<HTMLMetaElement>(
    `meta[name="${THEME_COLOR_META_NAME}"]`,
  );
  if (themeColorMetas.length === 0) {
    ensureThemeColorMetaTag().setAttribute("content", backgroundColor);
    return;
  }
  for (const element of themeColorMetas) {
    element.setAttribute("content", backgroundColor);
  }
}

function applyLightTheme() {
  if (typeof document === "undefined") return;
  if (document.documentElement.dataset?.themeId === THEME_PREVIEW_ID) return;
  applyThemePalette(LIGHT_ONLY_SNAPSHOT.theme, "light");
  document.documentElement.classList.remove("dark");
  syncBrowserChromeTheme();
  syncDesktopTheme(window.desktopBridge);
}

let desktopThemeSynced = false;

function syncDesktopTheme(bridge: DesktopThemeBridge | undefined) {
  if (desktopThemeSynced || !bridge || typeof bridge.setTheme !== "function") return;
  desktopThemeSynced = true;
  void bridge.setTheme("light").catch((cause: unknown) => {
    desktopThemeSynced = false;
    console.error(
      "Failed to sync the light theme to the desktop shell.",
      safeErrorLogAttributes(cause),
    );
  });
}

// Older installs may still hold a dark or system choice. Rewrite it once at boot so it cannot
// resurface, for example if a later build reads these keys again.
function resetStoredThemeChoices() {
  try {
    const storage = window.localStorage;
    for (const key of ["t3code:theme", "t3code:theme-appearance-mode"]) {
      if (storage.getItem(key) !== "light") storage.setItem(key, "light");
    }
    storage.removeItem("t3code:theme-follow-system");
    storage.removeItem("t3code:theme-halves:v1");
  } catch {
    // Storage can be blocked; the render path above never reads it.
  }
}

if (typeof document !== "undefined" && typeof window !== "undefined") {
  resetStoredThemeChoices();
  applyLightTheme();
}

const subscribe = () => () => {};
const getSnapshot = () => LIGHT_ONLY_SNAPSHOT;

/** For shortcuts and other handlers outside React that read the theme at event time. */
export function getThemeSnapshot(): ThemeSnapshot {
  return LIGHT_ONLY_SNAPSHOT;
}

/** For code outside React (worker pools) that follows the rendered appearance. */
export function subscribeRenderedAppearance(listener: () => void): () => void {
  return subscribeToThemePreview(listener);
}

export function getRenderedAppearance(): ThemeAppearance {
  return getThemePreviewAppearance() ?? LIGHT_ONLY_SNAPSHOT.resolvedTheme;
}

export function useRenderedAppearance() {
  const previewAppearance = useSyncExternalStore(
    subscribeToThemePreview,
    getThemePreviewAppearance,
    () => null,
  );
  return previewAppearance ?? LIGHT_ONLY_SNAPSHOT.resolvedTheme;
}

// Choosing a theme or appearance is unavailable, so these accept the call and change nothing.
export function setTheme(_next: ThemePreference): boolean {
  return true;
}

export function setAppearanceMode(_next: ThemePreferenceMode): boolean {
  return true;
}

function setThemeHalf(_appearance: ThemeAppearance, _themeId: string | null): boolean {
  return true;
}

function clearThemeHalves(): boolean {
  return true;
}

export function refreshTheme(_options?: { preservePreview?: boolean }): void {
  applyLightTheme();
}

export function useTheme() {
  const snapshot = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
  return {
    theme: snapshot.theme,
    setTheme,
    setAppearanceMode,
    setFollowSystem: (_next: boolean) => true,
    setThemeHalf,
    clearThemeHalves,
    refreshTheme,
    followSystem: snapshot.followSystem,
    appearanceMode: snapshot.appearanceMode,
    resolvedTheme: snapshot.resolvedTheme,
    themeHalves: snapshot.themeHalves,
  } as const;
}

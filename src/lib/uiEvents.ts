export const UI_EVENTS = {
  openSettings: "nixman:open-settings",
  openEnvironments: "nixman:open-environments",
} as const;

export function requestOpenSettings(): void {
  window.dispatchEvent(new Event(UI_EVENTS.openSettings));
}

export function requestOpenEnvironments(): void {
  window.dispatchEvent(new Event(UI_EVENTS.openEnvironments));
}

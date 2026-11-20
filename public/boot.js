// Runs before the app bundle so the persisted theme applies before first paint.
(function () {
  try {
    var mode = "system";
    var stored = window.localStorage.getItem("nixman.theme");
    if (stored) {
      var parsed = JSON.parse(stored);
      if (parsed && parsed.state && typeof parsed.state.mode === "string") {
        mode = parsed.state.mode;
      }
    }

    var systemDark =
      window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches;
    var theme = mode === "system" ? (systemDark ? "dark" : "light") : mode;
    if (theme !== "dark" && theme !== "light") {
      theme = systemDark ? "dark" : "light";
    }

    document.documentElement.dataset.theme = theme;
    document.documentElement.style.colorScheme = theme;
  } catch (_error) {
    // Ignore storage/JSON errors; the app will apply the default theme on mount.
  }
})();

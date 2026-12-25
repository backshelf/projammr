// Resolve the theme and ambient motion preference before first paint.
// next-themes and Panel only apply classes/attributes once React mounts, which
// in a client-only renderer is a frame or two of the wrong background or motion.
// A plain, non-module script (rather than inline in index.html) so it runs
// synchronously before that paint while still satisfying a `script-src` with no
// inline exception.
(() => {
  let stored = null;
  let ambient = null;
  try {
    stored = localStorage.getItem("theme");
    ambient = localStorage.getItem("projammr-ambient");
  } catch {
    // Blocked storage falls back to OS theme and default ambient motion.
  }
  const theme =
    stored && stored !== "system"
      ? stored
      : window.matchMedia("(prefers-color-scheme: dark)").matches
        ? "dark"
        : "light";
  document.documentElement.classList.add(theme);
  if (ambient === "off") {
    document.documentElement.setAttribute("data-ambient", "off");
  }
})();

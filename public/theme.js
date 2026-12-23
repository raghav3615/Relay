try {
  const preference = localStorage.getItem("relay.theme");
  if (preference === "light")
    document.documentElement.dataset.theme = preference;
} catch {
  // Storage can be disabled in private windows.
}

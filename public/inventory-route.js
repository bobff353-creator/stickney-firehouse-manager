(() => {
  const inventoryLabels = new Set(["Inventory", "Open Inventory"]);

  window.addEventListener(
    "click",
    (event) => {
      const target =
        event.target instanceof Element
          ? event.target.closest("button,a")
          : null;
      if (!target) return;

      const label = (target.textContent || "").replace(/\s+/g, " ").trim();
      if (!inventoryLabels.has(label)) return;

      event.preventDefault();
      event.stopImmediatePropagation();
      // This standalone entry script runs outside the portal router.
      window.location.assign(new URL("/inventory", window.location.origin).href);
    },
    true,
  );
})();

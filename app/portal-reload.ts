// A changed session or a failed app shell needs a new document, including
// fresh permission checks. Only carry the explicitly requested portal view.
export function reloadPortal(view: "default" | "portal" | "field-preplans" = "default") {
  const destination = new URL("/", window.location.origin);
  if (view !== "default") destination.searchParams.set("display", "portal");
  if (view === "field-preplans") destination.searchParams.set("page", view);
  window.location.assign(destination.href);
}

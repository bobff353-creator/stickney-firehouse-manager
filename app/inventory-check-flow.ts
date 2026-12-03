export type CheckSection = { id: string; label: string; total: number; pending: number };

/** Start at an unfinished section, but never move the crew when a result saves. */
export function initialCheckSection(sections: CheckSection[]) {
  return sections.find(section => section.pending > 0)?.id || sections[0]?.id || "review";
}

export function canSubmitInspection(total: number, pending: number, dirty: boolean, busy: boolean, allowed: boolean) {
  return total > 0 && pending === 0 && !dirty && !busy && allowed;
}

export function inspectionReviewStatus(total: number, pending: number, dirty: boolean, delayed: boolean, busy: boolean, allowed: boolean) {
  if (total === 0) return { heading: "This saved check has no checklist items", detail: "It cannot be submitted. Use Back to due checks and ask an inventory administrator to review the saved check and its template. Existing history is kept." };
  if (busy) return { heading: "Wait for the current save", detail: "Keep this check open until the save is confirmed." };
  if (delayed) return { heading: "Refresh saved results before submitting", detail: "The latest crew progress has not been confirmed. Use Refresh crew progress and review it again." };
  if (dirty) return { heading: "Save your unfinished entries first", detail: "Return to the item sections and save the readings you entered before submitting." };
  if (pending) return { heading: `${pending} items still need a result`, detail: "Finish the remaining locations before completing this inspection." };
  if (!allowed) return { heading: "Check access is required to submit", detail: "An authorized crew member must review and submit these saved results." };
  return { heading: "Ready for administrator review", detail: "Submitting creates a printable report and sends this check to the approval queue." };
}

export function stockExpiryDays(date: unknown, now = Date.now()): number | null {
  if (typeof date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  const expiry = Date.parse(`${date}T00:00:00Z`);
  if (!Number.isFinite(expiry) || new Date(expiry).toISOString().slice(0, 10) !== date || !Number.isFinite(now)) return null;
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Chicago", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(now));
  return Math.round((expiry - Date.parse(`${today}T00:00:00Z`)) / 86_400_000);
}

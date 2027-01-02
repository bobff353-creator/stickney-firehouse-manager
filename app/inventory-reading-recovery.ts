import type { Row } from "./rig-workspace-model";

export type Numeric = Record<string, string>;
export type Vehicle = Record<string, { value: string; comments: string }>;
type Draft = { at: number; versions: Numeric; numeric: Numeric; vehicle: Vehicle };
type RecoveryState = { saved: Draft | null; failed: boolean };
type TabStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

export function readingVersion(item: Row) {
  return JSON.stringify([item.id, item.equipment_id, item.checked_at, item.result, item.numeric_reading, item.notes, item.response_type]);
}

// Each instance belongs to one viewer and check. Only notify React when the
// recovery prompt or storage warning changes, not on every reading keystroke.
export function readingRecovery(scope: string, storage: () => TabStorage = () => sessionStorage) {
  const key = "sf-readings-v1:" + scope;
  const listeners = new Set<() => void>();
  let state: RecoveryState = { saved: null, failed: false };
  let loaded = false;
  let wasDirty = false;
  let versions: Numeric = {};

  function publish(saved: Draft | null, failed = state.failed) {
    if (state.saved === saved && state.failed === failed) return;
    state = { saved, failed };
    listeners.forEach(notify => notify());
  }
  function discard() {
    versions = {};
    wasDirty = false;
    try {
      storage().removeItem(key);
      publish(null);
    } catch { publish(null, true); }
  }
  function sync(items: Row[], numeric: Numeric, vehicle: Vehicle, dirty: boolean) {
    if (!loaded) {
      loaded = true;
      try {
        const raw = storage().getItem(key);
        if (raw) {
          const draft: Draft = JSON.parse(raw);
          if (draft && Date.now() - draft.at < 86400000 && draft.versions && draft.numeric && draft.vehicle) publish(draft);
          else discard();
        }
      } catch { publish(null, true); }
    }
    if (!dirty) {
      if (wasDirty) discard();
      return;
    }
    wasDirty = true;
    const draft: Draft = { at: Date.now(), versions: {}, numeric: {}, vehicle: {} };
    for (const item of items) {
      const id = String(item.id);
      if (numeric[id] === undefined && !vehicle[id]) continue;
      // A refresh while editing must not replace the original comparison version.
      versions[id] ??= readingVersion(item);
      draft.versions[id] = versions[id];
      if (numeric[id] !== undefined) draft.numeric[id] = numeric[id];
      if (vehicle[id]) draft.vehicle[id] = vehicle[id];
    }
    try { storage().setItem(key, JSON.stringify(draft)); }
    catch { publish(state.saved, true); }
  }
  return {
    sync,
    discard,
    snapshot: () => state,
    subscribe(notify: () => void) {
      listeners.add(notify);
      return () => { listeners.delete(notify); };
    },
  };
}

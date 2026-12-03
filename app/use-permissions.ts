"use client";

import { useEffect, useSyncExternalStore } from "react";
import type { ConfirmationStatus } from './required-confirmation-policy';
import { operationalQuery, publishOperationalSignal, type OperationalSignal } from './operational-signals';

type Access = { verified: boolean; canTestMember: boolean; permissions: string[]; revision: string | null; error: string; identity: string; checking: boolean; confirmation?: ConfirmationStatus | null };
const empty: Access = { verified: false, canTestMember: false, permissions: [], revision: null, error: "", identity: "", checking: false };
let state = empty;
const listeners = new Set<() => void>();
let pending: Promise<Access> | null = null;
let controller: AbortController | null = null;
let generation = 0;
let pollingOwners = 0;
let stopPolling: (() => void) | null = null;
function publish(next: Access) { state = next; listeners.forEach(notify => notify()); }

export function refreshPermissions() {
  if (pending) return pending;
  const requestGeneration = generation;
  controller = new AbortController();
  const requestController = controller;
  publish({ ...state, checking: true });
  const request = (async () => {
    // Retry one transient failure, never an expired/locked/denied login. Failed
    // verification clears grants immediately; a retry never authorizes offline.
    for (let attempt = 0; attempt < 2; attempt += 1) {
      let retryable = true;
      try {
        const live = operationalQuery();
        const response = await fetch(`/api/permissions?scope=viewer${live ? `&live=${encodeURIComponent(live)}` : ''}`, { cache: "no-store", signal: AbortSignal.any([requestController.signal, AbortSignal.timeout(10000)]) });
        retryable = response.status === 409 || response.status >= 500;
        const payload = await response.json() as { canTestMember?: boolean; viewerPermissions?: string[]; revision?: string; identity?: string; error?: string; confirmation?: ConfirmationStatus | null; operational?: OperationalSignal | null };
        if (!response.ok || !Array.isArray(payload.viewerPermissions)) throw new Error(payload.error || "Your permissions could not be verified.");
        const next = { verified: true, canTestMember: payload.canTestMember === true, permissions: payload.viewerPermissions, revision: payload.revision ?? null, identity: payload.identity ?? "", error: "", checking: false, confirmation:payload.confirmation??null };
        if (requestGeneration === generation) { publish(next); publishOperationalSignal(payload.operational ?? null); }
        break;
      } catch (error) {
        if (requestGeneration !== generation || requestController.signal.aborted) break;
        const retry = retryable && attempt === 0;
        const message = error instanceof Error && error.name === "TimeoutError"
          ? "The access check took too long. Your saved inspection results are still stored."
          : error instanceof TypeError ? "The connection was interrupted. Reconnect to verify access."
          : error instanceof Error ? error.message : "Reconnect to verify access.";
        publish({ ...empty, error: message, checking: retry });
        publishOperationalSignal(null);
        if (!retry) break;
      }
    }
    return state;
  })().finally(() => { if (pending === request) { pending = null; controller = null; } });
  pending = request;
  return pending;
}

// Subscription catch-up must run AFTER any in-flight pre-subscription snapshot.
// Coalesce concurrent channel joins into one additional security/revision read.
let catchup: Promise<Access> | null = null;
let catchupAfter: Promise<Access> | null = null;
export function refreshPermissionsAfterCurrent() {
  // A join during the catch-up GET needs a subsequent GET too. Coalesce only
  // callers waiting behind the SAME request, not a snapshot begun before join.
  if (!catchup || catchupAfter !== pending) {
    const requestGeneration = generation;
    catchupAfter = pending;
    const next = Promise.resolve(pending).then(() => requestGeneration === generation ? refreshPermissions() : state)
      .finally(() => { if (catchup === next) { catchup = null; catchupAfter = null; } });
    catchup = next;
  }
  return catchup;
}

export function permissionsChanged() {
  window.dispatchEvent(new Event("firehouse:permissions-changed"));
  // The message contains no grants or identity; receivers always verify on the server.
  try { const channel = new BroadcastChannel("firehouse-permissions"); channel.postMessage("changed"); channel.close(); } catch { /* focus/poll fallback */ }
  return refreshPermissions();
}

function subscribe(notify: () => void) {
  listeners.add(notify);
  return () => {
    listeners.delete(notify);
    if (!listeners.size) { generation += 1; state = empty; controller?.abort(); controller = null; pending = null; publishOperationalSignal(null); }
  };
}

function startPolling() {
    const refresh = () => { if (document.visibilityState !== "hidden") void refreshPermissions(); };
    const offline = () => { generation += 1; controller?.abort(); controller = null; pending = null; publishOperationalSignal(null); publish({ ...empty, error: "Offline. Reconnect to verify your current access." }); };
    void refreshPermissions();
    const timer = window.setInterval(refresh, 15000);
    let channel: BroadcastChannel | null = null;
    try { channel = new BroadcastChannel("firehouse-permissions"); channel.onmessage = refresh; } catch { /* timer fallback */ }
    window.addEventListener("focus", refresh);
    window.addEventListener("online", refresh);
    window.addEventListener("offline", offline);
    window.addEventListener("firehouse:permissions-changed", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.clearInterval(timer); channel?.close();
      window.removeEventListener("focus", refresh);
      window.removeEventListener("online", refresh);
      window.removeEventListener("offline", offline);
      window.removeEventListener("firehouse:permissions-changed", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
}

export function usePermissions() {
  const access = useSyncExternalStore(subscribe, () => state, () => empty);
  useEffect(() => {
    // Every consumer shares one timer and one set of browser listeners.
    // No grants are shared between browsers; each browser verifies on the server.
    if (pollingOwners++ === 0) stopPolling = startPolling();
    return () => {
      if (--pollingOwners === 0) { stopPolling?.(); stopPolling = null; }
    };
  }, []);
  return access;
}

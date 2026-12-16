"use client";

import { useEffect, useState } from "react";
import { appleMobileDevice, subscriptionKeyMatches, readyPushWorker } from "./push-device-model";

export type PushState = "checking" | "unsupported" | "unconfigured" | "off" | "on" | "blocked" | "unavailable";

function applicationServerKey(value: string) {
  const padding = "=".repeat((4 - value.length % 4) % 4);
  const base64 = (value + padding).replace(/-/g, "+").replace(/_/g, "/");
  return Uint8Array.from(window.atob(base64), (character) => character.charCodeAt(0));
}

function installedOnAppleDevice() {
  const navigatorWithStandalone = navigator as Navigator & { standalone?: boolean };
  return navigatorWithStandalone.standalone === true || window.matchMedia("(display-mode: standalone)").matches;
}

export default function PushNotifications({ onStateChange, context }: { onStateChange?: (state: PushState) => void; context?: 'crew' }) {
  const [state, setState] = useState<PushState>("checking");
  const [publicKey, setPublicKey] = useState("");
  const [required, setRequired] = useState(false);
  const [policyVersion, refreshPolicy] = useState(0);
  const [appleInstallNeeded, setAppleInstallNeeded] = useState(false);
  useEffect(() => {
    const refresh = () => refreshPolicy(v => v + 1);
    window.addEventListener("firehouse:push-policy-change", refresh);
    window.addEventListener("firehouse:push-device-change", refresh);
    return () => { window.removeEventListener("firehouse:push-policy-change", refresh); window.removeEventListener("firehouse:push-device-change", refresh); };
  }, []);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [testAccepted, setTestAccepted] = useState(false);
  useEffect(() => { onStateChange?.(state); }, [state,onStateChange]);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const installNeeded=appleMobileDevice(navigator.userAgent,navigator.maxTouchPoints) && !installedOnAppleDevice();
      if(!cancelled) setAppleInstallNeeded(installNeeded);
      if(installNeeded) {if(!cancelled) setState('unsupported');return;}
      if (!("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window)) {
        if (!cancelled) setState("unsupported");
        return;
      }
      try {
        const response = await fetch("/api/push/subscriptions", { cache: "no-store" });
        const payload = await response.json() as { configured?: boolean; publicKey?: string; required?: boolean; error?: string };
        if (!response.ok) throw new Error(payload.error || "Unable to check push notifications");
        if (!cancelled) setRequired(payload.required === true);
        if (!payload.configured || !payload.publicKey) {
          if (!cancelled) setState("unconfigured");
          return;
        }
        await navigator.serviceWorker.register("/sw.js", { scope: "/" });
        const registration = await readyPushWorker(navigator.serviceWorker);
        const subscription = await registration.pushManager.getSubscription();
        const matchingKey=!subscription || subscriptionKeyMatches(subscription,applicationServerKey(payload.publicKey));
        let registered = false;
        if (subscription && matchingKey && Notification.permission === 'granted') {
          const check = await fetch('/api/push/subscriptions', { method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({action:'check',endpoint:subscription.endpoint}) });
          if (!check.ok) throw new Error('The server could not verify this device registration.');
          registered = (await check.json()).registered === true;
        }
        if (!cancelled) {
          setPublicKey(payload.publicKey);
          setState(Notification.permission === "denied" ? "blocked" : registered ? "on" : "off");
          if(!matchingKey) setMessage('This device needs to reconnect to the current push service. Tap Enable push.');
        }
      } catch (caught) {
        if (!cancelled) {
          setState("unavailable");
          setMessage(caught instanceof Error ? caught.message : "Unable to check push notifications");
        }
      }
    })();
    return () => { cancelled = true; };
  }, [policyVersion]);

  async function enable() {
    setBusy(true);
    setMessage("");
    try {
      const appleMobile = appleMobileDevice(navigator.userAgent,navigator.maxTouchPoints);
      if (appleMobile && !installedOnAppleDevice()) {
        throw new Error("On iPhone or iPad, add this portal to the Home Screen, open the installed app, then enable alerts here.");
      }
      const permission = await Notification.requestPermission();
      if (permission !== "granted") {
        setState(permission === "denied" ? "blocked" : "off");
        throw new Error(permission === "denied" ? "Notifications are blocked in this device’s browser settings." : "Notification permission was not granted.");
      }
      await navigator.serviceWorker.register("/sw.js", { scope: "/" });
      const registration = await readyPushWorker(navigator.serviceWorker);
      let existing = await registration.pushManager.getSubscription();
      // Explicit Enable also replaces expired endpoints whose key still matches.
      if(existing) {
        if(!await existing.unsubscribe()) throw Error('This device could not reconnect. Close and reopen the app, then retry.');
        existing=null;
      }
      const subscription = existing ?? await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: applicationServerKey(publicKey),
      });
      const response = await fetch("/api/push/subscriptions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(subscription.toJSON()),
      });
      const payload = await response.json() as { error?: string };
      if (!response.ok) throw new Error(payload.error || "Unable to register this device");
      setState("on");
      setMessage("Device registered. Your access and saved group choices control which alerts you receive. Send a test on this phone to confirm it appears.");
      window.dispatchEvent(new Event('firehouse:push-device-change'));
    } catch (caught) {
      setMessage(caught instanceof Error ? caught.message : "Unable to enable push notifications");
    } finally {
      setBusy(false);
    }
  }

  async function disable() {
    if (required) return;
    setBusy(true);
    setMessage("");
    try {
      const registration = await readyPushWorker(navigator.serviceWorker);
      const subscription = await registration.pushManager.getSubscription();
      if (subscription) {
        const response = await fetch("/api/push/subscriptions", {
          method: "DELETE",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ endpoint: subscription.endpoint }),
        });
        if (!response.ok) {
          const error = await response.json().catch(() => null);
          if (error?.required) setRequired(true);
          throw new Error(error?.error || "Device alerts could not be turned off. Try again when connected.");
        }
        await subscription.unsubscribe();
      }
      setState("off");
      setMessage("Push notifications are off for this device.");
      window.dispatchEvent(new Event('firehouse:push-device-change'));
    } catch (caught) {
      setMessage(caught instanceof Error ? caught.message : "Unable to turn off push notifications");
    } finally {
      setBusy(false);
    }
  }

  async function sendTest() {
    setBusy(true);
    setMessage("");
    setTestAccepted(false);
    try {
      const registration = await readyPushWorker(navigator.serviceWorker);
      const subscription = await registration.pushManager.getSubscription();
      if (!subscription) throw new Error('Enable push on this device first.');
      const response = await fetch("/api/push/test", { method: "POST", headers:{'Content-Type':'application/json'},body:JSON.stringify({endpoint:subscription.endpoint,...(context?{context}: {})}) });
      const payload = await response.json() as { accepted?: number; error?: string };
      if (!response.ok) throw new Error(payload.error || "Unable to send the test alert");
      setTestAccepted(payload.accepted === 1);
      setMessage(payload.accepted ? `Provider accepted a test for this device. Look for the notification, then tap it to open ${context==='crew'?'Groups & work':'Home'}. Receipt is not yet confirmed.` : "The provider did not accept the test.");
    } catch (caught) {
      setMessage(caught instanceof Error ? caught.message : "Unable to send the test alert");
    } finally {
      setBusy(false);
    }
  }

  const label = state === "on" ? "Push notifications on · this device" : state === "checking" ? "Checking device alerts..." : state === "unavailable" ? "Device-alert status unavailable" : "Push notifications off · this device";
  return <section className={`push-notification-control ${state}`} aria-label="Push notifications on this device">
    <div><strong>{label}</strong><small>Controls this device only. Includes your allowed calls, schedule reminders and group updates. Group email choices do not turn off call alerts.</small></div>
    {appleInstallNeeded && <p>iPhone / iPad: in Safari, tap Share → Add to Home Screen. Open Stickney FD from that icon, then tap Enable push and Allow. Requires iOS / iPadOS 16.4 or later.</p>}
    {required && <p>Push is required by your department. {state !== "on" && "Enable push and allow notifications on this device."}</p>}
    {state === "on" ? <div className="push-notification-actions"><button type="button" disabled={busy} onClick={() => void sendTest()}>Send test</button>{!required && <button type="button" disabled={busy} onClick={() => void disable()}>Turn off</button>}</div>
      : state === "off" ? <button type="button" disabled={busy || !publicKey} onClick={() => void enable()}>{busy ? "Working..." : "Enable push"}</button>
      : null}
    {state === "blocked" && <p>Notifications are blocked. Allow them in the browser and device notification settings, then reopen the installed app.</p>}
    {state === "unsupported" && <p>{appleInstallNeeded?'Open the Home Screen app to finish phone setup.':'This browser does not support background device alerts. Try a current Chrome, Edge, Firefox or supported Safari browser.'}</p>}
    {state === "unconfigured" && <p>The department push service is not configured yet.</p>}
    {state !== 'checking' && <button type="button" disabled={busy} onClick={()=>{setMessage('');refreshPolicy(v=>v+1);}}>Check this device again</button>}
    {testAccepted && <div className="push-notification-actions"><button type="button" onClick={()=>{setTestAccepted(false);setMessage('You confirmed seeing the test on this device. Test each phone separately.');}}>I received it</button><button type="button" onClick={()=>{setTestAccepted(false);setMessage('Check browser notification permission, operating-system notification settings and Focus / Do Not Disturb. On iPhone, open the installed Home Screen app. Then send another test.');}}>It did not appear</button></div>}
    {message && <p role="status">{message}</p>}
  </section>;
}

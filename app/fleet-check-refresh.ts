// Only a wake-up signal crosses tabs. The log verifies its own date and
// department against the server before clearing any requirement.
const channelName = "firehouse-fleet-checks";

export function announceFleetChange() {
  try {
    const channel = new BroadcastChannel(channelName);
    channel.postMessage("refresh");
    channel.close();
  } catch { /* Focus and periodic checks remain available. */ }
}

export function listenForFleetChanges(onChange: () => void) {
  try {
    const channel = new BroadcastChannel(channelName);
    channel.onmessage = event => { if (event.data === "refresh") onChange(); };
    return () => channel.close();
  } catch {
    return () => {};
  }
}

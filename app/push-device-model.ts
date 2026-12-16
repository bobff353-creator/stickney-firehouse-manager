export function appleMobileDevice(userAgent: string, touchPoints = 0) {
  return (
    /iPad|iPhone|iPod/.test(userAgent) ||
    (/Macintosh/.test(userAgent) && touchPoints > 1)
  );
}

export function subscriptionKeyMatches(
  subscription: PushSubscription,
  key: Uint8Array,
) {
  const saved = subscription.options?.applicationServerKey;
  if (!saved) return false;
  const bytes = new Uint8Array(saved);
  return (
    bytes.length === key.length &&
    bytes.every((value, index) => value === key[index])
  );
}

export async function readyPushWorker(
  container: Pick<ServiceWorkerContainer, "ready">,
) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      container.ready,
      new Promise<never>((_, reject) => {
        timer = setTimeout(
          () =>
            reject(
              Error(
                "Phone alerts could not start. Reopen the app and check this device again.",
              ),
            ),
          12000,
        );
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export const RESPOND_DEVICE_STORAGE_KEY = "stickney-respond-device-settings";
export const RESPOND_ALERT_DURATION_SECONDS = 90;
export const APPARATUS_UNITS = ["1201", "1203", "1204", "1205", "1207", "1208", "1209", "1210", "1211"] as const;

export type RespondDeviceMode = "standard" | "apparatus" | "operations-alert";
export type RespondDeviceSettings = {
  mode: RespondDeviceMode;
  apparatus: string;
  deviceName: string;
};

export const defaultRespondDeviceSettings: RespondDeviceSettings = {
  mode: "standard",
  apparatus: APPARATUS_UNITS[0],
  deviceName: "",
};

type KeyValueStore = {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
};

export function normalizeApparatusUnit(value: unknown) {
  return String(value ?? "").trim().toUpperCase().replace(/[^A-Z0-9-]/g, "").slice(0, 20);
}

export function normalizeFleetApparatusName(value: unknown) {
  const name = String(value ?? "").trim().toUpperCase();
  return name.match(/\b\d{4}\b/)?.[0] || normalizeApparatusUnit(name.replace(/^UNIT\s+/i, ""));
}

export function respondingUnitsIncludeUnit(respondingUnits: unknown, apparatus: unknown) {
  const unit = normalizeApparatusUnit(apparatus);
  if (!unit) return true;
  const tokens = String(respondingUnits ?? "").toUpperCase().split(/[^A-Z0-9-]+/).filter(Boolean);
  return tokens.includes(unit);
}

// Board handoff is automatic in every device mode. An assigned rig still sees
// only its eligible calls; this never interrupts another portal workflow.
export function shouldOpenBoardRespondAlert(
  page: string,
  visiblePages: readonly string[],
  settings: RespondDeviceSettings,
  call: { reportNumber: string; respondingUnits: string },
) {
  return page === 'Operations Board' && visiblePages.includes('Operations Board') && visiblePages.includes('Respond') && Boolean(call.reportNumber.trim())
    && (settings.mode !== 'apparatus' || respondingUnitsIncludeUnit(call.respondingUnits, settings.apparatus));
}

export function readRespondDeviceSettings(store: Pick<KeyValueStore, "getItem">): RespondDeviceSettings {
  try {
    const parsed = JSON.parse(store.getItem(RESPOND_DEVICE_STORAGE_KEY) || "{}") as Partial<RespondDeviceSettings>;
    const mode: RespondDeviceMode = parsed.mode === "apparatus" || parsed.mode === "operations-alert" ? parsed.mode : "standard";
    return {
      mode,
      apparatus: normalizeApparatusUnit(parsed.apparatus) || defaultRespondDeviceSettings.apparatus,
      deviceName: String(parsed.deviceName ?? "").trim().slice(0, 60),
    };
  } catch {
    return { ...defaultRespondDeviceSettings };
  }
}

export function writeRespondDeviceSettings(store: Pick<KeyValueStore, "setItem">, settings: RespondDeviceSettings) {
  const normalized: RespondDeviceSettings = {
    mode: settings.mode,
    apparatus: normalizeApparatusUnit(settings.apparatus) || defaultRespondDeviceSettings.apparatus,
    deviceName: settings.deviceName.trim().slice(0, 60),
  };
  store.setItem(RESPOND_DEVICE_STORAGE_KEY, JSON.stringify(normalized));
  return normalized;
}
export const STICKNEY_BOARD_SECONDS = 45;
export const stickneyBoard = (departmentId?: string) => departmentId === "14a76771-4c24-481b-8def-e6cce005c17b";

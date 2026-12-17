export type CisCadIncident = {
  incidentId: string;
  eventId: string;
  eventType: "new" | "update" | "close";
  callType: string;
  category: string;
  address: string;
  city: string;
  narrative: string;
  respondingUnits: string;
  longitude: number | null;
  latitude: number | null;
  dispatchedAt: string;
  timeOut: string;
  timeIn: string;
  agency: string;
  eventAt: string;
  sequence: number | null;
  unitId: string;
  unitAction: "add" | "remove" | "";
  present: string[];
};

export type CisCadParseResult =
  | {
      ok: true;
      incident: CisCadIncident;
      format: "json" | "form" | "xml" | "text";
    }
  | { ok: false; error: string; format: "json" | "form" | "xml" | "text" };

function key(value: string) {
  return value.toLowerCase().replace(/[^a-z0-9]/g, "");
}
function scalar(value: unknown): string {
  if (
    typeof value === "string" ||
    typeof value === "number" ||
    typeof value === "boolean"
  )
    return String(value).trim();
  if (Array.isArray(value)) return value.map(scalar).filter(Boolean).join(", ");
  if (value && typeof value === "object") {
    const record = value as Record<string, unknown>;
    return scalar(
      record.name ?? record.id ?? record.unit ?? record.value ?? "",
    );
  }
  return "";
}

function flatten(value: unknown, result = new Map<string, string>()) {
  if (!value || typeof value !== "object" || Array.isArray(value))
    return result;
  for (const [rawKey, child] of Object.entries(
    value as Record<string, unknown>,
  )) {
    const normalizedKey = key(rawKey);
    const text = scalar(child);
    if (!result.has(normalizedKey)) result.set(normalizedKey, text);
    if (child && typeof child === "object" && !Array.isArray(child))
      flatten(child, result);
  }
  return result;
}

function field(values: Map<string, string>, aliases: string[]) {
  for (const alias of aliases) {
    const value = values.get(key(alias));
    if (value) return value;
  }
  return "";
}

function number(value: string) {
  if (!value.trim()) return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function eventType(value: string, unitId: string): CisCadIncident["eventType"] {
  const normalized = value.toLowerCase();
  if (unitId || /unit|available|en.?route|on.?scene/.test(normalized)) return "update";
  if (
    /\b(clear|cleared|close|closed|complete|completed|cancel|cancelled|canceled)\b/.test(
      normalized,
    )
  )
    return "close";
  if (/\b(update|modify|modified|unit|status)\b/.test(normalized))
    return "update";
  return "new";
}

function validDate(value: string) {
  // Vendor must supply an offset. Never interpret a dispatch timestamp in the server's timezone.
  if (!value || !/(Z|[+-]\d{2}:?\d{2})$/i.test(value)) return "";
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? "" : parsed.toISOString();
}

const aliases = {
  incidentId: ["incidentId", "incidentNumber", "callNumber", "cadNumber", "eventNumber", "caseNumber", "reportNumber"],
  dispatchedAt: ["dispatchedAt", "dispatchDateTime", "dispatchTime", "callDateTime", "createdAt", "receivedAt"],
  callType: ["callType", "nature", "problem", "incidentType", "eventTypeDescription", "callNature"],
  address: ["address", "location", "streetAddress", "incidentAddress", "callLocation"],
  timeIn: ["timeIn", "clearTime", "clearedAt", "closedAt", "completedAt"],
  status: ["eventAction", "action", "status", "incidentStatus", "eventType"],
  unitId: ["unitId", "unitIdentifier"],
  incidentStatus: ["incidentStatus"],
  unitAction: ["unitStatus", "unitAction"],
  eventAt: ["eventAt", "eventTimestamp", "updatedAt", "messageTimestamp"],
  sequence: ["sequence", "eventSequence", "sequenceNumber"],
  eventId: ["eventId", "messageId", "transactionId", "sequenceId", "updateId"],
  agency: ["agencyId", "agencyCode", "agency", "departmentCode"],
  category: ["category", "serviceType", "discipline", "agencyType"],
  city: ["city", "municipality", "jurisdiction"],
  narrative: ["narrative", "comments", "notes", "remarks", "callNotes"],
  respondingUnits: ["respondingUnits", "units", "assignedUnits", "unitIds", "apparatus"],
  longitude: ["longitude", "lon", "lng", "xCoordinate"],
  latitude: ["latitude", "lat", "yCoordinate"],
  timeOut: ["timeOut", "enrouteTime", "dispatchTimeMilitary"],
};

function normalize(values: Map<string, string>): CisCadParseResult {
  const incidentId = field(values, aliases.incidentId);
  const rawDispatchedAt = field(values, aliases.dispatchedAt);
  const dispatchedAt = validDate(rawDispatchedAt);
  const callType = field(values, aliases.callType);
  const address = field(values, aliases.address);
  const timeIn = field(values, aliases.timeIn);
  const status = field(values, aliases.status);
  const unitId = field(values, aliases.unitId);
  const explicitIncidentStatus = field(values, aliases.incidentStatus);
  const unitStatus = field(values, aliases.unitAction) || status;
  const kind = explicitIncidentStatus && eventType(explicitIncidentStatus, '') === 'close' ? 'close' : eventType(status, unitId);
  const eventAt = validDate(field(values, aliases.eventAt));
  const sequence = number(field(values, aliases.sequence));
  const format = "json" as const;

  if (!incidentId)
    return {
      ok: false,
      error: "No stable CIS incident or call number was found.",
      format,
    };
  if (incidentId.length > 128 || field(values, aliases.eventId).length > 128)
    return { ok: false, error: 'Incident and event identifiers must be at most 128 characters.', format };
  if (!dispatchedAt && kind === "new")
    return {
      ok: false,
      error: "No valid dispatch date and time was found.",
      format,
    };
  if (!callType && !address && kind === "new")
    return {
      ok: false,
      error: "The message has neither a call type nor an incident address.",
      format,
    };

  return {
    ok: true,
    format,
    incident: {
      incidentId,
      eventId: field(values, aliases.eventId),
      eventType: kind,
      callType,
      agency: field(values, aliases.agency),
      eventAt,
      sequence: sequence !== null && Number.isSafeInteger(sequence) && sequence >= 0 ? sequence : null,
      unitId,
      unitAction: unitId && /available|clear|remove|cancel/.test(unitStatus.toLowerCase()) ? "remove" : unitId && /assign|dispatch|add/.test(unitStatus.toLowerCase()) ? "add" : "",
      present: Array.from(values.keys()),
      category: field(values, aliases.category),
      address,
      city: field(values, aliases.city),
      narrative: field(values, aliases.narrative),
      respondingUnits: field(values, aliases.respondingUnits),
      longitude: number(
        field(values, aliases.longitude),
      ),
      latitude: number(field(values, aliases.latitude)),
      dispatchedAt,
      timeOut: field(values, aliases.timeOut),
      timeIn,
    },
  };
}

function parseXml(body: string) {
  const values = new Map<string, string>();
  for (const match of body.matchAll(
    /<([A-Za-z_][\w:.-]*)\b[^>]*>([^<]*)<\/\1>/g,
  )) {
    const name = match[1].split(":").at(-1) ?? match[1];
    const value = match[2]
      .replace(/&amp;/g, "&")
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">")
      .trim();
    if (!values.has(key(name))) values.set(key(name), value);
  }
  return values;
}

function parseText(body: string) {
  const values = new Map<string, string>();
  for (const line of body.split(/\r?\n/)) {
    const match = line.match(/^\s*([^:=]{2,60})\s*[:=]\s*(.*?)\s*$/);
    if (match) values.set(key(match[1]), match[2]);
  }
  return values;
}

export function parseCisCadPayload(
  body: string,
  contentType = "application/json",
  fields: import("./cis-cad-routing").CadFields = {},
): CisCadParseResult {
  const type = contentType.toLowerCase();
  let values: Map<string, string>;
  let format: CisCadParseResult["format"] = "text";
  try {
    if (type.includes("json") || body.trim().startsWith("{")) {
      values = flatten(JSON.parse(body));
      format = "json";
    } else if (type.includes("x-www-form-urlencoded")) {
      values = new Map(
        Array.from(new URLSearchParams(body).entries()).map(([name, value]) => [
          key(name),
          value.trim(),
        ]),
      );
      format = "form";
    } else if (type.includes("xml") || body.trim().startsWith("<")) {
      values = parseXml(body);
      format = "xml";
    } else {
      values = parseText(body);
      format = "text";
    }
  } catch {
    return {
      ok: false,
      error: "The CIS message body could not be parsed.",
      format,
    };
  }
  for (const [target, source] of Object.entries(fields)) {
    const from = key(source), to = key(target);
    if (from === to || !values.has(from)) continue;
    if (Object.entries(aliases).some(([name,labels])=>name!==target && labels.some(label=>key(label)===from))) {
      return {ok:false, error:"This dispatch label already maps to another field. Check " + target + ".", format};
    }
    const value = values.get(from)!;
    if (aliases[target as keyof typeof aliases].some(label=>values.has(key(label)) && values.get(key(label))!==value)) {
      return { ok: false, error: "Conflicting values for " + target + ". Check CAD field mapping.", format };
    }
    values.set(to, value);
  }
  const result = normalize(values);
  return { ...result, format };
}

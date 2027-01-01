export type GeoPoint = { latitude: number; longitude: number };

const RIDGELAND_AVENUE_LONGITUDE = -87.7832;

function ridgelandSide(longitude: number | null | undefined, address: string) {
  if (Number.isFinite(longitude)) return Number(longitude) > RIDGELAND_AVENUE_LONGITUDE ? "e" : "w";
  if (/\bridgeland\b/i.test(address)) return null;
  const westGrid = address.match(/^\s*(\d{3,5})\s+(?:w(?:est)?\.?\s+)?/i);
  if (!westGrid) return null;
  return Number(westGrid[1]) < 6400 ? "e" : "w";
}

export function suggestedStickneyBoxCard(input: { callType?: unknown; category?: unknown; address?: unknown; longitude?: unknown }) {
  const incident = `${String(input.callType || "")} ${String(input.category || "")}`.toLowerCase();
  const address = String(input.address || "");
  const longitude = input.longitude == null ? null : Number(input.longitude);
  const isVehicleAccident = /\b(mva|mvc|vehicle accident|motor vehicle|traffic (?:accident|crash|collision)|car (?:accident|crash)|extrication|pin[ -]?in)\b/.test(incident);
  const isEms = /\b(ems|ambulance|mci|asher|medical|cardiac|chest pain|difficulty breathing|sick person|overdose|seizure|unconscious|diabetic|psychiatric|lift assist|patient)\b/.test(incident);
  const isFire = /\b(fire|smoke|alarm|burning|structure|appliance|electrical|gas leak|hazardous condition)\b/.test(incident);

  if (isVehicleAccident) {
    const side = ridgelandSide(longitude, address);
    return side ? `sfd-box-303-${side}` : null;
  }
  if (isEms) return "sfd-box-399";
  if (isFire) {
    const side = ridgelandSide(longitude, address);
    return side ? `sfd-box-300-${side}` : null;
  }
  return null;
}

const suffixes: Record<string, string> = {
  street: "st", avenue: "ave", road: "rd", boulevard: "blvd", drive: "dr",
  lane: "ln", court: "ct", parkway: "pkwy", highway: "hwy", place: "pl",
  terrace: "ter", circle: "cir",
};

export function normalizeResponseAddress(value: string) {
  return value
    .toLowerCase()
    .replace(/\b(north|south|east|west)\b/g, (word) => word[0])
    .replace(/\b(street|avenue|road|boulevard|drive|lane|court|parkway|highway|place|terrace|circle)\b/g, (word) => suffixes[word] ?? word)
    .replace(/\b(?:apt|apartment|suite|unit|#)\s*[\w-]+.*$/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .replace(/\s+/g, " ");
}

export function distanceFeet(a: GeoPoint, b: GeoPoint) {
  const radians = (degrees: number) => degrees * Math.PI / 180;
  const dLat = radians(b.latitude - a.latitude);
  const dLng = radians(b.longitude - a.longitude);
  const lat1 = radians(a.latitude);
  const lat2 = radians(b.latitude);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;
  return 2 * 20_902_231 * Math.asin(Math.min(1, Math.sqrt(h)));
}

export function rankPreplanMatch<T extends GeoPoint & { address: string }>(
  call: { address: string; latitude?: number | null; longitude?: number | null },
  plans: T[],
) {
  const callAddress = normalizeResponseAddress(call.address);
  const exact = callAddress ? plans.find((plan) => normalizeResponseAddress(plan.address) === callAddress) : undefined;
  if (exact) return { plan: exact, method: "address" as const, distanceFeet: 0 };

  // A known street address must not inherit a neighboring building's preplan.
  if (/^\d+[a-z]?\b/.test(callAddress)) return null;

  const callPoint = Number.isFinite(call.latitude) && Number.isFinite(call.longitude)
    ? { latitude: Number(call.latitude), longitude: Number(call.longitude) }
    : null;
  if (!callPoint) return null;
  const nearest = plans
    .map((plan) => ({ plan, distanceFeet: distanceFeet(callPoint, plan) }))
    .sort((a, b) => a.distanceFeet - b.distanceFeet)[0];
  return nearest && nearest.distanceFeet <= 500
    ? { ...nearest, method: "gps" as const }
    : null;
}

// Keep the apartment and town separate. The general Respond normalizer drops
// everything after an apartment marker, including the municipality.
function commandAddress(raw: string, city = "") {
  const units: string[] = [];
  const [street, ...locality] = raw.replace(
    /(?:\b(?:apartment|apt|suite|ste|unit)\b\.?\s*#?|#)\s*([\w-]+)/gi,
    (_, id: string) => { units.push(id.toLowerCase()); return ""; },
  ).split(",").map(part => part.trim()).filter(Boolean);
  const town = (value: string) => value.toLowerCase().replace(/\s+/g, " ").trim()
    .replace(/(?:^| )(?:illinois|il)(?: \d{5}(?:-\d{4})?)?$/, "").trim();
  const towns = new Set([town(locality.join(" ")), town(city || "")].filter(Boolean));
  if (units.length > 1 || towns.size > 1 || !street || /[&/]|^\d+\s*-/.test(street)) return null;
  const parts = normalizeResponseAddress(street).split(" ");
  const number = parts.shift();
  if (!number || !/^\d+[a-z]?$/.test(number)) return null;
  const direction = parts.length > 1 && /^[nsew]$/.test(parts[0]) ? parts.shift() : "";
  const suffix = parts.length > 1 && Object.values(suffixes).includes(parts.at(-1)!) ? parts.pop() : "";
  if (!parts.length) return null;
  return { number, direction, street: parts.join(" "), suffix, town: [...towns][0], unit: units[0] };
}

export function rankCommandPreplan<T extends GeoPoint & { address: string }>(
  call: { address: string; city?: string; latitude?: number | null; longitude?: number | null },
  plans: T[],
) {
  if (!/^\s*\d/.test(call.address)) {
    return rankPreplanMatch(call, plans.filter(p => Number.isFinite(p.latitude) && Number.isFinite(p.longitude)));
  }
  const site = commandAddress(call.address, call.city);
  if (!site) return null;
  const candidates = plans.flatMap(plan => {
    const p = commandAddress(plan.address);
    if (!p || p.number !== site.number || p.street !== site.street) return [];
    if (p.unit && p.unit !== site.unit) return [];
    if (p.town && site.town && p.town !== site.town) return [];
    if (p.direction && site.direction && p.direction !== site.direction) return [];
    if (p.suffix && site.suffix && p.suffix !== site.suffix) return [];
    const shortened = p.direction !== site.direction || p.suffix !== site.suffix;
    if (shortened && (!site.town || !p.town)) return [];
    const building = shortened || site.unit !== p.unit;
    return [{ plan, building, unit: !!p.unit, shortened }];
  });
  // Prefer a specific apartment, then a complete street. Never break a tie by recency.
  const specific = candidates.some(c => c.unit) ? candidates.filter(c => c.unit) : candidates;
  const best = specific.some(c => !c.shortened) ? specific.filter(c => !c.shortened) : specific;
  if (best.length !== 1) return null;
  return { plan: best[0].plan, method: best[0].building ? "building" as const : "address" as const, distanceFeet: 0 };
}

/** Read approved geometry and photo assignments without changing dispatch coordinates,
 * native feature attachments, or the department's existing calculation inputs. */
export function approvedResponseVisuals<T extends Record<string,unknown>>(
  source:{id:unknown; updatedAt?:unknown; footprint:unknown[]},
  photos:T[],
  record:import("./arrival/lib/preplan").PlanRecord|null,
) {
  const p=record?.published;
  const fallback={footprint:source.footprint,photos};
  if(!p || record?.id!==source.id || !p.imported?.importedAt || p.imported.importedAt!==source.updatedAt || !Array.isArray(p.photos))return fallback;
  const ring=p.footprint?.checked?p.footprint.rings?.[0]:null;
  const footprint=Array.isArray(ring)&&ring.length>=3&&ring.every(pt=>Array.isArray(pt)&&pt.length===2&&pt.every(Number.isFinite))
    ?ring.map(([lng,lat])=>({lat,lng})):source.footprint;
  const assigned=new Map(p.photos.map(photo=>[photo.id,photo.side]));
  return {footprint,photos:photos.map(photo=>{
    if(photo.featureId)return photo;
    const id=String(photo.id);
    const side=assigned.get("native-photo-"+id)??(id.startsWith("arrival-")?assigned.get(id.slice(8)):undefined);
    return side || /^[ABCD]$/.test(String(photo.side)) ? {...photo,side:side||"Overview"}:photo;
  })};
}

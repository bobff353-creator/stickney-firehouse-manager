import { stockExpiryDays } from "./inventory-check-flow.ts";
import type { ContainerRow as Row } from "./inventory-container-picker";

export type Pouch = { id: string; name: string };
export type Batch = { date: string; quantity: number };
export const main: Pouch = { id: "", name: "Main compartment" };
export const isSupply = (item: Row) => item.item_type === "consumable";
export function kitPouches(kit: Row): Pouch[] {
  const raw: unknown = kit.kit_pouches;
  return Array.isArray(raw) ? raw : [];
}
export function batches(item: Row): Batch[] {
  const raw: unknown = item.supply_batches;
  return Array.isArray(raw) ? raw : [];
}
export function kitStatus(item: Row, now = Date.now()) {
  const lots = batches(item);
  const onHand = lots.length ? lots.reduce((sum,b) => sum+b.quantity,0) : null;
  const dates = lots.length ? lots.filter(b => b.quantity > 0) :
    [{ date: String(item.expiration_date || ""), quantity: 0 }];
  let expired = false, soon = false, unusable = 0;
  for(const batch of dates) {
    const days = stockExpiryDays(batch.date,now);
    if(days===null) continue;
    if(days<0) {expired=true;unusable+=batch.quantity;}
    else if(days<=30) soon=true;
  }
  const short = onHand===null ? null : Math.max(0,Number(item.quantity_required||1)-(onHand-unusable));
  const warnings = [expired && "Expired",soon && "Expires within 30 days",short && "Short "+short,
    isSupply(item) && onHand===null && "Count needed"].filter(Boolean);
  return {onHand, short, warnings};
}

import type { PermissionKey } from "./permissions";

const accountActivityPermissions = [
  "settings.manage",
  "system_health.view",
  "account_activity.view",
] as const satisfies readonly PermissionKey[];

export function canViewAccountActivity(permissions: Iterable<string>) {
  const granted = new Set(permissions);
  return accountActivityPermissions.every(permission => granted.has(permission));
}

export type AccountActivityKind = "sign_in" | "pin_setup" | "pin_reset" | "pin_unlock";
export type AccountActivityEntry = {
  id: string;
  email: string;
  kind: AccountActivityKind;
  occurredAt: string;
};
export type AccountActivityPage = { entries: AccountActivityEntry[]; nextBefore: string | null };

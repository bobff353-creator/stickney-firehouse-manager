export const permissionCatalog = [
  { key: "dashboard.view", label: "View dashboard", group: "General" },
  { key: "operations_board.view", label: "View Live Operations Board", group: "Operations", individualOnly: true },
  { key: "road_closures.view", label: "View Road Closures", group: "Operations" },
  { key: "command_center.view", label: "View Command Center", group: "Operations" },
  { key: "daily_log.view", label: "View Daily Log", group: "Operations" },
  { key: "daily_log.manage", label: "Edit and approve Daily Log", group: "Operations" },
  { key: "field_preplans.view", label: "View Field preplans", group: "Field" },
  { key: "field_preplans.edit", label: "Capture and update Field preplans", group: "Field" },
  { key: "field_preplans.publish", label: "Publish operational preplans", group: "Field" },
  { key: "field_preplans.delete", label: "Archive or delete preplans", group: "Field" },
  { key: "field_preplans.review", label: "Review preplans and revisions", group: "Field" },
  { key: "field_preplans.manage_layers", label: "Manage levels, rooms, and floor plans", group: "Field" },
  { key: "field_preplans.manage_hazmat", label: "Manage HazMat and ERG records", group: "Field" },
  { key: "field_preplans.manage_attachments", label: "Manage preplan photos and attachments", group: "Field" },
  { key: "field_preplans.verify_expiring", label: "Verify expiring operational records", group: "Field" },
  { key: "field_preplans.manage_settings", label: "Manage preplan calculation settings", group: "Field" },
  { key: "incident_command.view", label: "View Incident Command Board", group: "Field" },
  { key: "incident_command.manage", label: "Operate Incident Command Board", group: "Field" },
  { key: "safety_inspections.view", label: "View safety inspections and reports", group: "Field" },
  { key: "safety_inspections.complete", label: "Complete and submit safety inspections", group: "Field" },
  { key: "safety_inspections.manage", label: "Edit safety inspection checklists and reopen records", group: "Field" },
  { key: "scheduling.view", label: "View scheduling", group: "Scheduling" },
  { key: "scheduling.manage", label: "Manage schedules and requests", group: "Scheduling" },
  { key: "scheduling.setup.manage", label: "Manage Schedule Setup (requires Manage schedules and requests)", group: "Scheduling", appOnly: true },
  { key: "payroll.view_own", label: "View own timesheet", group: "Payroll", required: true },
  { key: "payroll.manage", label: "Manage payroll, rates, and all timesheets", group: "Payroll" },
  { key: "employees.view", label: "View employee directory", group: "Personnel" },
  { key: "employees.manage", label: "Manage employee records", group: "Personnel" },
  { key: "disciplinary.manage", label: "Access disciplinary reports, editing, and history", group: "Personnel" },
  { key: "contacts.view", label: "View employee contacts", group: "Personnel" },
  { key: "documents.view", label: "View policies, duties, and box cards", group: "Documents" },
  { key: "policies.manage", label: "Add and edit policies", group: "Documents" },
  { key: "box_cards.manage", label: "Add and edit Box Cards", group: "Documents" },
  { key: "inventory.view", label: "View Inventory and Apparatus Checks", group: "Inventory & Apparatus Checks" },
  { key: "inventory.check", label: "Complete apparatus checks and inventory counts", group: "Inventory & Apparatus Checks" },
  { key: "inventory.repairs.manage", label: "Assign and update repair work", group: "Inventory & Apparatus Checks" },
  { key: "inventory.setup.manage", label: "Build inventory and apparatus check templates", group: "Inventory & Apparatus Checks" },
  { key: "settings.manage", label: "Manage department settings", group: "Settings" },
  // These grants gate portal tools and application handlers. They do not grant database or storage access.
  { key: "system_health.view", label: "View System Health & Backups (requires department settings access)", group: "Settings", appOnly: true },
  { key: "account_activity.view", label: "View Account Activity (requires System Health & Backups access)", group: "Settings", appOnly: true, individualOnly: true },
  { key: "cad_integration.manage", label: "Manage CIS CAD Integration (requires department settings access)", group: "Settings", appOnly: true },
  { key: "respond_devices.manage", label: "Manage Respond Device Modes (requires department settings access)", group: "Settings", appOnly: true },
  { key: "permissions.manage", label: "Manage permissions", group: "Settings" },
] as const;

export type PermissionKey = typeof permissionCatalog[number]["key"];

const allPermissions = permissionCatalog.map((permission) => permission.key);
const memberPermissions: PermissionKey[] = ["dashboard.view", "road_closures.view", "scheduling.view", "payroll.view_own", "documents.view", "field_preplans.view", "safety_inspections.view", "safety_inspections.complete", "inventory.view", "inventory.check"];
const firefighterPermissions: PermissionKey[] = [...memberPermissions, "daily_log.view", "daily_log.manage", "field_preplans.edit", "incident_command.view"];
const officerPermissions: PermissionKey[] = [...firefighterPermissions, "field_preplans.review", "field_preplans.verify_expiring", "employees.view", "contacts.view", "incident_command.manage", "safety_inspections.manage", "inventory.repairs.manage", "disciplinary.manage"];

export function defaultPermissionsForRank(rank: string, isAdmin = false): PermissionKey[] {
  const value = rank.trim().toLowerCase();
  if (isAdmin) return [...allPermissions];
  if (value.includes("chief")) return allPermissions.filter(key => !isIndividualOnlyPermission(key) && key !== "scheduling.setup.manage");
  if (value.includes("captain") || value.includes("lieutenant")) return [...officerPermissions, "command_center.view", "scheduling.manage"];
  if (value.includes("firefighter") || value === "ff") return [...firefighterPermissions];
  return [...memberPermissions];
}

export function isIndividualOnlyPermission(key: string): boolean {
  return permissionCatalog.some(item => item.key === key && "individualOnly" in item && item.individualOnly);
}

export function resolveEmployeePermissions(
  employee: { rank: string; isAdmin: number | boolean },
  rankRows: Array<{ permissionKey: string; allowed: number | boolean }>,
  overrides: Array<{ permissionKey: string; effect: string }>,
): PermissionKey[] {
  const defaults = new Set(defaultPermissionsForRank(employee.rank, Boolean(employee.isAdmin)));
  const saved = new Map(rankRows.map(row => [row.permissionKey, Boolean(row.allowed)]));
  const selected = new Set(permissionCatalog.filter(item => employee.isAdmin || isIndividualOnlyPermission(item.key) || !saved.has(item.key)
    ? defaults.has(item.key) : saved.get(item.key)).map(item => item.key));
  for (const override of overrides) {
    if (!permissionCatalog.some(item => item.key === override.permissionKey)) continue;
    if (override.effect === "allow") selected.add(override.permissionKey as PermissionKey);
    if (override.effect === "deny") selected.delete(override.permissionKey as PermissionKey);
  }
  selected.add("payroll.view_own");
  return [...selected];
}

import { portalPages, type PortalPage } from "./portal-navigation";
type NavItem = PortalPage;
type IconName = "home" | "log" | "box" | "users" | "phone" | "payroll" | "clock" | "rates" | "document" | "holiday" | "settings" | "search" | "bell" | "menu" | "close" | "filter" | "export" | "back" | "next" | "save" | "warning" | "chevron";

export const featuredNavItems: Array<{ page: NavItem; label: string; tone: string }> = [
  { page: "Dashboard", label: "Today", tone: "home" },
  { page: "Respond", label: "Response", tone: "respond" },
  { page: "Inventory", label: "Apparatus & checks", tone: "apparatus" },
  { page: "Scheduling", label: "Schedule", tone: "schedule" },
];
export const featuredNavPages = new Set<NavItem>(featuredNavItems.map((item) => item.page));
export type PortalToolItem = { label: string; page: NavItem };
export type PortalToolGroup = { label: string; icon: IconName; items: PortalToolItem[] };
export const adminNavGroups: PortalToolGroup[] = [
  { label: "Operations", icon: "log", items: [{ label: "Command Center", page: "Command Center" }, { label: "Live Operations Board", page: "Operations Board" }, { label: "Activity Timeline", page: "Activity Timeline" }, { label: "Task queue", page: "Task Queue" }, { label: "Daily Log", page: "Daily Log" }, { label: "Box Cards", page: "Box Cards" }] },
  { label: "Field", icon: "search", items: [{ label: "Respond", page: "Respond" }, { label: "Command Board", page: "Command Board" }, { label: "Preplans", page: "Field Preplans" }, { label: "Road Closures", page: "Road Closures" }, { label: "Safety Inspections", page: "Safety Inspections" }] },
  { label: "Scheduling", icon: "clock", items: [{ label: "Station Scheduler", page: "Scheduling" }] },
  { label: "Private pilots", icon: "document", items: [{ label: "NERIS Reporting · Private pilot", page: "NERIS Reporting" }, { label: "Training · Private pilot", page: "Training" }, { label: "Fire Inspections · Private pilot", page: "Fire Inspections" }] },
  { label: "Personnel", icon: "users", items: [{ label: "Employees", page: "Employees" }, { label: "Disciplinary reports", page: "Disciplinary Reports" }, { label: "Contacts", page: "Employee Contacts" }] },
  { label: "Payroll", icon: "payroll", items: [{ label: "Payroll", page: "Payroll" }, { label: "Work Detail", page: "Work Details" }, { label: "Timesheets", page: "Timesheets" }, { label: "Callback Reviews", page: "Callback Reviews" }, { label: "Rates", page: "Rates & Rules" }] },
  { label: "Documents", icon: "document", items: [{ label: "Policies", page: "Policies" }, { label: "Holiday Policy", page: "Holiday Policy" }, { label: "EMS", page: "EMS" }] },
  { label: "Station Duties", icon: "clock", items: [{ label: "Daily Duties", page: "Daily Duties" }, { label: "Apparatus & checks", page: "Inventory" }] },
  { label: "Administration", icon: "settings", items: [{ label: "System Health & Backups", page: "System Health" }, { label: "Important Phone Numbers", page: "Phone Numbers" }, { label: "Permissions", page: "Permissions" }, { label: "CIS CAD Integration", page: "CAD Integration" }, { label: "Respond Device Modes", page: "Respond Device Modes" }, { label: "Test as Member", page: "Test View" }] },
];

export function portalToolGroups(pages: readonly PortalPage[]): PortalToolGroup[] {
  const otherPages = pages.filter(page => page !== "My Account" && !featuredNavPages.has(page));
  const groups = adminNavGroups.map(group => ({
    ...group,
    items: group.items.filter(item => otherPages.includes(item.page)),
  })).filter(group => group.items.length > 0);
  const ungrouped = otherPages.filter(page => !groups.some(group => group.items.some(item => item.page === page)));
  if (ungrouped.length) {
    groups.unshift({ label: "Personal", icon: "users", items: ungrouped.map(page => ({ page, label: page })) });
  }
  return groups;
}
export const navPermission: Partial<Record<NavItem, string>> = { "NERIS Reporting": "neris.pilot", "Fire Inspections": "inspections.pilot", Training: "training.pilot", Dashboard: "dashboard.view", "Command Center": "command_center.view", "Operations Board": "operations_board.view", "Activity Timeline": "command_center.view", "Task Queue": "dashboard.view", Respond: "field_preplans.view", "Command Board": "incident_command.view", "Field Preplans": "field_preplans.view", "Road Closures": "road_closures.view", "Safety Inspections": "safety_inspections.view", Scheduling: "scheduling.view", Payroll: "payroll.manage", "Work Details": "scheduling.manage", "Daily Log": "daily_log.view", Timesheets: "payroll.manage", "Callback Reviews": "payroll.manage", "My Timesheet": "payroll.view_own", Employees: "employees.manage", "Disciplinary Reports": "disciplinary.manage", "Employee Contacts": "contacts.view", Policies: "documents.view", "Box Cards": "documents.view", "Holiday Policy": "documents.view", EMS: "documents.view", "Daily Duties": "documents.view", Inventory: "inventory.view", "Phone Numbers": "settings.manage", "Rates & Rules": "payroll.manage", "System Health": "system_health.view", Permissions: "permissions.manage", "CAD Integration": "cad_integration.manage", "Respond Device Modes": "respond_devices.manage", "Test View": "permissions.manage" };

export function portalNavigationForPermissions(permissions: readonly string[] | null, canTestMember = false) {
  if (!permissions?.length) return [];
  return portalPages.filter(item => {
    if (item === "My Account") return true;
    if (item === "Test View" && !canTestMember) return false;
    if (["System Health", "CAD Integration", "Respond Device Modes"].includes(item) && !permissions.includes("settings.manage")) return false;
    if (item === "Employees") return permissions.includes("employees.view") || permissions.includes("employees.manage");
    return Boolean(navPermission[item] && permissions.includes(navPermission[item]!));
  });
}

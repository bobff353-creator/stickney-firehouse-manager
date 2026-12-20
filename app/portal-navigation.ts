import { validQueueDate } from "./task-queue-model.ts";
export const portalPages = ["Dashboard", "Command Center", "Operations Board", "Activity Timeline", "Task Queue", "Respond", "Command Board", "Field Preplans", "Road Closures", "Safety Inspections", "Fire Inspections", "NERIS Reporting", "Training", "Scheduling", "Payroll", "Work Details", "Daily Log", "Timesheets", "Callback Reviews", "My Timesheet", "Employees", "Disciplinary Reports", "Employee Contacts", "Policies", "Box Cards", "Holiday Policy", "EMS", "Daily Duties", "Inventory", "Phone Numbers", "Rates & Rules", "System Health", "Permissions", "CAD Integration", "Respond Device Modes", "Test View", "My Account"] as const;
export type PortalPage = typeof portalPages[number];
export type PortalRecord = { preplan?: string; hydrant?: string; policy?: string; boxCard?: string; query?: string; adminTask?: string; incident?: string; equipment?: string; trainingRecord?: string; trainingTab?: string; inspectionRecord?: string; inspectionTab?: string; nerisRecord?: string; scheduleDate?: string };
export function portalParentPage(page: PortalPage, home: PortalPage, allowed: readonly PortalPage[]) {
  const parent = ({ Timesheets: "Payroll", "Callback Reviews": "Payroll", "Work Details": "Payroll", "Employee Contacts": "Employees" } as Partial<Record<PortalPage, PortalPage>>)[page];
  return parent && allowed.includes(parent) ? parent : home;
}
export function pageSlug(page: PortalPage) { return page.toLowerCase().replaceAll(" & ", "-").replaceAll(" ", "-"); }
export function portalPageFromSearch(search: string): PortalPage | null {
  const params = new URLSearchParams(search);
  if (params.get("display") === "tv") return "Operations Board";
  if (params.get("preplan") || params.get("hydrant")) return "Field Preplans";
  const slug = params.get("page")?.toLowerCase();
  if (slug === "today") return "Dashboard";
  if (slug === "monthly-safety-inspections") return "Safety Inspections";
  return portalPages.find(page => pageSlug(page) === slug) ?? null;
}
export function portalPageUrl(pathname: string, search: string, page: PortalPage, record?: PortalRecord) {
  const params = new URLSearchParams(search);
  params.set("page", pageSlug(page));
  params.set("display", "portal");
  for (const key of ["queueReturn", "queueView", "logDate", "logShift", "payrollPeriod", "preplan", "hydrant", "edit", "policy", "boxCard", "query", "adminTask", "trainingRecord", "trainingTab", "inspectionRecord", "inspectionTab", "inspectionProperty", "nerisRecord", "incident", "equipment", "scheduleDate", "preplanView"]) params.delete(key);
  if (page === "Command Board" && record?.incident) params.set("incident", record.incident);
  if (record?.adminTask) params.set("adminTask", record.adminTask);
  if(page==="Scheduling"&&record?.scheduleDate&&validQueueDate(record.scheduleDate))params.set("scheduleDate",record.scheduleDate);
  if (page === "Field Preplans") {
    if (record?.preplan) params.set("preplan", record.preplan);
    else if (record?.hydrant) params.set("hydrant", record.hydrant);
  }
  if (page === "Policies" && record?.policy) params.set("policy", record.policy);
  if (page === "Box Cards" && record?.boxCard) params.set("boxCard", record.boxCard);
  if(page==='Training'){if(record?.trainingRecord)params.set('trainingRecord',record.trainingRecord);if(record?.trainingTab)params.set('trainingTab',record.trainingTab);}
  if(page==='Fire Inspections'){if(record?.inspectionRecord)params.set('inspectionRecord',record.inspectionRecord);if(record?.inspectionTab)params.set('inspectionTab',record.inspectionTab);}
  if(page==='NERIS Reporting'&&record?.nerisRecord)params.set('nerisRecord',record.nerisRecord);
  if(page==='Inventory'&&record?.equipment)params.set('equipment',record.equipment);
  if (["Employees", "Employee Contacts", "Phone Numbers"].includes(page) && record?.query) params.set("query", record.query);
  return `${pathname}?${params.toString()}`;
}
export function portalPageLabel(page: PortalPage) {
  return ({ Dashboard: "Today", "Task Queue": "Department follow-ups", Respond: "Response", "Field Preplans": "Maps & Preplans", Scheduling: "Schedule", Inventory: "Apparatus & checks", "Operations Board": "Live Operations" } as Partial<Record<PortalPage,string>>)[page] ?? page;
}

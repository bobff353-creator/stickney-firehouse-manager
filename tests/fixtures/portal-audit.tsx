import React, { Component } from "react";
import { createRoot } from "react-dom/client";
import PayrollApp from "../../app/payroll-app";
import AuthGateway from "../../app/auth-gateway";
import ResetPasswordPage from "../../app/reset-password/page";
import AcceptInvitePage from "../../app/accept-invite/page";
import { emptyIncidentCommandState } from "../../app/incident-command-state";
import { defaultPermissionsForRank, permissionCatalog, resolveEmployeePermissions } from "../../app/permissions";

import "../../app/globals.css";
import "../../app/mobile-usability.css";
import "../../app/portal-usability.css";
import "../../app/admin-usability.css";
import "../../app/workflow-usability.css";
import "../../app/home-bento.css";
import "../../app/operations-bento.css";
import "../../app/respond-bento.css";
import "../../app/daily-log-bento.css";
import "../../app/scheduler-bento.css";
import "../../app/preplans/bento.css";
import "../../app/road-closures-bento.css";
import "../../app/remaining-bento.css";
import "../../app/portal-contrast.css";
import "../../app/payroll-administration.css";
import "../../app/portal-search.css";
import "../../app/connected-work.css";
import "../../app/daily-log-contrast.css";
import "../../app/operational-programs.css";
import "../../app/portal-layout.css";
import "../../app/readability.css";

// Actual client UI, fictional responses only. No credentials or production writes.
const params = new URLSearchParams(location.search);
if (!['localhost','127.0.0.1'].includes(location.hostname)) throw new Error('Fictional fixtures are local only');
if(params.has('preplan-location-audit')) {
  const gps=params.get('gps');
  Object.defineProperty(navigator,'geolocation',{configurable:true,value:gps==='missing'?undefined:{
    getCurrentPosition(success:PositionCallback,failure?:PositionErrorCallback) {
      if(gps==='success')success({coords:{latitude:41.825,longitude:-87.78}} as GeolocationPosition);
      else if(gps==='pending')Object.assign(window,{finishFixtureLocation:()=>success({coords:{latitude:41.825,longitude:-87.78}} as GeolocationPosition)});
      else failure?.({code:gps==='timeout'?3:1,message:'Fictional location unavailable'} as GeolocationPositionError);
    },
  }});
}
// Do not register the production offline worker in a fictional test browser.
delete Object.getPrototypeOf(navigator).serviceWorker;
const isAdmin = params.get("role") !== "member";
const allFailed = params.get("failure") === "all";
const now = new Date().toISOString();
const date = now.slice(0, 10);
const scale = { id: "firefighter", payScaleId: "firefighter", label: "Firefighter", regularRate: 20, overtimeRate: 30, holidayRate: 30 };
const employee = { ...scale, id: "fixture-member", name: "Preview, Member", rank: "Firefighter", active: 1, phone: "555-0100", email: "preview@example.invalid", employeeNumber: "FIXTURE", startDate: "2026-01-01" };
const employees = [employee, { ...employee, id: "fixture-officer", name: "Preview, Officer", rank: "Lieutenant" }];
if(params.has('readability')) {
  employees[0].name='Example-Montgomery, Alexandra Elizabeth';
  employees[1].name='Example-Richardson, Christopher Alexander';
  employees[0].phone='555-0100';
}
const viewer = { email: "preview@example.invalid", isAdmin, canManageEmployees: isAdmin, canManagePayroll: isAdmin, employeeId: employee.id, displayName: employee.name, name: employee.name, canComplete: true, canManage: isAdmin };
const payroll = { viewer, employees, period: { startDate: "2026-09-11", endDate: "2026-09-25", status: "draft" }, entries: [], payScales: [scale], rateHistory: [], settings: { overtimeThreshold: 40, actingOfficerPremium: 1, dpwMultiplier: 1 } };
const policies = [{ id: "fixture-policy-1", title: "Fictional first policy", policyNumber: "001", category: "Fixture", effectiveDate: date, body: "Fictional policy text. Not department guidance." }, { id: "fixture-policy-2", title: "Fictional second policy", policyNumber: "002", category: "Fixture", effectiveDate: date, body: "Second fictional policy selected correctly." }];
if(params.has('readability'))policies[0].title+=' — extended interdepartmental reference and review notes';
const cards = [{ id: "fixture-box", title: "Fictional response card", department: "Preview department", boxNumber: "DEMO", address: "Fictional area", accessNotes: "Not operational", details: "", layoutData: "" }];
let numbers = [{ id: "fixture-phone", category: "misc", name: "Fictional test contact", emergencyNumber: "", nonEmergencyNumber: "555-0199", notes: "Do not call — fixture", sortOrder: 0 }];
let failWrite = false;
let failRead = false;
let writes = 0;
let confirmationVersion=1,confirmedVersion=0;
let confirmationMessage={version:'00000000-0000-4000-8000-000000000001',title:'Fictional department notice',message:'This is a local test message, not department policy. Please confirm that you have read it before using regular tools.',enabled:params.has('confirmation')};
const confirmationStatus=()=>({required:confirmationMessage.enabled&&!isAdmin&&confirmedVersion!==confirmationVersion,version:confirmationMessage.version,exempt:isAdmin});
Object.assign(window,{confirmationAudit:{replaceMessage(){confirmationVersion++;confirmationMessage={...confirmationMessage,version:'00000000-0000-4000-8000-'+String(confirmationVersion).padStart(12,'0'),message:'Updated fictional message. Confirm this new version.'};window.dispatchEvent(new Event('firehouse:permissions-changed'));}}});
const unknown = new Set<string>();
const errors: string[] = [];
const accessRequests: string[] = [];
const startupRequests: string[] = [];
let accessOverrides: Record<string, Record<string, "allow" | "deny">> = params.has("search-audit") ? { [employee.id]: {"contacts.view":"allow"} } : {};
if (params.has("account-restricted")) accessOverrides[employee.id] = {"scheduling.view":"deny"};
let accessRevision = 1;
Object.assign(window, { portalAudit: { errors, unknown, requests: startupRequests, setFailWrite(value: boolean) { failWrite = value; }, setFailRead(value: boolean) { failRead = value; }, writes: () => writes } });
window.addEventListener("error", event => errors.push(event.message));
window.addEventListener("unhandledrejection", event => errors.push(String(event.reason)));
const accessEmployee = { ...employee, isAdmin: 0, loginLinked: true };
function accessPayload() {
  const memberPermissions = resolveEmployeePermissions(accessEmployee, [], Object.entries(accessOverrides[employee.id] ?? {}).map(([permissionKey,effect]) => ({permissionKey,effect})));
  return { confirmation:confirmationStatus(),catalog: permissionCatalog, viewerPermissions: isAdmin ? defaultPermissionsForRank("Firefighter",true) : memberPermissions, identity: "fictional:"+String(isAdmin), revision: String(accessRevision), ranks: ["Firefighter"], rankSettings: { Firefighter: defaultPermissionsForRank("Firefighter") }, overrides: accessOverrides, employees: [{ ...accessEmployee, effectivePermissions: memberPermissions }] };
}
Object.assign(window, { liveAccessAudit: { requests: accessRequests, errors, setGrant(effect?: "allow" | "deny") { accessOverrides = effect ? { [employee.id]: { "operations_board.view": effect } } : {}; accessRevision++; window.dispatchEvent(new Event("firehouse:permissions-changed")); } } });
const briefing = { date, staffingSource:"daily_log", fleet:[], fleetIssuesAvailable:true, checksDue:0, nextShift:null, asOf: now, currentShift: "morning", priorShift: "night", onDuty: [] as Array<{employeeId:string;name:string;rank:string;timeIn:string;timeOut:string;actingOfficer:boolean}>, newMembers: [], officerInCharge: null, staffing: { filled: 0, required: 4, complete: false }, equipmentIssues: [], approvals: { logs: 0, payroll: 0 }, previousShift: { officer: null, note: "Fictional handoff", calls: [] }, activeCalls: [], apparatus: [], roadClosures: [] };
const payloads: Record<string, unknown> = {
  "/api/my-account": { profile: params.has("account-unlinked") ? null : { name: employee.name, phone: employee.phone, email: employee.email, secondaryEmail: null, emergencyName: "Fictional emergency contact", emergencyRelationship: "Sibling", emergencyPhone: "555-0105", rank: employee.rank, employeeNumber: employee.employeeNumber, startDate: employee.startDate, employmentType: "Part-time" } },
  "/api/payroll": payroll,
  "/api/permissions": { viewerPermissions: null, catalog: [{ key: "dashboard.view", label: "Home", group: "General" }], ranks: ["Firefighter"], rankSettings: { Firefighter: ["dashboard.view"] }, overrides: {}, employees: employees.map(item => ({ ...item, isAdmin: 0, effectivePermissions: ["dashboard.view", "documents.view", "scheduling.view", "inventory.view"] })) },
  "/api/alerts": { alerts: [] },
  "/api/dashboard": briefing,
  "/api/live-operations": { dashboard: {ok:true,status:200,payload:briefing}, duties: {ok:true,status:200,payload:{currentDuty:null,dailyFleetChecks:[]}}, fleet: {ok:true,status:200,payload:{apparatus:[]}} },
  "/api/department-schedule": { items: [], upcomingShifts: [], assignments: [], shifts: [], employees: [], entries: [], slots: [] },
  "/api/command-center": { sources:{staffing:"ready",payroll:"ready",calls:"ready",equipment:"ready"},coverage:{earliest:date,latest:date},integrations:{cad:{state:"unavailable",credentialsConfigured:null,receipts:[],liveVerified:false},neris:{state:"unavailable"},ai:{state:"unavailable",note:"Fictional audit only"}}, daily: [], responseTypeDaily: [], callTiming: [], staffingDetails: [], payrollDetails: [], fiscalYear: { startDate: date, endDate: date, payToDate: 0 }, generatedAt: now },
  "/api/activity": { events: [] },
  "/api/daily-duties": { items: [], canEdit: isAdmin, current: null, requiredFleetChecks: [] },
  "/api/daily-log": { log: { shiftNotes: "", locked: 0, adminUnlocked: 0, updatedAt: now, saveVersion: 1 }, staffing: [], calls: [], approvals: [], recentNotes: [], addresses: [], canUnlock: isAdmin },
  "/api/work-details": { viewer, employees, officers: [employees[1]], approvers: [employees[1]], requests: [] },
  "/api/callbacks": { submissions: [], reviewers: [employees[1]], employees: [] },
  "/api/road-closures": { closures: [], canManage: isAdmin },
  "/api/maps-config": { apiKey: "" },
  "/api/field-preplans": { preplans: [], buildings: [], features: [], photos: [], canEdit: isAdmin },
  "/api/field-hydrants": { hydrants: [], canEdit: isAdmin },
  "/api/safety-inspections": { viewer, templates: [{ id: "fixture-template", slug: "fictional", title: "Fictional safety check", description: "Preview only", cadence: "monthly", category: "Safety", locationOptions: "[]", active: 1 }], templateItems: [], inspections: params.has("draft-audit") ? Array.from({ length: 6 }, (_, index) => ({
    id: "fixture-draft-" + index, templateId: "fixture-template", templateTitle: index === 1 ? "Fictional Public Works Monthly Fire Extinguisher Inspection" : "Fictional safety check",
    updatedAt: "2026-09-1" + index + "T10:00:00Z", inspectionDate: "2026-09-1" + index, inspectionLocation: "", inspectorName: "Test inspector", status: index === 5 ? "submitted" : "draft",
    totalItems: 80, passedItems: index, deficientItems: 0, notApplicableItems: 0, canEdit: index !== 2,
  })) : [], inspection: null, results: [], attachments: [] },
  "/api/respond": { departmentId: "fixture", activeCall: null, preplan: null, match: null, cadUpdates: [], apparatusFilter: null, generatedAt: now, recentCalls: [], boxCard: null, nearestHydrants: [], operational: null, photos: [], features: [], connection: { status: "connected", label: "Fictional connection", stale: false, lastUpdatedAt: now } },
  "/api/incident-command": { incident: null, preplan: null, personnel: employees, cadUnits: [], state: null, events: [], canManage: isAdmin, connection: { status: "connected", label: "Fictional connection", stale: false, lastUpdatedAt: now }, generatedAt: now },
  "/api/digital-twin": { apparatus: [] },
  "/api/system-health": { summary: { state: "attention", label: "Fictional audit — not a live health check", checkedAt: now }, checks: [] },
  "/api/suite-context": { viewer, department: { name: "Fictional fixture" }, apparatus: [] },
  "/api/chief-board": { items: [], canEdit: isAdmin },
  "/api/payroll-corrections": { requests: [], employees, canReview: isAdmin },
  "/api/station-scheduler": {
    today: date, viewer: { ...viewer, rank: "Firefighter", roles: ["FF/Attendant"] }, employees: employees.map(item => ({ ...item, roles: '["FF/Attendant"]' })), roles: ["FF/Attendant"], dayPositionRoles: ["FF/Attendant", "Extra member"], shiftTypes: [], shiftTypeRoles: [], entries: [], slots: [], standingAssignments: [], trades: [], claims: [], timeOff: [], timeOffDates: [], availability: [], reminderRules: [], otSettings: null, otTiming: { awardDaysOut: 7, completeByDaysOut: 2 }, distributionWeights: { seniorityWeight: 1, hoursWeight: 1, customWeight: 0, customLabel: "Other" }, otInterest: [], otOffers: [], awardBySlot: {}, otStandings: {}, notice: { openShifts: 0, overdueShifts: 0, pendingTrades: 0, pendingClaims: 0, pendingTimeOff: 0 }
  },
};
payloads["/api/logbook"] = payloads["/api/daily-log"];
if(params.has('readability')) {
  Object.assign(payloads['/api/logbook'] as object,{
    staffing:[{id:'readability-staff',employeeId:employee.id,shiftKey:'morning',timeIn:'06:00',timeOut:'12:00',actingOfficer:false}],
    calls:[{id:'readability-call',reportNumber:'FICTIONAL-2026-EXTENDED-REFERENCE',timeOut:'0900',timeIn:'0930',respondingUnits:'Preview Engine / Preview Ambulance',address:'Fictional demonstration location — not an operational address',callType:'EMS'}],
    fleetVerificationAvailable:true,incompleteFleetChecks:[],apparatusChecks:[],apparatusChecksAvailable:true,
    log:{shiftNotes:'Synthetic handoff note: retain all of this longer explanation when the layout wraps. No department records or notifications are involved.',locked:0,adminUnlocked:0,updatedAt:now,saveVersion:1,revisions:[]},
  });
  briefing.onDuty.push(...employees.map(person=>({employeeId:person.id,name:person.name,rank:person.rank,timeIn:'06:00',timeOut:'12:00',actingOfficer:false})));
}

const threePassKey = 'three-pass-fictional-records-v1';
let threePassRecords: Record<string, unknown> = {};
if (params.has('three-pass')) {
  try { threePassRecords = JSON.parse(sessionStorage.getItem(threePassKey) || '{}'); } catch { /* Start clean. */ }
  if (threePassRecords.payroll) Object.assign(payroll, threePassRecords.payroll);
  if (threePassRecords.logbook) payloads['/api/logbook'] = threePassRecords.logbook;
}
function persistThreePass() {
  sessionStorage.setItem(threePassKey, JSON.stringify({payroll,logbook:payloads['/api/logbook']}));
}
if (params.has("handoff-audit")) Object.assign(payloads["/api/logbook"] as object, {
  fleetVerificationAvailable:true, incompleteFleetChecks:[],
  approvals:[{shiftKey:"morning",signInAt:now,signInOfficerId:employees[1].id,signInOfficerName:employees[1].name}],
});
if (params.has("workflow-audit")) {
  Object.assign(briefing, { checksDue: 2, nextShift: {employeeId:employee.id, workDate:"2026-09-25", startTime:"06:00", endTime:"12:00", role:"FF/Attendant"}, equipmentIssues:[{item:"Fictional apparatus",status:"out_of_service",detail:"Preview only"}] });
  (payloads["/api/daily-log"] as {log:{updatedAt:string}}).log.updatedAt = "2026-09-17 15:04:06.89538+00";
}
if (params.has("shift-handoff-audit")) {
  Object.assign(briefing, {
    fleet: [{ id: "fixture-rig", name: "Fictional Engine", status: "in_service" }],
    previousShift: { officer: null, note: "Fictional handoff note", date, shift: "afternoon", recordedAt: now },
    unfinishedChecks: [{ id: "fixture-in-progress", apparatusId: "fixture-rig", type: "daily", startedAt: now }],
    openRepairs: [{ id: "fixture-open-repair", apparatusId: "fixture-rig", summary: "Fictional repair", status: "in_repair", openedAt: now }],
  });
}
if (params.has('seven-ux')) {
  const nextDay = new Date(`${date}T12:00:00Z`); nextDay.setUTCDate(nextDay.getUTCDate()+1);
  const day = nextDay.toISOString().slice(0,10);
  Object.assign(payloads['/api/station-scheduler'] as object, {
    shiftTypes:[{id:'fixture-type',name:'Fictional day crew',startTime:'06:00',endTime:'18:00',anchorDate:day,repeatEveryDays:1,color:'blue',active:1,sortOrder:0}],
    entries:[{id:'fixture-entry',entryDate:day,shiftTypeId:'fixture-type'}],
    slots:[{id:'fixture-own',entryId:'fixture-entry',entryDate:day,shiftTypeId:'fixture-type',role:'FF/Attendant',employeeId:employee.id,employeeName:employee.name,status:'filled',startTime:'06:00',endTime:'18:00',sortOrder:0,isExtra:0,hasTimeOverride:0}],
  });
}
if(params.has('reminders'))Object.assign(payloads['/api/station-scheduler'] as object,{pushConfigured:true,requestDeadlines:[],reminderRules:[['open_shift_blast','Open shift blasts'],['shift_request','Shift request updates'],['request_deadline','Response deadline reminders']].map(([type,label])=>({id:type,type,label,offsets:'["immediate","2 days before"]',enabled:1,pushEnabled:0,emailEnabled:1,textEnabled:0,target:''})),slots:[{id:'fixture-slot',entryId:'fixture-entry',entryDate:date,shiftTypeId:'fixture-type',role:'FF/Attendant',employeeId:null,status:'open',startTime:'23:00',endTime:'06:00',sortOrder:0,isExtra:0,hasTimeOverride:0}]});
if (params.has("preplan-capture")) {
  // Exercise a real focused editor with a full-width message, not just the list.
  payloads["/api/permissions"] = { ...(payloads["/api/permissions"] as object), viewerPermissions: defaultPermissionsForRank("Firefighter", isAdmin), identity: "fixture:preview@example.invalid", revision: "fixture-1" };
  payloads["/api/field-preplans"] = { preplans: [], canEdit: true, imports: [{ id: "fixture-import", businessName: "Fictional footprint test — not a department record", address: "Preview address, Stickney, Illinois 60402", sourceFile: "Preview only", sourceRow: 1, status: "pending", latitude: null, longitude: null, geocodeNote: "Manual placement fixture", linkedPreplanId: null }] };
  payloads["/api/field-hydrants"] = { canEdit: true, hydrants: [{ id: "fixture-hydrant", hydrantNumber: "PREVIEW ONLY", address: "Fictional water supply", latitude: 41.8189, longitude: -87.7734, serviceStatus: "in_service", manufacturer: "", model: "", portCount: 2, portSizes: [], notes: "Not operational", flushes: [], flowTests: [] }] };
  if(params.has('preplan-location-audit'))(payloads['/api/field-preplans'] as {imports:object[]}).imports.push({id:'fixture-located',businessName:'Fictional located building',address:'Preview located address, Stickney, Illinois 60402',sourceFile:'Preview only',sourceRow:2,status:'geocoded',latitude:41.825,longitude:-87.78,geocodeNote:'Fictional coordinates',linkedPreplanId:null});
}
if (params.has("preplan-large-directory")) {
  // Reproduce the full department's layout load without copying any real data.
  const count = Math.max(0, Math.min(500, Number(params.get("records") ?? 218)));
  payloads["/api/field-hydrants"] = { canEdit: true, hydrants: Array.from({length:count}, (_,index) => ({
    id: `fixture-water-${index + 1}`, hydrantNumber: `PREVIEW ${String(index + 1).padStart(3, "0")}`,
    address: `Fictional water supply ${index + 1} — not an operational location`,
    latitude: 41.8189 + (index % 10 - 4.5) * .0002,
    longitude: -87.7734 + (Math.floor(index / 10) - 10.5) * .0002,
    serviceStatus: "in_service", manufacturer: "", model: "", portCount: 2,
    portSizes: [], notes: "Preview only", flushes: [], flowTests: [],
  })) };
}
if (params.has("active-command")) {
  const state = emptyIncidentCommandState();
  state.units["PREVIEW ENGINE"] = { assignment: "Staging", status: "Staged", floor: "Level unknown", side: "", crewStrength: 4 };
  payloads["/api/incident-command"] = { ...(payloads["/api/incident-command"] as object), state, cadUnits: ["PREVIEW ENGINE"], incident: { incidentId: "fictional-incident", reportNumber: "PREVIEW ONLY", callType: "Fictional training fixture", address: "Not a real incident", city: "Preview", dispatchedAt: now, receivedAt: now, source: "Fictional audit" } };
}
// Fictional, browser-local preplan for save/reload/failure and responsive audits.
const previewPhoto='data:image/svg+xml,'+encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="1000" height="650"><rect width="1000" height="650" fill="#c9e4ef"/><rect y="460" width="1000" height="190" fill="#6d8a69"/><rect x="160" y="180" width="680" height="320" fill="#c0a28a"/><path d="M120 180L500 55L880 180Z" fill="#586575"/><rect x="460" y="320" width="100" height="180" fill="#30465b"/><rect x="240" y="260" width="120" height="100" fill="#9dc8dc"/><rect x="640" y="260" width="120" height="100" fill="#9dc8dc"/><text x="500" y="610" text-anchor="middle" fill="#fff" font-size="30">FICTIONAL PREVIEW - NOT OPERATIONAL</text></svg>');
const previewPlan={id:'fixture-preplan',businessName:'Fictional Training Building',address:'Preview address, Stickney, Illinois 60402',latitude:41.8189,longitude:-87.7734,aSideLatitude:null,aSideLongitude:null,footprint:[{lat:41.8188,lng:-87.7735},{lat:41.819,lng:-87.7735},{lat:41.819,lng:-87.7732},{lat:41.8188,lng:-87.7732}],contactInfo:'',construction:'Fictional construction notes',accessInfo:'Fictional access notes',alarmSystem:'Monitored alarm',knoxBox:'Exterior Knox Box',riser:'Wet',fdc:'Siamese / two-way',sprinklerSystem:'Wet',floorCount:1,footprintSquareFeet:9000,fireFlowCalculationArea:9000,constructionType:'III',occupancyFlowCategory:'other',sprinklerStandard:'nfpa13',suggestedFireFlowGpm:1500,suggestedFireFlowDuration:2,status:'Quick Preplan',updatedAt:now,updatedBy:'Preview only',features:[],photos:['A','B','C','D'].map(side=>({id:`fixture-photo-${side}`,side,filename:'fictional.svg',caption:`Fictional ${side} side`,url:previewPhoto,illustrations:[],illustrationVersion:0}))};
let preplanFixture=previewPlan;
let failPreplanReadback=false;
if(params.has('preplan-workflow')){
  try{preplanFixture=JSON.parse(sessionStorage.getItem('preplan-workflow-fixture')||'null')||previewPlan;}catch{/* Fresh fixture. */}
  payloads['/api/field-preplans']={preplans:[preplanFixture],imports:[],canEdit:isAdmin,canManageAttachments:isAdmin&&!params.has('no-photo-edit'),canDelete:isAdmin};
  payloads['/api/field-preplans/operational']={plan:{id:preplanFixture.id,publicationStatus:'published',businessName:preplanFixture.businessName,constructionProfile:{},occupancyProfile:{}},levels:[],spaces:[],alerts:[],hazmat:[],zones:[],annotations:[],assets:[],hoseLays:[],hydrants:[],apparatus:[],risks:[],reviews:[],revisions:[],permissions:Object.fromEntries(defaultPermissionsForRank('Chief',isAdmin).map(key=>[key,true]))};
}
const savePreplanFixture=()=>{sessionStorage.setItem('preplan-workflow-fixture',JSON.stringify(preplanFixture));(payloads['/api/field-preplans'] as {preplans:typeof previewPlan[]}).preplans=[preplanFixture];};
Object.assign(window,{preplanAudit:{reset(){sessionStorage.removeItem('preplan-workflow-fixture');},failReadback(){failPreplanReadback=true;},conflict(){preplanFixture.photos[0].illustrationVersion++;savePreplanFixture();},plan:()=>preplanFixture}});
if(params.has("alert-audit")) Object.assign(briefing,{equipmentIssues:JSON.parse(sessionStorage.getItem("demo-board")||"[]")});
const fixtureKeys: Array<{id:string;name:string;mode:string;agency:string;created:string}>=[];
let fixtureKeyRevision=0;
window.fetch = async (input, init) => {
  const url = new URL(String(input), location.origin);
  const method = init?.method ?? "GET";
  if(params.has("alert-audit") && method==="POST" && url.pathname==="/api/check-alerts/repair"){
    if(sessionStorage.getItem("demo-save-fail"))return Response.json({error:"Work order not confirmed. Retry with the same note."},{status:503});
    const body=JSON.parse(String(init?.body));
    const entries=JSON.parse(sessionStorage.getItem("demo-log")||"[]");
    const match=entries.find((row: {recheck:{row:string}})=>row.recheck.row===body.row);
    if(!match||!body.note?.trim())return Response.json({error:"Changed alert"},{status:409});
    const keep=(row:{recheck:{row:string}})=>row.recheck.row!==body.row;
    sessionStorage.setItem("demo-log",JSON.stringify(entries.filter(keep)));
    const remaining=JSON.parse(sessionStorage.getItem("demo-board")||"[]").filter(keep);
    sessionStorage.setItem("demo-board",JSON.stringify(remaining));
    Object.assign(briefing,{equipmentIssues:remaining});
    return Response.json({workOrderId:match.recheck.repair||"test-order",reused:!!match.recheck.repair});
  }
  if (url.pathname==="/api/check-alerts" && url.searchParams.get("view")==="signout") {
    if(params.has("alert-audit") && sessionStorage.getItem("demo-fail"))return Response.json({error:"Unavailable"},{status:503});
    return Response.json(params.has("alert-audit") ? JSON.parse(sessionStorage.getItem("demo-log")||"[]") : []);
  }
  if (url.pathname==='/api/cad/cis' && params.has('cad-key-check')) {
    const register={keys:fixtureKeys,revision:String(fixtureKeyRevision)};
    if (method==='GET') return Response.json({ register,secretConfigured:!!fixtureKeys.length,hostedSecret:false,liveVerified:false,settings:{revision:'demo',mode:'disabled',agencies:['DEMO'],units:[{agency:'DEMO',apparatus:'1204',external:'DEMO1'}]},fleet:[{name:'Example rig',unitNumber:'1204'}],receipts:[],acceptedCount:0,failedCount:0,webhookUrl:'https://fixture.invalid/api/cad/cis' });
    const body=JSON.parse(String(init?.body));
    if (body.name==='Failure') return Response.json({error:'Fictional failure'},{status:409});
    if(body.keyAction==='issue') fixtureKeys.push({id:'example',mode:body.mode,name:body.name,agency:body.agency,created:new Date().toISOString()});
    if(body.keyAction==='revoke')fixtureKeys.splice(0,1);
    return Response.json({ register:{keys:fixtureKeys,revision:String(++fixtureKeyRevision)},token:body.keyAction==='issue'?'preview-only':undefined,unlockCode:'example' });
  }
  startupRequests.push(method + ' ' + url.pathname + url.search);
  if (params.has('three-pass') && ['/api/payroll','/api/logbook'].includes(url.pathname)) {
    if (method === 'GET') {
      if (params.has('read-error')) return Response.json({error:'Fictional unavailable service. Retry safely.'},{status:503});
      if (url.pathname === '/api/payroll') {
        const start=url.searchParams.get('period') || payroll.period.startDate;
        const endDate=new Date(`${start}T12:00:00Z`);
        if(start.endsWith('-11')) endDate.setUTCDate(25); else endDate.setUTCMonth(endDate.getUTCMonth()+1,10);
        return Response.json({...payroll,viewer,employees:isAdmin?employees:[employee],period:{...payroll.period,startDate:start,endDate:endDate.toISOString().slice(0,10)}});
      }
      return Response.json(payloads['/api/logbook']);
    }
    if (!isAdmin) return Response.json({error:'Fictional permission denied'},{status:403});
    if(failWrite){failWrite=false;return Response.json({error:'Simulated save failure. No fictional records changed.'},{status:503});}
    const body=JSON.parse(String(init?.body||'{}')); writes++;
    if (url.pathname==='/api/logbook' && (body.action ?? 'save')==='save') {
      const previous=payloads['/api/logbook'] as {log:{saveVersion:number}};
      if(body.expectedVersion!==previous.log.saveVersion) return Response.json({error:'Fictional version conflict'},{status:409});
      payloads['/api/logbook']={...previous,staffing:body.staffing,calls:body.calls,log:{...previous.log,shiftNotes:body.shiftNotes,updatedAt:new Date().toISOString(),saveVersion:previous.log.saveVersion+1}};
      persistThreePass();return Response.json({ok:true,saveVersion:previous.log.saveVersion+1});
    }
    if (url.pathname==='/api/payroll') {
      if(body.action==='saveEntry') {
        const entries=payroll.entries as Array<{employeeId:string;workDate:string;category:string;hours:number}>;
        Object.assign(payroll,{entries:[...entries.filter(entry=>!(entry.employeeId===body.employeeId&&entry.workDate===body.workDate&&entry.category===body.category)),body]});
      } else if(body.action==='setPeriodStatus') payroll.period.status=body.status;
      else if(body.action==='saveRules') Object.assign(payroll,{settings:{overtimeThreshold:body.overtimeThreshold,actingOfficerPremium:1,dpwMultiplier:body.dpwMultiplier},payScales:body.payScales});
      else return Response.json({error:'Fictional mutation not supported'},{status:400});
      persistThreePass();return Response.json({ok:true});
    }
    return Response.json({error:'Fictional mutation not supported'},{status:400});
  }
  if(params.has('handoff-audit') && url.pathname==='/api/logbook' && method==='POST') {
    const body=JSON.parse(String(init?.body||'{}'));
    if(body.action!=='handoff')return Response.json({error:'Fixture permits only officer handoff.'},{status:409});
    if(failWrite){failWrite=false;throw new TypeError('Simulated disconnected approval. No record changed.');}
    const log=payloads[url.pathname] as {approvals:Array<Record<string,unknown>>};
    const approval=log.approvals.find(item=>item.shiftKey===body.shiftKey);
    if(!approval||body.mode!=='out'||!body.officerId||!body.fleetDutiesAcknowledged)return Response.json({error:'Incomplete fictional approval'},{status:400});
    Object.assign(approval,{signOutAt:new Date().toISOString(),signOutOfficerId:body.officerId});
    return Response.json({ok:true});
  }
  if (params.has('payroll-unavailable') && url.pathname === '/api/payroll') return Response.json({error:'Fictional payroll outage'}, {status:503});
  if(failPreplanReadback&&method==='GET'&&url.pathname==='/api/field-preplans'){failPreplanReadback=false;return Response.json({error:'Simulated saved-record reload failure'},{status:503});}
  if(params.has('seven-ux') && url.pathname==='/api/station-scheduler' && method==='POST') {
    writes++;
    if(failWrite){failWrite=false;return Response.json({error:'Simulated failed trade save. Nothing was posted.'},{status:503});}
    const body=JSON.parse(String(init?.body||'{}'));
    const scheduler=payloads[url.pathname] as {trades:object[];slots:Array<{id:string;role:string;entryDate:string}>};
    if(body.action!=='submitTrade')return Response.json({error:'Fixture blocks this mutation'},{status:409});
    const slot=scheduler.slots.find(slot=>slot.id===body.slotId);
    if(!slot)return Response.json({error:'Fixture shift missing'},{status:400});
    scheduler.trades.push({id:'fixture-posted-trade',slotId:slot.id,returnSlotId:null,role:slot.role,fromEmployeeId:employee.id,fromEmployeeName:employee.name,targetEmployeeId:null,acceptedByEmployeeId:null,note:body.note,status:'pending',entryDate:slot.entryDate,createdAt:now});
    return Response.json({ok:true,note:'Trade posted — waiting for member acceptance. Calendar unchanged until administrator approval.'});
  }
  if(params.has('preplan-workflow')&&method==='GET'&&url.pathname.endsWith('/illustrations')){
    const photo=preplanFixture.photos.find(photo=>url.pathname.includes(`/${photo.id}/`));
    return photo?Response.json({id:photo.id,caption:photo.caption,illustrations:photo.illustrations,illustrationVersion:photo.illustrationVersion}):Response.json({error:'Not found'},{status:404});
  }
  if(params.has('preplan-workflow')&&method==='PATCH'&&url.pathname.endsWith('/illustrations')){
    writes++;if(failWrite){failWrite=false;return Response.json({error:'Simulated failed save. Your edits remain here.'},{status:503});}
    const body=JSON.parse(String(init?.body)),photo=preplanFixture.photos.find(photo=>url.pathname.includes(`/${photo.id}/`));
    if(!photo)return Response.json({error:'Photo not found'},{status:404});
    if(photo.illustrationVersion!==body.version)return Response.json({error:'This photo was changed on another screen. Close and reopen it.'},{status:409});
    Object.assign(photo,{illustrations:body.illustrations,caption:body.caption,illustrationVersion:photo.illustrationVersion+1});savePreplanFixture();
    return Response.json({ok:true,version:photo.illustrationVersion,illustrations:photo.illustrations,caption:photo.caption});
  }
  if(params.has('preplan-workflow')&&method==='POST'&&url.pathname==='/api/field-preplans'){
    writes++;if(failWrite){failWrite=false;return Response.json({error:'Simulated failed building save. Your edits remain.'},{status:503});}
    const body=JSON.parse(String(init?.body));if(body.action==='savePreplan'){preplanFixture={...preplanFixture,...body,id:body.id||'fixture-created',latitude:body.location.lat,longitude:body.location.lng,updatedAt:new Date().toISOString()};savePreplanFixture();return Response.json({id:preplanFixture.id});}
    return Response.json({error:'Unsupported fixture action'},{status:409});
  }
  if(url.pathname==='/api/required-confirmation') {
    if(method==='GET')return Response.json(confirmationMessage);
    writes++;if(failWrite){failWrite=false;return Response.json({error:'Simulated failed save. Confirmation was not saved.'},{status:503});}
    const body=JSON.parse(String(init?.body||'{}'));
    if(body.version!==confirmationMessage.version)return Response.json({error:'Message changed. Reload it.'},{status:409});
    if(method==='POST'){confirmedVersion=confirmationVersion;return Response.json({ok:true});}
    confirmationVersion++;confirmationMessage={...body,version:'00000000-0000-4000-8000-'+String(confirmationVersion).padStart(12,'0')};return Response.json({ok:true,version:confirmationMessage.version});
  }
  if (url.pathname === '/api/permissions' && method === 'GET' && params.has('account-restricted')) return Response.json(accessPayload());
  if(url.pathname==='/api/permissions'&&method==='GET'&&!params.has('live-access'))return Response.json({...payloads[url.pathname] as object,viewerPermissions:[...defaultPermissionsForRank('Firefighter',isAdmin),...(params.has('visual-audit')&&isAdmin?['training.pilot','inspections.pilot','neris.pilot']:[])],identity:'fixture:preview@example.invalid',revision:'fixture-1',confirmation:confirmationStatus()});
  if(url.pathname==='/api/station-scheduler'&&method==='POST'&&params.has('reminders')){
    writes++;if(failWrite){failWrite=false;return Response.json({error:'Simulated failed reminder save. Your draft remains.'},{status:503});}
    const body=JSON.parse(String(init?.body||'{}'));const scheduler=payloads[url.pathname] as {reminderRules:Array<Record<string,unknown>>;requestDeadlines:Array<{id:string;deadline:string}>};
    if(body.action==='saveReminderRule'){const rule=scheduler.reminderRules.find(rule=>rule.id===body.id);if(rule)Object.assign(rule,{...body,offsets:JSON.stringify(body.offsets),enabled:Number(body.enabled),pushEnabled:Number(body.pushEnabled)});return Response.json({ok:true});}
    if(body.action==='saveRequestDeadline'){scheduler.requestDeadlines=[{id:body.slotId,deadline:body.deadline}];return Response.json({ok:true});}
  }
  if (params.has("live-access")) {
    accessRequests.push(url.pathname+url.search);
    if (url.pathname === "/api/permissions") {
      if (method === "PUT") {
        if (failWrite) { failWrite = false; return Response.json({error:"Simulated failed save"},{status:503}); }
        const body=JSON.parse(String(init?.body || "{}"));
        if (body.revision !== String(accessRevision)) return Response.json({error:"Stale fixture editor"},{status:409});
        accessOverrides={...accessOverrides,[body.employeeId]:body.overrides};accessRevision++;
        return Response.json({saved:true});
      }
      return Response.json(accessPayload());
    }
    if (url.pathname === "/api/board-feeds") return Response.json({feeds:[],checkedAt:now});
    if (url.searchParams.get("scope") === "live-operations" && !accessPayload().viewerPermissions.includes("operations_board.view")) return Response.json({error:"Individual board access required"},{status:403});
  }
  if (!["GET", "HEAD"].includes(method)) {
    writes++;
    if (failWrite) { failWrite = false; throw new Error("Simulated connection loss during save"); }
    const body = JSON.parse(String(init?.body || "{}"));
    if (url.pathname === "/api/payroll" && body.action === "saveEmployee") return Response.json({ id: body.id || "fixture-new" });
    if (url.pathname === "/api/payroll" && body.action === "setPeriodStatus") return Response.json({ ok: true });
    if (url.pathname === "/api/phone-numbers") {
      if (body.action === "delete") numbers = numbers.filter(item => item.id !== body.id);
      return Response.json({ ok: true });
    }
    if (url.pathname === "/api/resources") return Response.json({ ok: true });
    return Response.json({ error: "Fictional audit: writes blocked for this workflow." }, { status: 409 });
  }
  if (url.origin !== location.origin) return Response.json([]); // Block Supabase/third-party access too.
  if ((allFailed && !["/api/payroll", "/api/permissions", "/api/alerts"].includes(url.pathname)) || failRead) return Response.json({ error: "Simulated service unavailable" }, { status: 503 });
  if (url.pathname === "/api/resources") return Response.json({ canEdit: isAdmin, items: url.searchParams.get("type") === "policy" ? policies : cards });
  if (url.pathname === "/api/phone-numbers") return Response.json({ numbers, canEdit: isAdmin });
  if(params.has('search-audit') && url.pathname==='/api/employee-directory')return Response.json({employees});
  if(params.has('search-audit') && url.pathname==='/api/portal-search'){
    const q=(url.searchParams.get('q')||'').toLowerCase();
    if(q==='unavailable')return Response.json({error:'Fictional unavailable source'},{status:503});
    return Response.json({items:q.includes('air')?[{id:'equipment-fixture',type:'Equipment',title:'Preview SCBA',detail:'Serial XY2 · Preview only',page:'Inventory',record:{equipment:'fixture-equipment'}}]:q.includes('pershing')?[{id:'hydrant-fixture',type:'Hydrant',title:'17',detail:'Pershing Road · Preview only',page:'Field Preplans',record:{hydrant:'fixture-hydrant'}}]:q==='private'?[{id:'private-fixture',type:'Training',title:'Private training canary',detail:'Preview only',page:'Training',record:{trainingRecord:'fixture-private'}}]:[],unavailable:[],limited:q==='limited'?['Equipment']:[]});
  }
  if(params.has('visual-audit')) {
    if(url.pathname==='/api/training/report-views')return Response.json({views:[]});
    if(url.pathname==='/api/neris/desk')return Response.json({rows:[],hasOlderCalls:false,generatedAt:now,scope:'Fictional local audit'});
    if(url.pathname.startsWith('/api/training'))return Response.json({records:[],members:employees,attachments:[]});
    if(url.pathname==='/api/fire-inspections/team')return Response.json({identities:[],accessRollout:false});
    if(url.pathname.startsWith('/api/fire-inspections'))return Response.json({records:[],properties:[],attachments:[],codes:[],departmentId:'fixture',viewerEmail:'preview@example.invalid'});
    if(url.pathname.startsWith('/api/neris'))return Response.json({records:[],incidents:[],members:employees,apparatus:[],attachments:[],integration:{configured:false}});
    if(url.pathname==='/api/employee-directory')return Response.json({employees});
  }
  if (payloads[url.pathname]) return Response.json(payloads[url.pathname]);
  unknown.add(url.pathname);
  return Response.json({ error: "This service is intentionally unavailable in the fictional audit." }, { status: 503 });
};
class Boundary extends Component<{ children: React.ReactNode }, { error: string }> {
  state = { error: "" };
  componentDidCatch(error: Error, info: React.ErrorInfo) { errors.push(`${error.stack}\n${info.componentStack}`); }
  static getDerivedStateFromError(error: Error) { errors.push(error.message); return { error: error.message }; }
  render() { return this.state.error ? <p role="alert">AUDIT RENDER ERROR: {this.state.error}</p> : this.props.children; }
}
createRoot(document.getElementById("root")!).render(<Boundary><div style={{ padding: 6, background: "#ffecb5", color: "#12354a", textAlign: "center", fontSize: 13 }}>Fictional local audit · {isAdmin ? "Administrator" : "Member"} · No real records {params.has('workflow-audit')&&<button onClick={()=>{failWrite=true;}}>Fail next test save</button>}</div>{params.get("screen") === "sign-in" ? <AuthGateway /> : params.get("screen") === "reset-password" ? <ResetPasswordPage /> : params.get("screen") === "accept-invite" ? <AcceptInvitePage /> : <PayrollApp accountEmail="preview@example.invalid" onSignOut={() => { location.assign(new URL("./portal-audit.html", location.href).href); }} />}</Boundary>);

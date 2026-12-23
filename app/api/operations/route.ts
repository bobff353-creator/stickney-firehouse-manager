import { dailySetup, dailyTool, validToolResult } from "../../inventory-daily";
import {validEquipmentGroup} from "../../inventory-equipment-groups";
import {checkAlertProblem,drugSchema,drugModes,itemCheckFields,validDrugDate} from "../../inventory-drug-model";
import { savedVehicleReading, vehicleReading, vehicleReadingResult } from "../../inventory-vehicle-readings";
import { createInventorySupabaseClient } from "../../lib/supabase-server";
import { privatePacketResponse } from '../../lib/private-packet-response';
import { indexFirstBy, groupByKey } from '../../inventory-index';
import type { LiveCheckPacket } from '../../inventory-history';
import { airAssetInput, airSaveError } from "../../inventory-air-input";
import { serviceScheduleInput } from "../../inventory-service-schedule";
import { equipmentDueForCheck, weeklyRecurrenceInput } from "../../inventory-check-recurrence";
import {
  canMutateInventory,
  sameOriginInventoryRequest,
  sessionFailureResponse,
  verifyInventoryRequest,
} from "../../lib/inventory-session";

function clean(value: unknown, limit = 240) {
  return typeof value === "string" ? value.trim().slice(0, limit) : "";
}

function number(value: unknown, fallback = 0) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? Math.round(parsed) : fallback;
}

function stringList(value: unknown, allowed?: Set<string>, limit = 25) {
  if (!Array.isArray(value)) return [];
  return [...new Set(value
    .map((item) => clean(item, 160))
    .filter((item) => item && (!allowed || allowed.has(item))))]
    .slice(0, limit);
}

const checkTypes = new Set(["daily", "weekly", "inventory", "air_pack", "drug"]);
const issueCategories = new Set(["vehicle", "air_pack", "equipment"]);

function privateJson(value: unknown, status = 200) {
  return Response.json(value, {
    status,
    headers: { "Cache-Control": "private, no-store, max-age=0" },
  });
}

type KitPouch = { id: string; name: string };
function savedPouch(pouches: KitPouch[] | undefined, id: unknown) {
  return id == null || (typeof id === "string" && pouches?.some(p => p.id === id));
}
function supplyData(input: unknown, required: unknown) {
  if (!Array.isArray(input) || !input.length || input.length > 100 ||
      !Number.isSafeInteger(required) || Number(required)<1 || Number(required)>9999999) return null;
  const batches: { date: string; quantity: number }[] = [];
  for (const b of input) {
    if (!b || !Number.isSafeInteger(b.quantity) || b.quantity<0 || b.quantity>9999999 ||
        typeof b.date !== 'string' || (b.date && (!validDrugDate(b.date) || b.date.startsWith('0000')))) return null;
    batches.push({date:b.date,quantity:b.quantity});
  }
  return {item_type:'consumable', supply_batches:batches,
    expiration_date:batches.filter(b=>b.quantity>0 && b.date).map(b=>b.date).sort()[0] || null};
}

const pageSize = 1000;

async function collectPages<T>(
  fetchPage: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: unknown }>,
) {
  const data: T[] = [];
  for (let from = 0; ; from += pageSize) {
    const page = await fetchPage(from, from + pageSize - 1);
    if (page.error) return { data, error: page.error };
    const rows = page.data || [];
    data.push(...rows);
    if (rows.length < pageSize) return { data, error: null };
  }
}

export async function GET(request: Request) {
  const session = await verifyInventoryRequest(request);
  if (!session.ok) return sessionFailureResponse(session);
  try {
    const supabase = await createInventorySupabaseClient();
    const departmentId = session.context.department.id;
    const liveChecks = Promise.resolve(supabase.rpc('inventory_live_check_packet', { p_department: departmentId }))
      .then(result => {
        const packet = result.data as LiveCheckPacket | null;
        const valid = packet && Array.isArray(packet.checks) && Array.isArray(packet.checkItems) && Array.isArray(packet.scbaEntries);
        return { data: valid ? packet : null, error: result.error || (valid ? null : new Error('Current check data is unavailable.')) };
      });
    const [
      apparatusResult,
      fleetResult,
      compartmentsResult,
      equipmentResult,
      checksResult,
      checkItemsResult,
      exceptionsResult,
      workOrdersResult,
      workOrderDocumentsResult,
      inspectionSchedulesResult,
      stockItemsResult,
      stockLotsResult,
      supplyLocationsResult,
      restockRequestsResult,
      equipmentPhotosResult,
      locationChangesResult,
      scbaTemplatesResult,
      scbaEntriesResult,
    ] = await Promise.all([
      supabase
        .from("inventory_apparatus_profiles")
        .select("id,name,asset_type,weekly_due_day,rig_references,service_plans,manufacturer,model,year")
        .eq("department_id", departmentId)
        .order("name"),
      supabase
        .from("department_apparatus")
        .select("id,status,station,cad_unit_id,call_sign")
        .eq("department_id", departmentId),
      supabase
        .from("inventory_compartments")
        .select("id,apparatus_id,label,side,sort_order,created_at")
        .eq("department_id", departmentId)
        .order("sort_order"),
      collectPages((from, to) => supabase
        .from("inventory_equipment")
        .select("id,apparatus_id,compartment_id,name,manufacturer,model,model_year,serial_number,barcode,quantity_required,equipment_category,equipment_group,check_types,source_form,item_order,retired_at,item_type,parent_equipment_id,kit_pouches,kit_pouch_id,supply_batches,purchase_date,in_service_date,expiration_date,response_type,check_fields,check_alert,service_status,service_notes,retirement_reason,retired_by,updated_at,scba_asset_kind,asset_number,sku,hydro_test_date,hydro_due_date,scba_notes,scba_check_slot,last_serviced_date,service_interval_months,service_reminder_months,meter_template,meter_template_version,weekly_recurrence,weekly_engine_role,daily_setup,daily_meter_role,daily_first_out_only")
        .eq("department_id", departmentId)
        .order("item_order")
        .order("name")
        .order("id")
        .range(from, to)),
      liveChecks.then(result => ({ data: result.data?.checks || [], error: result.error })),
      liveChecks.then(result => ({ data: result.data?.checkItems || [], error: result.error })),
      collectPages((from, to) => supabase
        .from("inventory_readiness_exceptions")
        .select("id,apparatus_id,equipment_id,check_item_id,result,priority,notes,status,out_of_service,opened_by,opened_at,issue_categories,assigned_employee_ids,assigned_employee_names,evidence_photo_id,resolved_at,resolved_by,resolution_notes")
        .eq("department_id", departmentId)
        .neq("status", "resolved")
        .order("opened_at", { ascending: false }).order("id").range(from, to)),
      collectPages((from, to) => supabase
        .from("inventory_work_orders")
        .select("id,apparatus_id,equipment_id,status,priority,summary,details,assigned_to,opened_by,opened_at,due_at,closed_at,linked_exception_id,assigned_employee_ids,assigned_employee_names,repair_date,repair_cost,vendor,invoice_number,resolution_notes,closed_by,service_type,odometer,labor_hours,performed_by,parts_used,next_service_due_date,next_service_due_mileage,verification,crew_log")
        .eq("department_id", departmentId)
        .order("opened_at", { ascending: false }).order("id").range(from, to)),
      supabase
        .from("inventory_work_order_documents")
        .select("id,apparatus_id,work_order_id,document_type,original_filename,mime_type,byte_size,note,uploaded_by,uploaded_at")
        .eq("department_id", departmentId)
        .order("uploaded_at", { ascending: false }),
      supabase
        .from("inventory_inspection_schedules")
        .select("id,apparatus_id,check_type,day_of_week,start_time,end_time,active,feeds_daily_duties,feeds_operations_board,require_officer_signoff,updated_by,updated_at")
        .eq("department_id", departmentId)
        .order("day_of_week")
        .order("start_time"),
      collectPages((from, to) => supabase
        .from("inventory_stock_items")
        .select("id,name,sku,barcode,unit,par_level,reorder_point,expiration_tracked")
        .eq("department_id", departmentId)
        .order("name").order("id").range(from, to)),
      collectPages((from, to) => supabase
        .from("inventory_stock_lots")
        .select("id,stock_item_id,location_type,location_id,lot_number,expires_at,quantity_on_hand")
        .eq("department_id", departmentId).order("id").range(from, to)),
      new URL(request.url).searchParams.has("stockLocations") && canMutateInventory(session.context, "inventory.setup.manage")
        ? collectPages((from, to) => supabase.from("inventory_supply_locations").select("name")
            .eq("department_id", departmentId).order("name").order("id").range(from, to))
        : null,
      supabase
        .from("inventory_transactions")
        .select("id,stock_item_id,transaction_type,quantity,reason,performed_by,performed_at")
        .eq("department_id", departmentId)
        .in("transaction_type", ["restock_requested", "restock_approved", "restock_fulfilled"])
        .order("performed_at", { ascending: false }),
      supabase
        .from("inventory_photo_views")
        .select("id,equipment_id,captured_at")
        .eq("department_id", departmentId)
        .not("equipment_id", "is", null)
        .is("replaced_at", null)
        .order("captured_at", { ascending: false }),
      supabase
        .from("inventory_location_change_requests")
        .select("id,equipment_id,check_item_id,from_apparatus_id,from_compartment_id,proposed_apparatus_id,proposed_compartment_id,status,request_notes,requested_by_email,requested_at,reviewed_by_email,reviewed_at,review_notes")
        .eq("department_id", departmentId)
        .order("requested_at", { ascending: false })
        .limit(250),
      supabase
        .from("inventory_scba_templates")
        .select("id,apparatus_id,pack_positions,include_rit,spare_bottle_count,spare_bottle_labels,active,updated_by,updated_at")
        .eq("department_id", departmentId)
        .order("updated_at", { ascending: false }),
      liveChecks.then(result => ({ data: result.data?.scbaEntries || [], error: result.error })),
    ]);
    const firstError = [
      apparatusResult,
      fleetResult,
      compartmentsResult,
      equipmentResult,
      checksResult,
      checkItemsResult,
      exceptionsResult,
      workOrdersResult,
      workOrderDocumentsResult,
      inspectionSchedulesResult,
      stockItemsResult,
      stockLotsResult,
      restockRequestsResult,
      equipmentPhotosResult,
      locationChangesResult,
      scbaTemplatesResult,
      scbaEntriesResult,
    ].find((result) => result.error)?.error;
    if (firstError) throw firstError;

    const fleetById = new Map(
      (fleetResult.data || []).map((item) => [item.id, item]),
    );
    const apparatus = (apparatusResult.data || []).map((item) => ({
      ...item,
      status: fleetById.get(item.id)?.status || "not_recorded",
      station: fleetById.get(item.id)?.station || null,
      cad_unit_id:fleetById.get(item.id)?.cad_unit_id||"",call_sign:fleetById.get(item.id)?.call_sign||"",
    }));
    const engineRoles = apparatus.some(rig => rig.name === "1201") && apparatus.some(rig => rig.name === "1203")
      ? await supabase.from("inventory_engine_weekly_roles").select("first_out,revision").eq("department_id", departmentId).maybeSingle()
      : { data: null, error: null };
    if (engineRoles.error) throw engineRoles.error;
    const compartments = compartmentsResult.data || [];
    const compartmentById = new Map(compartments.map((item) => [item.id, item]));
    const photoByEquipment = indexFirstBy(equipmentPhotosResult.data || [], photo => photo.equipment_id);
    const allEquipment = (equipmentResult.data || []).map((item) => ({
      ...item,
      check_alert: session.context.grants?.includes("inventory.setup.manage") ? item.check_alert : undefined,
      compartment_label: compartmentById.get(item.compartment_id)?.label || "",
      photo_url: photoByEquipment.has(item.id)
        ? `/api/digital-twin/media/${photoByEquipment.get(item.id)?.id}`
        : null,
    }));
    const equipment = allEquipment.filter((item) => !item.retired_at);
    const retiredEquipment = allEquipment.filter((item) => Boolean(item.retired_at));
    const equipmentById = new Map(allEquipment.map((item) => [item.id, item]));
    const apparatusById = new Map(apparatus.map((item) => [item.id, item]));
    const checks = (checksResult.data || []).map((check) => ({
      ...check,
      apparatus_name: apparatusById.get(check.apparatus_id)?.name || "",
      apparatus_status: apparatusById.get(check.apparatus_id)?.status || "not_recorded",
    }));
    const checkItems = (checkItemsResult.data || []).map((item) => {
      const equipmentItem = equipmentById.get(item.equipment_id);
      return {
        ...item,
        equipment_name: drugSchema(item.drug_schema)?.title || equipmentItem?.name || "",
        compartment_label: drugSchema(item.drug_schema)?.location || equipmentItem?.compartment_label || "",
        quantity_required: equipmentItem?.quantity_required || 1,
        source_form: equipmentItem?.source_form || null,
        response_type: equipmentItem?.response_type || "pass_fail",
        expiration_date: equipmentItem?.expiration_date || null,
        service_status: equipmentItem?.service_status || "in_service",
      };
    });
    const exceptions = (exceptionsResult.data || []).map((item) => ({
      ...item,
      apparatus_name: apparatusById.get(item.apparatus_id)?.name || "",
      apparatus_status: apparatusById.get(item.apparatus_id)?.status || "not_recorded",
      equipment_name: equipmentById.get(item.equipment_id)?.name || "",
    }));
    const workOrders = (workOrdersResult.data || []).map((item) => ({
      ...item,
      apparatus_name: apparatusById.get(item.apparatus_id)?.name || "",
      apparatus_status: apparatusById.get(item.apparatus_id)?.status || "not_recorded",
      equipment_name: equipmentById.get(item.equipment_id)?.name || "",
    }));
    const workOrderDocuments = (workOrderDocumentsResult.data || []).map((item) => ({
      ...item,
      url: `/api/operations/documents/${item.id}`,
    }));
    const inspectionSchedules = (inspectionSchedulesResult.data || []).map((item) => ({
      ...item,
      apparatus_name: apparatusById.get(item.apparatus_id)?.name || "Unknown apparatus",
    }));
    const lots = stockLotsResult.data || [];
    const lotsByStock = groupByKey(lots, lot => lot.stock_item_id);
    const stockItemById = indexFirstBy(stockItemsResult.data || [], item => item.id);
    const stock = (stockItemsResult.data || []).flatMap((item) => {
      const itemLots = lotsByStock.get(item.id) || [];
      return itemLots.length
        ? itemLots.map((lot) => ({
          ...item,
          lot_id: lot.id,
          location_type: lot.location_type,
          location_id: lot.location_id,
          lot_number: lot.lot_number,
          expires_at: lot.expires_at,
          quantity_on_hand: lot.quantity_on_hand,
        }))
        : [{
          ...item,
          lot_id: null,
          location_type: null,
          location_id: null,
          lot_number: null,
          expires_at: null,
          quantity_on_hand: 0,
        }];
    });
    const restockRequests = (restockRequestsResult.data || []).map((request) => ({
      ...request,
      stock_item_name: stockItemById.get(request.stock_item_id)?.name || "Supply",
      unit: stockItemById.get(request.stock_item_id)?.unit || "units",
    }));
    const locationChanges = (locationChangesResult.data || []).map((request) => ({
      ...request,
      equipment_name: equipmentById.get(request.equipment_id)?.name || "Equipment",
      from_apparatus_name: apparatusById.get(request.from_apparatus_id)?.name || "Unknown apparatus",
      from_compartment_label: compartmentById.get(request.from_compartment_id)?.label || "Unknown location",
      proposed_apparatus_name: apparatusById.get(request.proposed_apparatus_id)?.name || "Unknown apparatus",
      proposed_compartment_label: compartmentById.get(request.proposed_compartment_id)?.label || "Unknown location",
    }));
    return privatePacketResponse(request, {
      configured: true,
      apparatus,
      engineRoles: engineRoles.data,
      compartments,
      equipment,
      retiredEquipment,
      checks,
      checkItems,
      exceptions,
      workOrders,
      workOrderDocuments,
      inspectionSchedules,
      stock,
      ...(supplyLocationsResult && { supplyLocations: supplyLocationsResult.error ? null : supplyLocationsResult.data.map(row => row.name) }),
      restockRequests,
      locationChanges,
      scbaTemplates: scbaTemplatesResult.data || [],
      scbaEntries: scbaEntriesResult.data || [],
      viewer: {
        email: session.context.user.email,
        scope: departmentId+":"+session.context.user.id,
        role: session.context.role,
      },
    });
  } catch {
    return privateJson(
      { configured: false, error: "Operational inventory records are unavailable." },
      503,
    );
  }
}

export async function POST(request: Request) {
  const session = await verifyInventoryRequest(request);
  if (!session.ok) return sessionFailureResponse(session);
  if (!sameOriginInventoryRequest(request)) {
    return privateJson(
      { error: "The Inventory change could not be verified." },
      403,
    );
  }
  try {
    const body = await request.json() as Record<string, unknown>;
    const action = clean(body.action, 60);
    const requiredPermission = ["start_check", "record_check_item", "record_scba_entry", "bulk_record_check_items", "complete_check", "adjust_stock", "request_restock", "request_location_change", "report_problem"].includes(action)
      ? "inventory.check" as const
      : ["create_notice", "create_work_order", "close_work_order", "update_work_order_status", "set_equipment_status", "log_air_maintenance"].includes(action)
        ? "inventory.repairs.manage" as const
        : "inventory.setup.manage" as const;
    if (!canMutateInventory(session.context, requiredPermission)) {
      return privateJson({ error: "Your Inventory permission does not allow this change." }, 403);
    }
    const departmentId = session.context.department.id;
    if (["create_equipment","update_equipment"].includes(action)&&body.modelYear!=null&&body.modelYear!==""&&(!/^\d{4}$/.test(String(body.modelYear))||Number(body.modelYear)<1900||Number(body.modelYear)>2100)) return privateJson({error:"Choose a model year between 1900 and 2100."},400);
    const actorId = session.context.user.id;
    const actor = session.context.user.email;
    const supabase = await createInventorySupabaseClient();

    if (action === "report_problem") {
      const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
      const requestId = clean(body.operationId, 80).toLowerCase();
      const apparatusId = clean(body.apparatusId, 80);
      const equipmentId = clean(body.equipmentId, 80);
      const stockItemId = clean(body.stockItemId, 80);
      const notes = typeof body.notes === "string" ? body.notes.trim() : "";
      const priority = clean(body.priority, 20);
      if (!uuid.test(requestId) || !uuid.test(apparatusId) || (equipmentId && !uuid.test(equipmentId))
        || (stockItemId && !uuid.test(stockItemId)) || (equipmentId && stockItemId)
        || !["routine", "medium", "high", "critical"].includes(priority) || !notes || notes.length > 1000) {
        return privateJson({ error: "Choose a rig, the item if applicable, a priority, and problem details." }, 400);
      }
      const { data, error } = await supabase.rpc("inventory_report_problem", {
        p_department_id: departmentId, p_request_id: requestId, p_apparatus_id: apparatusId,
        p_equipment_id: equipmentId || null, p_stock_item_id: stockItemId || null, p_priority: priority, p_notes: notes,
      });
      if (error) {
        const status = error.code === "42501" ? 403 : error.code === "P0002" ? 404 : error.code === "40001" ? 409 : error.code === "22023" ? 400 : 503;
        return privateJson({ error: status === 503 ? "The report save wasn’t confirmed. Retry with these same details." : error.message }, status);
      }
      if (data?.requestId !== requestId || !uuid.test(data?.workOrderId || "")) {
        return privateJson({ error: "The work order wasn’t confirmed. Retry with these same details." }, 503);
      }
      return privateJson(data, data.replayed ? 200 : 201);
    }

    if (action === "set_first_out") {
      if (!["1201", "1203"].includes(String(body.firstOut)) || typeof body.revision !== "number" || !Number.isSafeInteger(body.revision) || body.revision < 0) {
        return privateJson({ error: "Choose Engine 1201 or Engine 1203 and refresh before saving." }, 400);
      }
      const { data, error } = await supabase.rpc("inventory_set_first_out", {
        p_department: departmentId, p_first_out: body.firstOut, p_revision: body.revision,
      });
      if (error?.code === "42501") return privateJson({ error: "Inventory setup permission required." }, 403);
      if (error?.code === "P0001") return privateJson({ error: error.message }, 409);
      if (error) throw error;
      if (data?.first_out !== body.firstOut) return privateJson({ error: "The switch was not confirmed. Refresh to see both engines." }, 503);
      return privateJson({ firstOut: data.first_out, revision: data.revision });
    }

    if (action === "create_supply_location") {
      const name = typeof body.name === "string" ? body.name.trim().replace(/\s+/g, " ") : "";
      if (!name || name.length > 120 || name.toLowerCase() === "all") {
        return privateJson({ error: "Enter a location name up to 120 characters. All is reserved for the filter." }, 400);
      }
      const { data, error } = await supabase.from("inventory_supply_locations")
        .insert({ department_id: departmentId, name }).select("id,name").single();
      if (error?.code === "23505") {
        const existing = await supabase.from("inventory_supply_locations").select("id,name")
          .eq("department_id", departmentId).eq("name", name).maybeSingle();
        if (existing.data) return privateJson({ location: existing.data });
        return privateJson({ error: "This location already exists. Refresh and select the saved location." }, 409);
      }
      if (error) throw error;
      return privateJson({ location: data }, 201);
    }

    if (["adjust_stock", "create_notice", "create_work_order", "close_work_order", "update_work_order_status", "create_stock_item", "request_restock", "approve_restock", "fulfill_restock", "create_stock_lot"].includes(action)) {
      const requestId = clean(body.operationId, 80);
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(requestId)) return privateJson({ error: "Refresh this form to obtain a valid save reference." }, 400);
      const { action: ignoredAction, operationId: ignoredId, ...input } = body;
      void ignoredAction; void ignoredId;
      if (action === "create_notice" || action === "create_work_order") {
        input.assignedEmployeeIds = stringList(input.assignedEmployeeIds);
        input.assignedEmployeeNames = stringList(input.assignedEmployeeNames);
        if (action === "create_notice") input.issueCategories = stringList(input.issueCategories, issueCategories, 3);
      }
      const { data, error } = await supabase.rpc("inventory_apply_operation", {
        p_department_id: departmentId, p_request_id: requestId, p_action: action, p_input: input,
      });
      if (error) {
        const status = error.code === "42501" ? 403 : error.code === "P0002" ? 404 : error.code === "40001" ? 409 : ["22023", "22P02", "22003", "22007", "22008"].includes(error.code) ? 400 : 503;
        return privateJson({ error: status === 503 ? "Save confirmation was not received. Retry these same details to verify the original save." : error.message }, status);
      }
      if (!data?.requestId) return privateJson({ error: "The operation receipt could not be confirmed. Retry these same details." }, 503);
      return privateJson(data, action.startsWith("create_") ? 201 : 200);
    }

    if (action === "register_1204_air") {
      const { data, error } = await supabase.rpc("inventory_register_1204_air", {
        p_department: departmentId, p_apparatus: clean(body.apparatusId, 80), p_version: clean(body.version, 80),
      });
      if (error) { const failure = airSaveError(error); return privateJson({ error: failure.error }, failure.status); }
      if (data?.registered !== 16 || data?.removedFromCount !== 11) return privateJson({ error: "Registration was not confirmed. Refresh before retrying." }, 503);
      return privateJson(data);
    }

    if (action === "update_air_alert") {
      const problem=checkAlertProblem(body.checkAlert,"psi");
      if(problem||!body.expectedUpdatedAt)return privateJson({error:problem||"Reload the current air equipment record."},400);
      const {data:saved,error}=await supabase.from("inventory_equipment")
        .update({check_alert:body.checkAlert,updated_at:new Date().toISOString()})
        .eq("department_id",departmentId).eq("id",clean(body.equipmentId,80))
        .in("scba_asset_kind",["pack","bottle"]).is("retired_at",null)
        .eq("updated_at",clean(body.expectedUpdatedAt,80)).select("id").maybeSingle();
      if(error)throw error;
      if(!saved)return privateJson({error:"Air equipment changed. Reload and review the current settings."},409);
      return privateJson({equipment:saved});
    }

    if (action === "save_air_asset") {
      let asset;
      try { asset = airAssetInput(body.asset); }
      catch (error) { return privateJson({ error: error instanceof Error ? error.message : "Review the asset details." }, 400); }
      const { data, error } = await supabase.rpc("inventory_save_air_asset", {
        p_department: departmentId, p_id: clean(body.id, 80),
        p_expected_updated_at: clean(body.expectedUpdatedAt, 80) || null, p_asset: asset,
      });
      if (error) { const failure = airSaveError(error); return privateJson({ error: failure.error }, failure.status); }
      if (!data?.id) return privateJson({ error: "The asset save could not be confirmed." }, 503);
      return privateJson(data);
    }

    if (action === "log_air_maintenance") {
      const record = {
        summary: clean(body.summary), resolution_notes: clean(body.resolutionNotes, 1000),
        repair_date: clean(body.repairDate, 10), repair_cost: clean(body.repairCost, 20) || null,
        vendor: clean(body.vendor), invoice_number: clean(body.invoiceNumber, 120),
        performed_by: clean(body.performedBy), next_service_due_date: clean(body.nextServiceDueDate, 10) || null,
      };
      if (record.repair_cost !== null && (!Number.isFinite(Number(record.repair_cost)) || Number(record.repair_cost) < 0)) return privateJson({ error: "Enter a nonnegative cost or leave it blank." }, 400);
      const { data, error } = await supabase.rpc("inventory_log_air_maintenance", {
        p_department: departmentId, p_equipment: clean(body.equipmentId, 80), p_id: clean(body.id, 80), p_record: record,
      });
      if (error) { const failure = airSaveError(error); return privateJson({ error: failure.error }, failure.status); }
      if (!data?.id) return privateJson({ error: "The maintenance save could not be confirmed." }, 503);
      return privateJson(data);
    }

    if (action === "save_inspection_schedule") {
      const id = clean(body.id, 80);
      const apparatusId = clean(body.apparatusId, 80);
      const checkType = clean(body.checkType, 40);
      const dayOfWeek = number(body.dayOfWeek, -1);
      const startTime = clean(body.startTime, 8);
      const endTime = clean(body.endTime, 8);
      if (!apparatusId || !checkTypes.has(checkType) || dayOfWeek < 0 || dayOfWeek > 6 || !/^\d{2}:\d{2}$/.test(startTime) || !/^\d{2}:\d{2}$/.test(endTime) || endTime <= startTime) {
        return privateJson({ error: "Choose an apparatus, inspection type, weekday, and a valid start/end time window." }, 400);
      }
      const { data: apparatus } = await supabase.from("inventory_apparatus_profiles").select("id").eq("department_id", departmentId).eq("id", apparatusId).maybeSingle();
      if (!apparatus) return privateJson({ error: "The selected apparatus was not found." }, 404);
      const row = {
        department_id: departmentId,
        apparatus_id: apparatusId,
        check_type: checkType,
        day_of_week: dayOfWeek,
        start_time: startTime,
        end_time: endTime,
        active: body.active !== false,
        feeds_daily_duties: body.feedsDailyDuties !== false,
        feeds_operations_board: body.feedsOperationsBoard !== false,
        require_officer_signoff: body.requireOfficerSignoff !== false,
        updated_by: actor,
        updated_at: new Date().toISOString(),
      };
      const query = id
        ? supabase.from("inventory_inspection_schedules").update(row).eq("department_id", departmentId).eq("id", id).select("id").maybeSingle()
        : supabase.from("inventory_inspection_schedules").upsert({ id: crypto.randomUUID(), ...row, created_by: actor }, { onConflict: "department_id,apparatus_id,check_type,day_of_week" }).select("id").maybeSingle();
      const { data, error } = await query;
      if (error) throw error;
      if (!data?.id) return privateJson({ error: "This schedule could not be saved. Refresh and try again." }, 409);
      return privateJson({ scheduleId: data?.id });
    }

    if (action === "delete_inspection_schedule") {
      const id = clean(body.id, 80);
      const { error } = await supabase.from("inventory_inspection_schedules").delete().eq("department_id", departmentId).eq("id", id);
      if (error) throw error;
      return privateJson({ deleted: id });
    }

    if (action === "save_scba_template") {
      const apparatusId = clean(body.apparatusId, 80);
      const packPositions = stringList(body.packPositions, undefined, 12)
        .map((position) => position.slice(0, 80));
      const spareBottleCount = number(body.spareBottleCount, -1);
      const includeRit = body.includeRit !== false;
      if (!apparatusId || spareBottleCount < 0 || spareBottleCount > 20 || (!packPositions.length && !includeRit && spareBottleCount === 0)) {
        return privateJson({ error: "Choose an eligible apparatus and keep at least one SCBA pack, RIT bag, or spare bottle on the checklist." }, 400);
      }
      const { data: apparatus } = await supabase
        .from("inventory_apparatus_profiles")
        .select("id,name,asset_type")
        .eq("department_id", departmentId)
        .eq("id", apparatusId)
        .maybeSingle();
      const excluded = !apparatus
        || clean(apparatus.name, 80).toLowerCase() === "1211"
        || clean(apparatus.name, 80).toLowerCase().includes("utv")
        || clean(apparatus.asset_type, 80).toLowerCase() === "utv";
      if (excluded) return privateJson({ error: "Weekly SCBA templates are not assigned to the UTV or 1211." }, 400);
      const { data: existing } = await supabase
        .from("inventory_scba_templates")
        .select("id")
        .eq("department_id", departmentId)
        .eq("apparatus_id", apparatusId)
        .maybeSingle();
      const changes = {
        pack_positions: packPositions,
        include_rit: includeRit,
        spare_bottle_count: spareBottleCount,
        active: true,
        updated_by: actor,
        updated_at: new Date().toISOString(),
      };
      const query = existing
        ? supabase.from("inventory_scba_templates").update(changes).eq("department_id", departmentId).eq("id", existing.id).select("id").single()
        : supabase.from("inventory_scba_templates").insert({ id: crypto.randomUUID(), department_id: departmentId, apparatus_id: apparatusId, created_by: actor, ...changes }).select("id").single();
      const { data: template, error } = await query;
      if (error) throw error;
      return privateJson({ templateId: template.id });
    }

    if (action === "request_location_change") {
      const checkItemId = clean(body.checkItemId, 80);
      const proposedApparatusId = clean(body.proposedApparatusId, 80);
      const proposedCompartmentId = clean(body.proposedCompartmentId, 80);
      const [{ data: checkItem }, { data: proposedCompartment }] = await Promise.all([
        supabase
          .from("inventory_check_items")
          .select("id,equipment_id,check_id")
          .eq("department_id", departmentId)
          .eq("id", checkItemId)
          .maybeSingle(),
        supabase
          .from("inventory_compartments")
          .select("id,apparatus_id")
          .eq("department_id", departmentId)
          .eq("apparatus_id", proposedApparatusId)
          .eq("id", proposedCompartmentId)
          .maybeSingle(),
      ]);
      if (!checkItem || !proposedCompartment) {
        return privateJson({ error: "Choose an active Inventory item and a saved destination compartment." }, 400);
      }
      const [{ data: check }, { data: equipment }] = await Promise.all([
        supabase
          .from("inventory_checks")
          .select("id")
          .eq("department_id", departmentId)
          .eq("id", checkItem.check_id)
          .eq("check_type", "inventory")
          .eq("status", "in_progress")
          .maybeSingle(),
        supabase
          .from("inventory_equipment")
          .select("id,apparatus_id,compartment_id")
          .eq("department_id", departmentId)
          .eq("id", checkItem.equipment_id)
          .is("retired_at", null)
          .maybeSingle(),
      ]);
      if (!check || !equipment) {
        return privateJson({ error: "That equipment record is no longer available." }, 404);
      }
      if (equipment.apparatus_id === proposedApparatusId && equipment.compartment_id === proposedCompartmentId) {
        return privateJson({ error: "Choose a different apparatus or compartment for this location request." }, 400);
      }
      const requestRecord = {
        id: crypto.randomUUID(),
        department_id: departmentId,
        equipment_id: equipment.id,
        check_item_id: checkItem.id,
        from_apparatus_id: equipment.apparatus_id,
        from_compartment_id: equipment.compartment_id,
        proposed_apparatus_id: proposedApparatusId,
        proposed_compartment_id: proposedCompartmentId,
        status: "pending",
        request_notes: clean(body.requestNotes, 500) || null,
        requested_by: actorId,
        requested_by_email: actor,
      };
      const { data: locationRequest, error: requestError } = await supabase
        .from("inventory_location_change_requests")
        .insert(requestRecord)
        .select("id,equipment_id,check_item_id,from_apparatus_id,from_compartment_id,proposed_apparatus_id,proposed_compartment_id,status,request_notes,requested_by_email,requested_at")
        .single();
      if (requestError?.code === "23505") {
        return privateJson({ error: "This equipment already has a location change waiting for administrator review." }, 409);
      }
      if (requestError) throw requestError;
      return privateJson({ locationRequest }, 201);
    }

    if (action === "review_location_change") {
      const requestId = clean(body.requestId, 80);
      const decision = clean(body.decision, 20);
      if (!requestId || !["approved", "denied"].includes(decision)) {
        return privateJson({ error: "Choose Approve or Deny for a pending location request." }, 400);
      }
      const { data: locationRequest, error: reviewError } = await supabase
        .from("inventory_location_change_requests")
        .update({
          status: decision,
          reviewed_by_email: actor,
          review_notes: clean(body.reviewNotes, 500) || null,
        })
        .eq("department_id", departmentId)
        .eq("id", requestId)
        .eq("status", "pending")
        .select("id,equipment_id,status,reviewed_by_email,reviewed_at,review_notes")
        .single();
      if (reviewError?.code === "PGRST116") {
        return privateJson({ error: "This location request is no longer pending." }, 409);
      }
      if (reviewError) throw reviewError;
      return privateJson({ locationRequest });
    }

    if (action === "kit_pouch") {
      const {data:kit,error} = await supabase.from("inventory_equipment").select("id,item_type,kit_pouches,updated_at")
        .eq("department_id",departmentId).eq("id",clean(body.containerId,80)).is("retired_at",null).maybeSingle();
      if (error) throw error;
      if (!kit || !["kit","bag","toolbox","container"].includes(kit.item_type)) return privateJson({error:"Choose a saved kit."},404);
      const pouches: KitPouch[] = kit.kit_pouches || [];
      const id = clean(body.pouchId,80), name = clean(body.name,81);
      if (!/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(id) ||
          !["add","rename","remove"].includes(String(body.operation))) return privateJson({error:"Choose a valid compartment action."},400);
      const existing = pouches.find(p=>p.id===id);
      if (body.operation==="add" && existing?.name===name) return privateJson({equipment:kit,replayed:true});
      if (body.expectedUpdatedAt !== (kit.updated_at??null) || Boolean(existing)!==(body.operation!=="add"))
        return privateJson({error:"The kit changed. Refresh and review its compartments."},409);
      if (body.operation==="remove") {
        const {data:items,error:lookupError}=await supabase.from("inventory_equipment").select("id")
          .eq("department_id",departmentId).eq("parent_equipment_id",kit.id).eq("kit_pouch_id",id).is("retired_at",null).limit(1);
        if(lookupError) throw lookupError;
        if(items?.length) return privateJson({error:"Move all items before removing this compartment."},409);
      } else if (!name || name.length>80 || pouches.some(p=>p.id!==id && p.name.toLowerCase()===name.toLowerCase()) ||
                 (!existing && pouches.length>=100)) return privateJson({error:"Use a unique compartment name, up to 80 characters. Each kit supports 100 compartments."},400);
      const next = body.operation==="remove" ? pouches.filter(p=>p.id!==id) :
        existing ? pouches.map(p=>p.id===id?{id,name}:p) : [...pouches,{id,name}];
      const update=supabase.from("inventory_equipment").update({kit_pouches:next,updated_at:new Date().toISOString()})
        .eq("department_id",departmentId).eq("id",kit.id).is("retired_at",null);
      const result=await (kit.updated_at ? update.eq("updated_at",kit.updated_at) : update.is("updated_at",null)).select("*").maybeSingle();
      if(result.error) throw result.error;
      if(!result.data) return privateJson({error:"Refresh before changing this compartment."},409);
      return privateJson({equipment:result.data});
    }

    if (["create_equipment", "update_equipment", "manage_container_item"].includes(action) && !validEquipmentGroup(body.equipmentGroup)) {
      return privateJson({error: "Choose a listed equipment group or leave it unassigned."}, 400);
    }
    if (action === "manage_container_item") {
      const equipmentId=clean(body.equipmentId,80),containerId=clean(body.containerId,80),operation=clean(body.operation,20);
      if(!['add','remove','edit'].includes(operation)||!Object.hasOwn(body,'expectedUpdatedAt'))return privateJson({error:'Choose an action and refresh the saved item before editing.'},400);
      const [{data:item,error:itemError},{data:container,error:containerError}]=await Promise.all([
        supabase.from('inventory_equipment').select('*').eq('department_id',departmentId).eq('id',equipmentId).is('retired_at',null).maybeSingle(),
        supabase.from('inventory_equipment').select('id,apparatus_id,compartment_id,item_type,kit_pouches').eq('department_id',departmentId).eq('id',containerId).is('retired_at',null).maybeSingle(),
      ]);
      if(itemError||containerError)throw itemError||containerError;
      if(!item||!container)return privateJson({error:'This active item or container was not found.'},404);
      if(item.scba_asset_kind)return privateJson({error:'Edit registered air equipment in Air Packs & Bottles.'},409);
      if(String(item.updated_at??'')!==String(body.expectedUpdatedAt??''))return privateJson({error:'This item changed. Refresh contents and review before saving.'},409);
      if(operation==='add'){
        if(item.id===container.id||['kit','bag','toolbox','container'].includes(item.item_type)||!['kit','bag','toolbox','container'].includes(container.item_type)||item.apparatus_id!==container.apparatus_id||item.compartment_id!==container.compartment_id)return privateJson({error:'Choose an individual item in the same saved compartment. Kits and containers cannot be nested here.'},400);
      }else if(item.parent_equipment_id!==container.id)return privateJson({error:'This item is no longer inside this container. Refresh contents.'},409);
      const changes:Record<string,unknown>={updated_at:new Date().toISOString()};
      if(operation==='edit'){
        const name=clean(body.name),quantity=Number(body.quantityRequired);
        if(!name||!Number.isInteger(quantity)||quantity<1)return privateJson({error:'Enter a name and whole quantity of at least 1.'},400);
        changes.name=name;changes.quantity_required=quantity;
        if(body.equipmentGroup!==undefined) changes.equipment_group=body.equipmentGroup||null;
        if (body.expirationDate !== undefined) {
          const date = clean(body.expirationDate, 40);
          if (date && !validDrugDate(date)) return privateJson({ error: 'Enter a valid expiration date.' }, 400);
          changes.expiration_date = date || null;
        }
        if(body.responseType!==undefined){
          if(!(drugModes as readonly unknown[]).includes(body.responseType)|| (body.responseType!=='pass_fail'&&quantity>100))return privateJson({error:'Choose a valid check entry. Reading-based items support quantities from 1 to 100.'},400);
          changes.response_type=body.responseType;
          if(body.requiredFields!==undefined){if(!Array.isArray(body.requiredFields)||body.requiredFields.length>itemCheckFields.length||body.requiredFields.some((field:unknown)=>!itemCheckFields.some(([key])=>key===field)))return privateJson({error:'Choose valid required item fields.'},400);changes.check_fields=[...new Set(body.requiredFields)];}
        }
      }else changes.parent_equipment_id=operation==='add'?container.id:null;
      if (operation==='remove') changes.kit_pouch_id=null;
      else if (operation==='add' || body.pouchId!==undefined) {
        if (!savedPouch(container.kit_pouches,body.pouchId)) return privateJson({error:'Choose a saved compartment inside this kit.'},400);
        changes.kit_pouch_id=body.pouchId??null;
      }
      if (operation==='edit' && (body.batches!==undefined || item.supply_batches)) {
        const supply=supplyData(body.batches,body.quantityRequired);
        if (!supply) return privateJson({error:'Check each supply count and expiration date.'},400);
        Object.assign(changes,supply);
      }
      const update=supabase.from('inventory_equipment').update(changes).eq('department_id',departmentId).eq('id',item.id).is('retired_at',null);
      const {data:saved,error}=await (item.updated_at?update.eq('updated_at',item.updated_at):update.is('updated_at',null)).select('*').maybeSingle();
      if(error)throw error;
      if(!saved)return privateJson({error:'This item changed or access changed. Refresh contents before retrying.'},409);
      return privateJson({equipment:saved});
    }

    const daily = body.dailySetup == null ? null : dailySetup(body.dailySetup);
    if ((action === "create_equipment" || action === "update_equipment") && body.dailySetup != null) {
      if (!daily || !stringList(body.checkTypes, checkTypes, 5).includes("daily")) {
        return privateJson({ error: "Choose a daily check section and enter a valid tool question." }, 400);
      }
      if ("minimumPsi" in daily && (!["pass_fail", "psi", "equipment_readings"].includes(String(body.responseType || "pass_fail"))
        || vehicleReading(clean(body.equipmentId, 80), "daily")
        || /\b(mileage|odometer|miles|milage|millage|engine oil|transmission fluid)\b/i.test(clean(body.name))
        || Number(body.quantityRequired) > 100)) {
        return privateJson({ error: "Choose a standard bottle, PSI or per-item response for daily bottle pressure. Keep existing vehicle readings separate." }, 400);
      }
      if ("level" in daily && ((body.responseType || "pass_fail") !== "pass_fail"
        || vehicleReading(clean(body.equipmentId, 80), "daily")
        || /\b(mileage|odometer|miles|milage|millage|engine oil|transmission fluid)\b/i.test(clean(body.name)))) {
        return privateJson({ error: "Keep the required reading for this item. Turn off the extra tool question or choose a Pass / fail item." }, 400);
      }
    }

    if (action === "create_equipment") {
      const compartmentId = clean(body.compartmentId, 80);
      const name = clean(body.name);
      const { data: compartment } = await supabase
        .from("inventory_compartments")
        .select("id,apparatus_id")
        .eq("department_id", departmentId)
        .eq("id", compartmentId)
        .maybeSingle();
      if (!compartment || !name) {
        return privateJson(
          { error: "A saved compartment and equipment name are required." },
          400,
        );
      }
      const parentEquipmentId=clean(body.parentEquipmentId,80)||null;
      const supply = supplyData(body.batches,body.quantityRequired);
      if ((body.batches!==undefined || body.itemType==='consumable') && (!supply || !parentEquipmentId || body.itemType!=='consumable'))
        return privateJson({error:'Choose a kit and check the supply counts and dates.'},400);
      if(body.pouchId!=null && !parentEquipmentId) return privateJson({error:'Choose the kit first.'},400);
      if(parentEquipmentId){
        const {data:parent,error}=await supabase.from('inventory_equipment').select('id,apparatus_id,compartment_id,item_type,kit_pouches').eq('department_id',departmentId).eq('id',parentEquipmentId).is('retired_at',null).maybeSingle();
        if(error)throw error;
        if(!parent||!savedPouch(parent.kit_pouches,body.pouchId)||parent.apparatus_id!==compartment.apparatus_id||parent.compartment_id!==compartmentId||!['kit','bag','toolbox','container'].includes(parent.item_type)||['kit','bag','toolbox','container'].includes(clean(body.itemType,40)))return privateJson({error:'Choose an active container in the same compartment for this individual item.'},400);
      }
      if(!(drugModes as readonly unknown[]).includes(body.responseType||'pass_fail') || (body.parentEquipmentId&&body.responseType&&body.responseType!=='pass_fail'&&Number(body.quantityRequired)>100))return privateJson({error:'Choose a valid check entry and a quantity from 1 to 100 for reading-based items.'},400);
      if(body.requiredFields!==undefined&&(!Array.isArray(body.requiredFields)||body.requiredFields.length>itemCheckFields.length||body.requiredFields.some((field:unknown)=>!itemCheckFields.some(([key])=>key===field))))return privateJson({error:'Choose valid required item fields.'},400);
      const createAttemptId = clean(body.createAttemptId, 80).toLowerCase();
      if (createAttemptId && !/^[a-f\d]{8}-[a-f\d]{4}-4[a-f\d]{3}-[89ab][a-f\d]{3}-[a-f\d]{12}$/i.test(createAttemptId)) return privateJson({ error: 'Choose a valid equipment create request.' }, 400);
      const expirationDate = clean(body.expirationDate, 40);
      if (expirationDate && !validDrugDate(expirationDate)) return privateJson({ error: 'Enter a valid expiration date.' }, 400);
      if (body.responseType === 'equipment_readings' && (!Number.isInteger(Number(body.quantityRequired)) || Number(body.quantityRequired) < 1 || Number(body.quantityRequired) > 100)) return privateJson({ error: 'Enter a whole quantity from 1 to 100 for per-item readings.' }, 400);
      const record = {
        id: createAttemptId || crypto.randomUUID(),
        daily_setup: daily,
        department_id: departmentId,
        apparatus_id: compartment.apparatus_id,
        compartment_id: compartmentId,
        name,
        manufacturer: clean(body.manufacturer) || null,
        model: clean(body.model) || null,
        ...(body.modelYear===undefined?{}:{model_year:body.modelYear?Number(body.modelYear):null}),
        serial_number: clean(body.serialNumber, 120) || null,
        barcode: clean(body.barcode, 120) || null,
        quantity_required: Math.max(1, number(body.quantityRequired, 1)),
        ...(body.equipmentGroup !== undefined ? {equipment_group: body.equipmentGroup || null} : {}),
        equipment_category: issueCategories.has(clean(body.equipmentCategory, 40))
          ? clean(body.equipmentCategory, 40)
          : "equipment",
        check_types: stringList(body.checkTypes, checkTypes, 5).length
          ? stringList(body.checkTypes, checkTypes, 5)
          : ["inventory"],
        item_type: clean(body.itemType, 40) || "individual",
        parent_equipment_id: parentEquipmentId,
        purchase_date: clean(body.purchaseDate, 40) || null,
        in_service_date: clean(body.inServiceDate, 40) || null,
        expiration_date: expirationDate || null,
        ...(body.pouchId!=null?{kit_pouch_id:body.pouchId}:{}),
        ...supply,
        response_type: clean(body.responseType, 40) || "pass_fail",
        ...(body.requiredFields!==undefined?{check_fields:[...new Set(body.requiredFields)]}:{}),
        service_status: "in_service",
        service_notes: clean(body.serviceNotes, 1000) || null,
      };
      const replay = async () => {
        const { data: existing, error } = await supabase.from('inventory_equipment').select('*').eq('department_id', departmentId).eq('id', createAttemptId).maybeSingle();
        if (error) throw error;
        if (!existing) return null;
        if (existing.retired_at || !Object.entries(record).every(([key, value]) => JSON.stringify(key === "daily_setup" ? dailySetup(existing[key]) : existing[key] ?? null) === JSON.stringify(value ?? null))) return privateJson({ error: 'This create request already has a different saved record. Refresh contents and review the original before starting another item.' }, 409);
        return privateJson({ equipment: existing, replayed: true });
      };
      if (createAttemptId) { const previous = await replay(); if (previous) return previous; }
      const { error } = await supabase.from("inventory_equipment").insert(record);
      if (error) { if (createAttemptId && error.code === '23505') { const previous = await replay(); if (previous) return previous; } throw error; }
      return privateJson({ equipment: record }, 201);
    }

    if (action === "delete_equipment") {
      const equipmentId = clean(body.equipmentId, 80);
      if (!equipmentId || body.confirmed !== true) {
        return privateJson({ error: "Confirm the inventory item to delete." }, 400);
      }
      const { data: children, error: childrenError } = await supabase
        .from("inventory_equipment").select("id")
        .eq("department_id", departmentId).eq("parent_equipment_id", equipmentId)
        .is("retired_at", null).limit(1);
      if (childrenError) throw childrenError;
      if (children?.length) {
        return privateJson({ error: "Move or delete the items inside this kit or container before deleting it." }, 409);
      }
      const now = new Date().toISOString();
      const deleteQuery = supabase
        .from("inventory_equipment")
        .update({ retired_at: now, retired_by: actor, retirement_reason: "Deleted from active inventory", service_status: "retired", updated_at: now })
        .eq("department_id", departmentId).eq("id", equipmentId)
        .is("retired_at", null);
      if (body.containerId) {
        deleteQuery.eq("parent_equipment_id",clean(body.containerId,80));
        if (body.expectedUpdatedAt) deleteQuery.eq("updated_at",body.expectedUpdatedAt);
        else deleteQuery.is("updated_at",null);
      }
      const { data: deleted, error: deleteError } = await deleteQuery.select("id").maybeSingle();
      if (deleteError) throw deleteError;
      if (!deleted) return privateJson({ error: "This active inventory item was not found." }, 404);
      return privateJson({ deleted: deleted.id });
    }

    if (action === "update_equipment") {
      const equipmentId = clean(body.equipmentId, 80);
      const compartmentId = clean(body.compartmentId, 80);
      const name = clean(body.name);
      const [{ data: equipment }, { data: compartment }] = await Promise.all([
        supabase
          .from("inventory_equipment")
          .select("*")
          .eq("department_id", departmentId)
          .eq("id", equipmentId)
          .is("retired_at", null)
          .maybeSingle(),
        supabase
          .from("inventory_compartments")
          .select("id,apparatus_id")
          .eq("department_id", departmentId)
          .eq("id", compartmentId)
          .maybeSingle(),
      ]);
      if (!equipment || !compartment || !name) {
        return privateJson({ error: "Choose a saved item, apparatus compartment, and name." }, 400);
      }
      if (equipment.scba_asset_kind) return privateJson({ error: "Edit this registered ID in Air Packs & Bottles so its location and weekly position stay linked." }, 409);
      const parentEquipmentId = clean(body.parentEquipmentId, 80) || null;
      if (parentEquipmentId === equipmentId) {
        return privateJson({ error: "An item cannot be grouped inside itself." }, 400);
      }
      if (parentEquipmentId) {
        const { data: parentEquipment } = await supabase
          .from("inventory_equipment")
          .select("id,apparatus_id")
          .eq("department_id", departmentId)
          .eq("id", parentEquipmentId)
          .is("retired_at", null)
          .maybeSingle();
        if (!parentEquipment || parentEquipment.apparatus_id !== compartment.apparatus_id) {
          return privateJson({ error: "Choose a kit or container assigned to the selected apparatus." }, 400);
        }
      }
      let serviceSchedule = {};
      try { if (body.serviceSchedule) serviceSchedule = serviceScheduleInput(body.serviceSchedule as Record<string, unknown>); }
      catch (caught) { return privateJson({ error: caught instanceof Error ? caught.message : "Review the service schedule." }, 400); }
      if (body.expectedUpdatedAt !== undefined && body.expectedUpdatedAt !== equipment.updated_at) return privateJson({ error: "This item changed on another screen. Reopen it before saving." }, 409);
      if (equipment.supply_batches && (body.itemType!=='consumable' || (clean(body.expirationDate)||null)!==equipment.expiration_date))
        return privateJson({error:'Change supply batches in the kit contents.'},400);
      const serviceStatus = clean(body.serviceStatus, 40) || "in_service";
      const retiring = serviceStatus === "retired";
      let weeklyRecurrence = equipment.weekly_recurrence || "every_week";
      try { if (body.weeklyRecurrence !== undefined) weeklyRecurrence = weeklyRecurrenceInput(body.weeklyRecurrence); }
      catch (caught) { return privateJson({ error: caught instanceof Error ? caught.message : "Review the weekly frequency." }, 400); }
      if(!(drugModes as readonly unknown[]).includes(body.responseType||'pass_fail') || (body.responseType==='equipment_readings'&&(!Number.isInteger(Number(body.quantityRequired))||Number(body.quantityRequired)>100||Number(body.quantityRequired)<1)))return privateJson({error:'Choose a valid check entry and a whole quantity from 1 to 100.'},400);
      if(body.requiredFields!==undefined&&(!Array.isArray(body.requiredFields)||body.requiredFields.length>itemCheckFields.length||body.requiredFields.some((field:unknown)=>!itemCheckFields.some(([key])=>key===field))))return privateJson({error:'Choose valid required item fields.'},400);
      const alertProblem = checkAlertProblem(body.checkAlert===undefined ? equipment.check_alert ?? null : body.checkAlert,
        body.responseType||"pass_fail", body.requiredFields??equipment.check_fields, body.checkTypes);
      if(alertProblem) return privateJson({error:alertProblem},400);
      if(body.checkAlert!==undefined && body.expectedUpdatedAt===undefined) return privateJson({error:"Reopen this item to review the latest notification settings."},409);
      const changes = {
        ...(body.dailySetup === undefined ? {} : { daily_setup: daily }),
        ...(body.checkAlert===undefined ? {} : {check_alert:body.checkAlert}),
        ...serviceSchedule,
        weekly_recurrence: weeklyRecurrence,
        apparatus_id: compartment.apparatus_id,
        compartment_id: compartmentId,
        name,
        manufacturer: clean(body.manufacturer) || null,
        model: clean(body.model) || null,
        ...(body.modelYear===undefined?{}:{model_year:body.modelYear?Number(body.modelYear):null}),
        serial_number: clean(body.serialNumber, 120) || null,
        barcode: clean(body.barcode, 120) || null,
        quantity_required: Math.max(1, number(body.quantityRequired, 1)),
        ...(body.equipmentGroup !== undefined ? {equipment_group: body.equipmentGroup || null} : {}),
        equipment_category: issueCategories.has(clean(body.equipmentCategory, 40))
          ? clean(body.equipmentCategory, 40)
          : "equipment",
        check_types: stringList(body.checkTypes, checkTypes, 5).length
          ? stringList(body.checkTypes, checkTypes, 5)
          : (Array.isArray(equipment.check_types) && equipment.check_types.length === 0)
            || (body.dailySetup === null && Array.isArray(body.checkTypes) && body.checkTypes.length === 0 && equipment.check_types?.includes("daily")) ? [] : ["inventory"],
        item_type: clean(body.itemType, 40) || "individual",
        parent_equipment_id: parentEquipmentId,
        purchase_date: clean(body.purchaseDate, 40) || null,
        in_service_date: clean(body.inServiceDate, 40) || null,
        ...(equipment.parent_equipment_id!==parentEquipmentId ? {kit_pouch_id:null} : {}),
        expiration_date: clean(body.expirationDate, 40) || null,
        response_type: clean(body.responseType, 40) || "pass_fail",
        ...(body.requiredFields!==undefined?{check_fields:[...new Set(body.requiredFields)]}:{}),
        service_status: serviceStatus,
        service_notes: clean(body.serviceNotes, 1000) || null,
        retired_at: retiring ? new Date().toISOString() : null,
        retired_by: retiring ? actor : null,
        retirement_reason: retiring ? clean(body.retirementReason, 1000) || "Retired by administrator" : null,
        updated_at: new Date().toISOString(),
      };
      const unchanged = Object.entries(changes).every(([key, value]) => key === "updated_at" || JSON.stringify(equipment[key]) === JSON.stringify(value));
      if (unchanged) return privateJson({ equipment, changed: false });
      const update = supabase.from("inventory_equipment").update(changes).eq("department_id", departmentId).eq("id", equipmentId).is("retired_at", null);
      const { data: saved, error } = await (equipment.updated_at ? update.eq("updated_at", equipment.updated_at) : update.is("updated_at", null)).select("id").maybeSingle();
      if (error) throw error;
      if (!saved) return privateJson({ error: "This item changed or your access changed. Reopen it before saving." }, 409);
      return privateJson({ equipment: { id: equipmentId, ...changes }, changed: true });
    }

    if (action === "review_check") {
      const checkId = clean(body.checkId, 80);
      const decision = clean(body.decision, 40);
      const reviewNotes = clean(body.reviewNotes, 1000);
      if (!checkId || !["approved", "changes_requested"].includes(decision)) {
        return privateJson({ error: "Choose Approve or Request changes for a completed check." }, 400);
      }
      if (decision === "changes_requested" && !reviewNotes) {
        return privateJson({ error: "Enter the correction needed before returning this check." }, 400);
      }
      const { data: reviewedCheck, error: reviewError } = await supabase
        .from("inventory_checks")
        .update({
          review_status: decision,
          reviewed_by: actor,
          reviewed_at: new Date().toISOString(),
          review_notes: reviewNotes || null,
        })
        .eq("department_id", departmentId)
        .eq("id", checkId)
        .eq("status", "completed")
        .eq("review_status", "pending")
        .select("id,review_status,reviewed_by,reviewed_at,review_notes")
        .maybeSingle();
      if (reviewError) throw reviewError;
      if (!reviewedCheck) return privateJson({ error: "This completed check is no longer awaiting review." }, 409);
      return privateJson({ check: reviewedCheck });
    }

    if (action === "set_equipment_status") {
      const equipmentId = clean(body.equipmentId, 80);
      const serviceStatus = clean(body.serviceStatus, 40);
      if (!equipmentId || !["in_service", "out_of_service", "in_repair"].includes(serviceStatus)) {
        return privateJson({ error: "Choose In service, Out of service, or In repair." }, 400);
      }
      const { data: updatedEquipment, error: statusError } = await supabase
        .from("inventory_equipment")
        .update({
          service_status: serviceStatus,
          service_notes: clean(body.serviceNotes, 1000) || null,
          updated_at: new Date().toISOString(),
        })
        .eq("department_id", departmentId)
        .eq("id", equipmentId)
        .is("retired_at", null)
        .select("id,service_status,service_notes,updated_at")
        .maybeSingle();
      if (statusError) throw statusError;
      if (!updatedEquipment) return privateJson({ error: "This active equipment record was not found." }, 404);
      return privateJson({ equipment: updatedEquipment });
    }

    if (action === "start_check") {
      const apparatusId = clean(body.apparatusId, 80);
      const checkType = clean(body.checkType, 40);
      if (!checkTypes.has(checkType)) {
        return privateJson({ error: "Choose Daily, Weekly, Drug inventory, Inventory, or Air Pack check." }, 400);
      }
      if (checkType === "air_pack") {
        const { data, error } = await supabase.rpc("inventory_start_air_check", {
          p_department: departmentId, p_apparatus: apparatusId, p_shift: clean(body.shiftId, 80) || null,
        });
        if (error) { const failure = airSaveError(error); return privateJson({ error: failure.error }, failure.status); }
        if (!data?.checkId) return privateJson({ error: "The air check could not be opened." }, 503);
        return privateJson(data, data.resumed ? 200 : 201);
      }
      const [{ data: apparatus }, { data: fleetApparatus }, { data: equipment }] = await Promise.all([
        supabase
          .from("inventory_apparatus_profiles")
          .select("id")
          .eq("department_id", departmentId)
          .eq("id", apparatusId)
          .maybeSingle(),
        supabase
          .from("department_apparatus")
          .select("id,status")
          .eq("department_id", departmentId)
          .eq("id", apparatusId)
          .maybeSingle(),
        supabase
          .from("inventory_equipment")
          .select("id,check_types,weekly_recurrence")
          .eq("department_id", departmentId)
          .eq("apparatus_id", apparatusId)
          .is("retired_at", null),
      ]);
      if (!apparatus) {
        return privateJson({ error: "Select a saved department apparatus." }, 400);
      }
      if (fleetApparatus?.status === "out_of_service" && ["daily", "weekly"].includes(checkType)) {
        return privateJson({ error: "Not needed — this apparatus is Out of Service. Daily and weekly checks resume when Fleet returns it to service." }, 409);
      }
      const { data: existingCheck } = await supabase
        .from("inventory_checks")
        .select("id")
        .eq("department_id", departmentId)
        .eq("apparatus_id", apparatusId)
        .eq("check_type", checkType)
        .eq("status", "in_progress")
        .order("started_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      if (existingCheck) {
        return privateJson({ checkId: existingCheck.id, resumed: true });
      }
      const includedEquipment = (equipment || []).filter((item) => (
        equipmentDueForCheck(item, checkType)
      ));
      if (!includedEquipment.length) {
        return privateJson(
          { error: `Add at least one item to the ${checkType.replace("_", " ")} check before starting it.` },
          400,
        );
      }
      const { data: opened, error } = await supabase.rpc("inventory_start_check_atomic", {
        p_department: departmentId,
        p_apparatus: apparatusId,
        p_type: checkType,
        p_shift: clean(body.shiftId, 80) || null,
        p_equipment: includedEquipment.map(item => item.id),
      });
      if (error) {
        if (/setup changed|other check changed|Out of Service/.test(error.message)) return privateJson({ error: error.message }, 409);
        throw error;
      }
      if (!opened?.checkId) return privateJson({ error: "Check opening was not confirmed. Refresh before trying again." }, 503);
      return privateJson(opened, opened.resumed ? 200 : 201);
    }

    if (action === "record_scba_entry") {
      const entryId = clean(body.entryId, 80);
      const result = clean(body.result, 40);
      const issueKind=body.issueKind??null;
      if(issueKind!==null&&(result!=="failed"||!["missing","damaged"].includes(String(issueKind))||typeof issueKind!=="string"))
        return privateJson({error:"Choose an air equipment issue."},400);
      const harnessNumber = clean(body.harnessNumber, 80) || null;
      const cylinderNumber = clean(body.cylinderNumber, 80) || null;
      const psi = typeof body.psi === "number" || (typeof body.psi === "string" && body.psi.trim()) ? Number(body.psi) : NaN;
      const notes = clean(body.notes, 500) || null;
      if (!entryId || !["pass", "failed", "not_applicable"].includes(result)) {
        return privateJson({ error: "Choose Pass, Issue, or N/A for this SCBA entry." }, 400);
      }
      const { data: entry } = await supabase
        .from("inventory_scba_check_entries")
        .select("id,check_id,section,equipment_id,asset_number,mounted_asset_number,checked_at")
        .eq("department_id", departmentId)
        .eq("id", entryId)
        .maybeSingle();
      if (!entry) return privateJson({ error: "This SCBA checklist entry was not found." }, 404);
      if (body.expectedCheckedAt !== entry.checked_at) return privateJson({ error: "This entry changed or the save response was lost. Refresh crew progress and review the saved entry before trying again." }, 409);
      const { data: check } = await supabase
        .from("inventory_checks")
        .select("id,status,check_type")
        .eq("department_id", departmentId)
        .eq("id", entry.check_id)
        .eq("status", "in_progress")
        .eq("check_type", "air_pack")
        .maybeSingle();
      if (!check) return privateJson({ error: "This weekly SCBA check is no longer active." }, 409);
      if (result !== "not_applicable") {
        if (entry.asset_number && (entry.section === "pack" ? harnessNumber : cylinderNumber) !== entry.asset_number) return privateJson({ error: "This checklist line is linked to a specific equipment ID. Check that item; ask an administrator to update the assignment if it has moved." }, 409);
        if (entry.mounted_asset_number && cylinderNumber !== entry.mounted_asset_number) return privateJson({ error: "The mounted bottle is different. Have an administrator review the assignment." }, 409);
        if (issueKind!=="missing" && entry.section === "pack" && !harnessNumber) return privateJson({ error: "Enter the SCBA harness number." }, 400);
        if (issueKind!=="missing" && !cylinderNumber) return privateJson({ error: "Enter the cylinder number." }, 400);
        if (issueKind!=="missing" && (!Number.isInteger(psi) || psi < 0 || psi > 6000)) return privateJson({ error: "Enter a PSI reading from 0 to 6000." }, 400);
      }
      if (result === "failed" && !notes) return privateJson({ error: "Describe the SCBA deficiency before saving an issue." }, 400);
      const entryUpdate = supabase
        .from("inventory_scba_check_entries")
        .update({
          harness_number: result === "not_applicable" ? null : harnessNumber,
          cylinder_number: result === "not_applicable" ? null : cylinderNumber,
          psi: result === "not_applicable" || issueKind==="missing" ? null : psi,
          issue_kind: issueKind,
          result,
          notes,
          checked_by: actor,
          checked_at: new Date().toISOString(),
        })
        .eq("department_id", departmentId)
        .eq("id", entryId);
      const { data: savedEntry, error } = await (entry.checked_at ? entryUpdate.eq("checked_at", entry.checked_at) : entryUpdate.is("checked_at", null))
        .select("id,check_id,section,label,sort_order,harness_number,cylinder_number,psi,result,issue_kind,notes,checked_by,checked_at")
        .maybeSingle();
      if (error) throw error;
      if (!savedEntry) return privateJson({ error: "Another crew member saved this entry. Refresh crew progress and review the saved entry before trying again." }, 409);
      return privateJson({ scbaEntry: savedEntry });
    }

    if (action === "record_check_item") {
      const checkItemId = clean(body.checkItemId, 80);
      const result = clean(body.result, 40);
      if (!["pass", "failed", "missing", "damaged", "not_applicable"].includes(result)) {
        return privateJson(
          { error: "Choose Pass, Failed, Missing, Damaged, or Not applicable." },
          400,
        );
      }
      const { data: item } = await supabase
        .from("inventory_check_items")
        .select("id,check_id,equipment_id,drug_schema,meter_template,daily_setup")
        .eq("department_id", departmentId)
        .eq("id", checkItemId)
        .maybeSingle();
      if (!item) return privateJson({ error: "This check item was not found." }, 404);
      const [{ data: check }, { data: equipment }] = await Promise.all([
        supabase
          .from("inventory_checks")
          .select("id,apparatus_id,status,check_type")
          .eq("department_id", departmentId)
          .eq("id", item.check_id)
          .eq("status", "in_progress")
          .maybeSingle(),
        supabase
          .from("inventory_equipment")
          .select("id,name,equipment_category,response_type")
          .eq("department_id", departmentId)
          .eq("id", item.equipment_id)
          .maybeSingle(),
      ]);
      if (!check || !equipment) {
        return privateJson({ error: "This active check item was not found." }, 404);
      }
      if (item.drug_schema || item.meter_template || check.check_type === "drug") {
        return privateJson({ error: "Open the item’s reading form and save its required fields." }, 409);
      }
      const notes = clean(body.notes, 500) || null;
      const tool = dailyTool(item, check.check_type);
      if (tool && !validToolResult(tool, notes || "", result)) {
        return privateJson({ error: "Choose the tool level and matching result for this check." }, 400);
      }
      const equipmentName = clean(equipment.name, 300);
      const observation = vehicleReading(equipment.id, check.check_type);
      if (observation) {
        const saved = savedVehicleReading(observation, notes || "");
        if (!saved.value || vehicleReadingResult(observation, saved.value) !== result) {
          return privateJson({ error: `Enter the observed ${observation.label.toLowerCase()} and save the matching result.` }, 400);
        }
      }
      const isNumericReadingItem = ["numeric", "mileage", "quantity"].includes(equipment.response_type || "")
        || /\b(mileage|odometer)\b/i.test(equipmentName) || /\b(miles|milage|millage)\b/i.test(equipmentName);
      const numericReadingInput = body.numericReading;
      const numericReading = (typeof numericReadingInput !== "number" && typeof numericReadingInput !== "string") || (typeof numericReadingInput === "string" && numericReadingInput.trim() === "")
        ? null
        : Number(numericReadingInput);
      if (isNumericReadingItem && (numericReading === null || !Number.isFinite(numericReading) || numericReading < 0)) {
        return privateJson(
          { error: "Enter the required numeric reading before saving this item." },
          400,
        );
      }
      if (isNumericReadingItem && result !== "pass") {
        return privateJson({ error: "This item must be saved as a numeric reading." }, 400);
      }
      if (/\b(engine oil|transmission fluid)\b/i.test(equipmentName)) {
        const level = notes?.split("\n")[0];
        if (!((result === "pass" && level === "Fluid level: In range")
          || (result === "failed" && ["Fluid level: Low", "Fluid level: High"].includes(level || "")))) {
          return privateJson({ error: "Choose Low, In range, or High for this fluid level." }, 400);
        }
      }
      const evidencePhotoId = clean(body.evidencePhotoId, 80) || null;
      const assignedEmployeeIds = stringList(body.assignedEmployeeIds);
      const assignedEmployeeNames = stringList(body.assignedEmployeeNames);
      const categories = stringList(body.issueCategories, issueCategories, 3);
      const isFailure = ["failed", "missing", "damaged"].includes(result);
      if (isFailure && (!notes || !evidencePhotoId || (tool && !notes.split("\n").slice(1).join(" ").trim()))) {
        return privateJson(
          { error: "A failed item requires a note and attached photo." },
          400,
        );
      }
      if (evidencePhotoId) {
        const { data: evidence } = await supabase
          .from("inventory_deficiency_photos")
          .select("id")
          .eq("department_id", departmentId)
          .eq("apparatus_id", check.apparatus_id)
          .eq("check_item_id", checkItemId)
          .eq("id", evidencePhotoId)
          .maybeSingle();
        if (!evidence) return privateJson({ error: "The attached photo does not match this item." }, 400);
      }
      if (!("seen" in body)) return privateJson({error:"Refresh to load the latest shared check before saving."},409);
      const { data: saved, error } = await supabase.rpc("inventory_record_reviewed_item", {
        p_seen:clean(body.seen,80)||null,
        p_department_id: departmentId,
        p_check_item_id: checkItemId,
        p_result: result,
        p_notes: notes,
        p_numeric_reading: isNumericReadingItem ? numericReading : null,
        p_evidence_photo_id: evidencePhotoId,
        p_categories: categories,
        p_assigned_ids: assignedEmployeeIds,
        p_assigned_names: assignedEmployeeNames,
      });
      if(error?.code==="40001")return privateJson({error:"Another crew member saved this item. Refresh and review their result before making another change."},409);
      if (error) throw error;
      return privateJson(saved);
    }

    if (action === "bulk_record_check_items") {
      return privateJson({ error: "Refresh the checklist and use Review results for this location to confirm each item separately." }, 409);
    }

    if (action === "complete_check") {
      const checkId = clean(body.checkId, 80);
      const { data: completed, error } = await supabase.rpc("inventory_complete_check_atomic", { p_department_id: departmentId, p_check_id: checkId });
      if (error?.code === "P1201") return privateJson({ error: "Finish today’s Daily check for this rig before submitting Weekly. Your saved Weekly entries are still available." }, 409);
      if (error) throw error;
      return privateJson(completed);
    }

    return privateJson({ error: "Unsupported Inventory action." }, 400);
  } catch (error) {
    const detail = error && typeof error === "object" && "message" in error ? String(error.message) : "";
    if (/Choose an active group in this department/.test(detail)) return privateJson({error:"Choose an active group in Notifications."},400);
    if (/inspection is no longer in progress|Complete a configured checklist|Multiple open repair notices/.test(detail)) return privateJson({ error: detail }, 409);
    const message = error instanceof Error && error.message.includes("duplicate")
      ? "That identifier already exists."
      : "The Inventory change could not be saved.";
    return privateJson({ error: message }, 503);
  }
}

import { ensureDatabase } from "../../../db/bootstrap";
import { readIllustrations } from "../../preplans/photo-illustrations";
import { createHash } from "node:crypto";
import { privatePacketResponse } from '../../lib/private-packet-response';
import { chicagoOperationalContext } from "../../operational-day";
import {
  approvedResponseVisuals,
  distanceFeet,
  normalizeResponseAddress,
  rankPreplanMatch,
  suggestedStickneyBoxCard,
} from "../../respond-match";
import {
  normalizeApparatusUnit,
  respondingUnitsIncludeUnit,
} from "../../respond-device";
import { hasPermission } from "../../server-permissions";
import { isOperationallyVisible, matchCadRoom } from "../../preplans/domain";
import { constructionProfile, occupancyProfile } from "../../preplans/profiles";
import { nextOperationalDeadline } from '../../operational-deadlines';

type Row = Record<string, unknown>;

function parseJson<T>(value: unknown, fallback: T): T {
  try {
    return JSON.parse(String(value || "")) as T;
  } catch {
    return fallback;
  }
}

export async function GET(request: Request) {
  try {
    const db = await ensureDatabase();
    const allowed = await hasPermission(request, db, "field_preplans.view");
    if (!allowed)
      return Response.json(
        { error: "Field response access is required." },
        { status: 403 },
      );
    const departmentId = request.headers.get("x-department-id")?.trim() || "";

    const apparatus = normalizeApparatusUnit(
      new URL(request.url).searchParams.get("apparatus"),
    );
    const requestedReport = new URL(request.url).searchParams.get("report")?.trim() || "";
    const fieldLookup=new URL(request.url).searchParams.get("fieldLookup")==="1";
    if(!fieldLookup) await db
      .prepare(
        "UPDATE dispatch_incidents SET active=0,cleared_at=COALESCE(cleared_at,CURRENT_TIMESTAMP) WHERE active=1 AND EXISTS (SELECT 1 FROM daily_log_calls WHERE trim(daily_log_calls.report_number)=trim(dispatch_incidents.incident_id) AND trim(daily_log_calls.time_in)<>'')",
      )
      .run();
    const activeDispatches = await db
      .prepare(
        "SELECT incident_id reportNumber,call_type callType,category,address,city,narrative,responding_units respondingUnits,longitude,latitude,dispatched_at dispatchedAt,time_out timeOut,source_system source,received_at receivedAt FROM dispatch_incidents WHERE active=1 AND cleared_at IS NULL AND (source_system='CIS CAD' OR datetime(dispatched_at)>=datetime('now','-12 hours')) AND NOT EXISTS (SELECT 1 FROM daily_log_calls WHERE trim(daily_log_calls.report_number)=trim(dispatch_incidents.incident_id) AND trim(daily_log_calls.time_in)<>'') ORDER BY datetime(dispatched_at) DESC",
      )
      .all<Row>();
    let availableCalls =
      activeDispatches.results.filter((call) =>
        respondingUnitsIncludeUnit(call.respondingUnits, apparatus),
      );
    {
      const date = chicagoOperationalContext().operationalDate;
      const dailyLogCalls = await db
        .prepare(
          "SELECT report_number reportNumber,call_type callType,'' category,address,'' city,'' narrative,responding_units respondingUnits,NULL longitude,NULL latitude,log_date dispatchedAt,time_out timeOut,'Daily Log' source,log_date receivedAt FROM daily_log_calls WHERE log_date=? AND trim(time_out)<>'' AND trim(time_in)='' AND NOT EXISTS (SELECT 1 FROM dispatch_incidents WHERE trim(dispatch_incidents.incident_id)=trim(daily_log_calls.report_number)) ORDER BY sort_order DESC",
        )
        .bind(date)
        .all<Row>();
      availableCalls = [...availableCalls, ...dailyLogCalls.results.filter((call) =>
          respondingUnitsIncludeUnit(call.respondingUnits, apparatus),
        )];
    }
    // Selection is only from the already-authorized, active apparatus-filtered pool.
    // Never look up an arbitrary report or write CAD status when changing views.
    const selectedCall = requestedReport
      ? availableCalls.find(call => String(call.reportNumber || "").trim() === requestedReport)
      : null;
    const activeCall = selectedCall ?? availableCalls[0] ?? null;
    const selectionUnavailable = Boolean(requestedReport && !selectedCall);
    const activeCalls = availableCalls.map(call => ({
      reportNumber: String(call.reportNumber || "").trim(),
      callType: String(call.callType || call.category || "Call type not reported"),
      address: String(call.address || ""), city: String(call.city || ""),
      respondingUnits: String(call.respondingUnits || ""), timeOut: String(call.timeOut || ""),
    }));
    if(fieldLookup) return Response.json({activeCalls:activeCalls.map(({address,city})=>({address,city}))},{headers:{"Cache-Control":"private, no-store"}});
    // Recheck authority and live calls on every poll. Only skip reference-data
    // loading for this client's unchanged packet, for at most 30 seconds.
    const revision = createHash("sha256").update(JSON.stringify([
      departmentId, apparatus, requestedReport, availableCalls, activeCall, Math.floor(Date.now() / 30_000),
    ])).digest("hex");
    const timeCandidates: unknown[] = [...activeDispatches.results];
    const responseHeaders = { "cache-control": "private, no-store", "x-respond-revision": revision };
    const packetResponse = (payload: Record<string, unknown>) => privatePacketResponse(request, payload, {
      headers: { ...responseHeaders, 'x-operational-next-change': String(nextOperationalDeadline(timeCandidates, Date.now(), true)) }, fingerprint: { ...payload, generatedAt: null },
    });
    if (request.headers.get("x-respond-revision") === revision) {
      return new Response(null, { status: 204, headers: responseHeaders });
    }
    const [recentRows, recentLocationRows] = await Promise.all([
      db
        .prepare(
          "SELECT report_number reportNumber,call_type callType,address,responding_units respondingUnits,time_out timeOut,time_in timeIn,log_date logDate FROM daily_log_calls WHERE trim(time_in)<>'' AND (?='' OR upper(responding_units) ~ ?) ORDER BY log_date DESC,sort_order DESC,id DESC LIMIT 25",
        )
        .bind(apparatus, `(^|[^A-Z0-9-])${apparatus}([^A-Z0-9-]|$)`)
        .all<Row>(),
      db
        .prepare(
          "SELECT incident_id reportNumber,address,latitude,longitude FROM dispatch_incidents WHERE latitude IS NOT NULL AND longitude IS NOT NULL ORDER BY datetime(dispatched_at) DESC LIMIT 250",
        )
        .all<Row>(),
    ]);
    const recentCalls = recentRows.results.map((call) => {
      const reportNumber = String(call.reportNumber || "").trim();
      const address = normalizeResponseAddress(String(call.address || ""));
      const exactReport = recentLocationRows.results.find(
        (location) =>
          reportNumber &&
          String(location.reportNumber || "").trim() === reportNumber,
      );
      const addressMatch = exactReport
        ? null
        : recentLocationRows.results.find(
            (location) =>
              address &&
              normalizeResponseAddress(String(location.address || "")) ===
                address,
          );
      const location = exactReport || addressMatch;
      return {
        ...call,
        latitude: location ? Number(location.latitude) : null,
        longitude: location ? Number(location.longitude) : null,
        locationSource: exactReport
          ? "Saved CAD location"
          : addressMatch
            ? "Saved CAD address match"
            : "",
      };
    });
    if (!activeCall) {
      const [preplanRows, hydrantRows, closureRows, apparatusRow] =
        await Promise.all([
          db
            .prepare(
              "SELECT id,business_name businessName,address,latitude,longitude FROM field_preplans WHERE COALESCE(publication_status,'published')='published' ORDER BY updated_at DESC LIMIT 250",
            )
            .all<Row>(),
          db
            .prepare(
              "SELECT id,hydrant_number hydrantNumber,address,latitude,longitude,service_status serviceStatus FROM field_hydrants WHERE service_status<>'archived' ORDER BY updated_at DESC LIMIT 500",
            )
            .all<Row>(),
          db
            .prepare(
              "SELECT id,road_name roadName,reason,path_json pathJson,expected_clear_at expectedClearAt FROM road_closures WHERE status='active' ORDER BY datetime(started_at) DESC LIMIT 25",
            )
            .all<Row>(),
          apparatus
            ? db
                .prepare(
                  "SELECT unit_number unit,name,status FROM fleet_apparatus WHERE upper(trim(unit_number))=upper(trim(?)) LIMIT 1",
                )
                .bind(apparatus)
                .first<Row>()
            : Promise.resolve(null),
        ]);
      const overview = {
        apparatus: apparatusRow
          ? {
              unit: String(apparatusRow.unit || apparatus),
              name: String(apparatusRow.name || apparatus),
              status: String(apparatusRow.status || "status_not_reported"),
            }
          : null,
        preplans: preplanRows.results
          .map((row) => ({
            id: String(row.id || ""),
            businessName: String(row.businessName || ""),
            address: String(row.address || ""),
            latitude: Number(row.latitude),
            longitude: Number(row.longitude),
          }))
          .filter(
            (row) =>
              row.id &&
              Number.isFinite(row.latitude) &&
              Number.isFinite(row.longitude),
          ),
        hydrants: hydrantRows.results
          .map((row) => ({
            id: String(row.id || ""),
            hydrantNumber: String(row.hydrantNumber || ""),
            address: String(row.address || ""),
            latitude: Number(row.latitude),
            longitude: Number(row.longitude),
            serviceStatus: String(row.serviceStatus || "unknown"),
          }))
          .filter(
            (row) =>
              row.id &&
              Number.isFinite(row.latitude) &&
              Number.isFinite(row.longitude),
          ),
        roadClosures: closureRows.results.map((row) => ({
          id: String(row.id || ""),
          roadName: String(row.roadName || ""),
          reason: String(row.reason || ""),
          expectedClearAt: row.expectedClearAt
            ? String(row.expectedClearAt)
            : null,
          path: parseJson<Array<{ lat: number; lng: number }>>(
            row.pathJson,
            [],
          ).filter(
            (point) =>
              Number.isFinite(Number(point.lat)) &&
              Number.isFinite(Number(point.lng)),
          ),
        })),
      };
      const recentCallsWithLocations = recentCalls.map((call) => {
        if (
          call.latitude != null &&
          call.longitude != null &&
          Number.isFinite(Number(call.latitude)) &&
          Number.isFinite(Number(call.longitude))
        )
          return call;
        const address = normalizeResponseAddress(
          String((call as Row).address || ""),
        );
        const matchingPlan = preplanRows.results.find(
          (plan) =>
            address &&
            normalizeResponseAddress(String(plan.address || "")) === address,
        );
        return matchingPlan
          ? {
              ...call,
              latitude: Number(matchingPlan.latitude),
              longitude: Number(matchingPlan.longitude),
              locationSource: "Published preplan address",
            }
          : call;
      });
      return packetResponse(
        {
          activeCall: null,
          activeCalls,
          selectionUnavailable,
          preplan: null,
          match: null,
          cadUpdates: [],
          recentCalls: recentCallsWithLocations,
          boxCard: null,
          nearestHydrants: [],
          apparatusFilter: apparatus || null,
          overview,
          departmentId,
          generatedAt: new Date().toISOString(),
        },
      );
    }

    const planRows = await db
      .prepare(
        "SELECT id,business_name businessName,address,latitude,longitude,a_side_latitude aSideLatitude,a_side_longitude aSideLongitude,footprint,footprint_square_feet footprintSquareFeet,floor_count floorCount,construction_type constructionType,suggested_fire_flow_gpm suggestedFireFlowGpm,suggested_fire_flow_duration suggestedFireFlowDuration,contact_info contactInfo,construction,access_info accessInfo,alarm_system alarmSystem,knox_box knoxBox,riser,fdc,sprinkler_system sprinklerSystem,status,target_hazard_level targetHazardLevel,target_hazard_reasons targetHazardReasons,COALESCE((SELECT SUM(score) FROM field_preplan_risk_factors WHERE preplan_id=field_preplans.id),0) targetHazardFactorScore,COALESCE(target_hazard_override,0) targetHazardOverride,COALESCE((SELECT SUM(score) FROM field_preplan_risk_factors WHERE preplan_id=field_preplans.id),0)+COALESCE(target_hazard_override,0) targetHazardScore,construction_profile constructionProfile,occupancy_profile occupancyProfile,updated_at updatedAt FROM field_preplans WHERE COALESCE(publication_status,'published')='published' ORDER BY updated_at DESC",
      )
      .all<Row>();
    const plans: Array<
      Row & {
        id: unknown;
        address: string;
        latitude: number;
        longitude: number;
        footprint: unknown[];
      }
    > = planRows.results.map((row) => ({
      ...row,
      id: row.id,
      address: String(row.address || ""),
      latitude: Number(row.latitude),
      longitude: Number(row.longitude),
      footprint: parseJson(row.footprint, []),
    }));
    const matched = rankPreplanMatch(
      {
        address: String(activeCall.address || ""),
        latitude:
          activeCall.latitude == null ? null : Number(activeCall.latitude),
        longitude:
          activeCall.longitude == null ? null : Number(activeCall.longitude),
      },
      plans,
    );
    let preplan: Row | null = null;
    let operational: Row | null = null;
    if (matched) {
      const [features, photos, snapshot] = await Promise.all([
        db
          .prepare(
            "SELECT id,feature_type featureType,label,latitude,longitude,system_type systemType,service_status serviceStatus,details,primary_level_id primaryLevelId,verified_at verifiedAt,updated_at updatedAt FROM field_preplan_features WHERE preplan_id=? ORDER BY created_at",
          )
          .bind(String(matched.plan.id))
          .all<Row>(),
        db
          .prepare(
            "SELECT id,feature_id featureId,side,filename,caption,illustrations,illustration_version illustrationVersion,created_at createdAt FROM field_preplan_photos WHERE preplan_id=? ORDER BY created_at DESC",
          )
          .bind(String(matched.plan.id))
          .all<Row>(),
        db.prepare("SELECT payload FROM arrival_preplan_records WHERE kind='plan' AND id=?")
          .bind(String(matched.plan.id)).first<{payload:string}>().catch(()=>null),
      ]);
      const visuals = approvedResponseVisuals(
        matched.plan, photos.results, parseJson(snapshot?.payload,null),
      );
      preplan = {
        ...matched.plan,
        footprint: visuals.footprint,
        targetHazardReasons: parseJson<string[]>(
          matched.plan.targetHazardReasons,
          [],
        ),
        features: features.results,
        photos: visuals.photos.map((photo) => ({
          ...photo,
          illustrations:readIllustrations(photo.illustrations),
          url: `/api/field-preplans/photos/${photo.id}`,
        })),
      };
      try {
        const preplanId = String(matched.plan.id);
        const [
          levels,
          spaces,
          alerts,
          hazmat,
          hazmatZones,
          hoseLays,
          assets,
          revision,
        ] = await Promise.all([
          db
            .prepare(
              "SELECT id,name,short_label shortLabel,layer_type layerType,sort_order sortOrder,is_default isDefault FROM field_preplan_levels WHERE preplan_id=? AND archived=0 AND respond_visible=1 ORDER BY sort_order,name",
            )
            .bind(preplanId)
            .all<Row>(),
          db
            .prepare(
              "SELECT id,level_id levelId,display_name name,room_number roomNumber,aliases,cad_keywords cadKeywords,space_type spaceType,geometry,coordinate_space coordinateSpace,access_notes accessNotes,fire_protection_notes fireProtectionNotes,hazards FROM field_preplan_spaces WHERE preplan_id=? AND archived=0 ORDER BY display_name",
            )
            .bind(preplanId)
            .all<Row>(),
          db
            .prepare(
              "SELECT id,level_id levelId,space_id spaceId,alert_type alertType,title,instructions message,severity,effective_at effectiveAt,expires_at expiresAt,expiration_action expirationAction,verified_at verifiedAt FROM field_preplan_alerts WHERE preplan_id=? AND archived=0 AND pin_to_respond=1 ORDER BY severity DESC,created_at DESC",
            )
            .bind(preplanId)
            .all<Row>(),
          db
            .prepare(
              "SELECT id,level_id levelId,space_id spaceId,un_na_number unNumber,chemical_name materialName,erg_guide_number ergGuideNumber,quantity,quantity_unit quantityUnit,physical_state physicalState,container_type storageType,exact_location exactLocation,nfpa_health nfpaHealth,nfpa_flammability nfpaFlammability,nfpa_instability nfpaInstability,nfpa_special nfpaSpecial,date_verified dateVerified,notes,effective_at effectiveAt,expires_at expiresAt,expiration_action expirationAction FROM field_preplan_hazmat WHERE preplan_id=? AND archived=0 ORDER BY chemical_name",
            )
            .bind(preplanId)
            .all<Row>(),
          db
            .prepare(
              "SELECT id,hazmat_id hazmatId,level_id levelId,zone_type zoneType,geometry_type geometryType,geometry,label,radius_feet radiusFeet,fill_color fillColor,line_color lineColor,opacity,effective_at effectiveAt,expires_at expiresAt FROM field_preplan_hazmat_zones WHERE preplan_id=? AND archived=0 ORDER BY zone_type,label",
            )
            .bind(preplanId)
            .all<Row>(),
          db
            .prepare(
              "SELECT lay.id,lay.level_id levelId,lay.name,lay.source_hydrant_id sourceHydrantId,hydrant.hydrant_number sourceHydrantNumber,hydrant.address sourceHydrantAddress,hydrant.service_status sourceHydrantStatus,lay.total_distance_feet totalDistanceFeet,lay.hose_size_inches hoseSizeInches,lay.recommended_hose_feet recommendedHoseFeet,lay.supply_line_label supplyLineLabel,lay.apparatus_capacity_feet apparatusCapacityFeet,lay.path,lay.notes FROM field_preplan_hose_lays lay LEFT JOIN field_hydrants hydrant ON hydrant.id=lay.source_hydrant_id WHERE lay.preplan_id=? AND lay.archived=0 ORDER BY lay.name",
            )
            .bind(preplanId)
            .all<Row>(),
          db
            .prepare(
              "SELECT id,hazmat_id hazmatId,level_id levelId,category,original_filename filename,mime_type contentType,caption,pin_to_respond pinToRespond,created_at createdAt FROM field_preplan_assets WHERE preplan_id=? AND archived=0 ORDER BY pin_to_respond DESC,sort_order,created_at DESC",
            )
            .bind(preplanId)
            .all<Row>(),
          db
            .prepare(
              "SELECT revision_number revisionNumber,created_at publishedAt FROM field_preplan_revisions WHERE preplan_id=? AND publication_status='published' ORDER BY revision_number DESC LIMIT 1",
            )
            .bind(preplanId)
            .first<Row>(),
        ]);
        timeCandidates.push(...alerts.results, ...hazmat.results, ...hazmatZones.results);
        const roomCandidates = spaces.results.map((space) => ({
          id: String(space.id),
          name: String(space.name),
          aliases: [
            ...parseJson<string[]>(space.aliases, []),
            ...parseJson<string[]>(space.cadKeywords, []),
          ],
          levelId: String(space.levelId || ""),
        }));
        operational = {
          levels: levels.results,
          spaces: spaces.results.map((space) => ({
            ...space,
            aliases: parseJson<string[]>(space.aliases, []),
            cadKeywords: parseJson<string[]>(space.cadKeywords, []),
            geometry: parseJson<unknown>(space.geometry, []),
          })),
          alerts: alerts.results
            .filter((item) =>
              isOperationallyVisible({
                effectiveAt: String(item.effectiveAt || ""),
                expiresAt: String(item.expiresAt || ""),
                expirationAction: item.expirationAction as never,
              }),
            )
            .map((item) => ({
              ...item,
              expiredUnverified:
                item.expirationAction === "require_verification" &&
                Boolean(item.expiresAt) &&
                new Date(String(item.expiresAt)).getTime() <= Date.now(),
            })),
          hazmat: hazmat.results.filter((item) =>
            isOperationallyVisible({
              effectiveAt: String(item.effectiveAt || ""),
              expiresAt: String(item.expiresAt || ""),
              expirationAction: item.expirationAction as never,
            }),
          ),
          hazmatZones: hazmatZones.results
            .filter((item) =>
              isOperationallyVisible({
                effectiveAt: String(item.effectiveAt || ""),
                expiresAt: String(item.expiresAt || ""),
              }),
            )
            .map((item) => ({
              ...item,
              geometry: parseJson<unknown>(item.geometry, null),
            })),
          hoseLays: hoseLays.results.map((item) => ({
            ...item,
            route: parseJson<unknown[]>(item.path, []),
          })),
          assets: assets.results,
          construction: constructionProfile(matched.plan.constructionProfile),
          occupancy: occupancyProfile(matched.plan.occupancyProfile),
          revision,
          roomMatch: matchCadRoom(
            `${activeCall.narrative || ""} ${activeCall.address || ""}`,
            roomCandidates,
          ),
        };
      } catch {
        operational = null;
      }
    }

    const receiptRows = String(activeCall.reportNumber || "")
      ? await db
          .prepare(
            "SELECT event_type eventType,normalized_payload normalizedPayload,status,received_at receivedAt FROM cad_inbound_receipts WHERE external_incident_id=? ORDER BY datetime(received_at) DESC LIMIT 8",
          )
          .bind(String(activeCall.reportNumber))
          .all<Row>()
      : { results: [] as Row[] };
    const cadUpdates = receiptRows.results.map((row) => {
      const normalized = parseJson<Row>(row.normalizedPayload, {});
      return {
        eventType: row.eventType,
        status: row.status,
        receivedAt: row.receivedAt,
        narrative: normalized.narrative || normalized.notes || "",
        respondingUnits: normalized.respondingUnits || normalized.units || "",
      };
    });
    if (
      !cadUpdates.length &&
      (activeCall.narrative || activeCall.respondingUnits)
    ) {
      cadUpdates.push({
        eventType: "Current dispatch",
        status: "processed",
        receivedAt: activeCall.receivedAt,
        narrative: activeCall.narrative || "",
        respondingUnits: activeCall.respondingUnits || "",
      });
    }
    const [boxRows, hydrantRows] = await Promise.all([
      db
        .prepare(
          "SELECT id,title,address,box_number boxNumber,access_notes accessNotes,status,department FROM box_cards WHERE status='Active' ORDER BY updated_at DESC",
        )
        .all<Row>(),
      db
        .prepare(
          "SELECT id,hydrant_number hydrantNumber,address,latitude,longitude,service_status serviceStatus FROM field_hydrants WHERE service_status<>'archived'",
        )
        .all<Row>(),
    ]);
    const callAddress = normalizeResponseAddress(
      String(activeCall.address || ""),
    );
    const point =
      activeCall.latitude != null && activeCall.longitude != null
        ? {
            latitude: Number(activeCall.latitude),
            longitude: Number(activeCall.longitude),
          }
        : matched
          ? {
              latitude: Number(matched.plan.latitude),
              longitude: Number(matched.plan.longitude),
            }
          : null;
    const suggestedBoxCardId = suggestedStickneyBoxCard({
      callType: activeCall.callType,
      category: activeCall.category,
      address: activeCall.address,
      longitude: point?.longitude,
    });
    const boxCard =
      (suggestedBoxCardId
        ? boxRows.results.find(
            (card) =>
              card.id === suggestedBoxCardId && card.department === "Stickney",
          )
        : undefined) ??
      (callAddress
        ? boxRows.results.find(
            (card) =>
              normalizeResponseAddress(String(card.address || "")) ===
              callAddress,
          )
        : undefined) ??
      null;
    const nearestHydrants = point
      ? hydrantRows.results
          .map((hydrant) => ({
            ...hydrant,
            distanceFeet: Math.round(
              distanceFeet(point, {
                latitude: Number(hydrant.latitude),
                longitude: Number(hydrant.longitude),
              }),
            ),
          }))
          .toSorted((a, b) => a.distanceFeet - b.distanceFeet)
          .slice(0, 3)
      : [];

    return packetResponse(
      {
        activeCall,
        activeCalls,
        selectionUnavailable,
        preplan,
        operational,
        match: matched
          ? {
              method: matched.method,
              distanceFeet: Math.round(matched.distanceFeet),
            }
          : null,
        cadUpdates,
        recentCalls,
        boxCard,
        nearestHydrants,
        apparatusFilter: apparatus || null,
        departmentId,
        generatedAt: new Date().toISOString(),
      },
    );
  } catch (error) {
    return Response.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Unable to load the response workspace.",
      },
      { status: 500 },
    );
  }
}

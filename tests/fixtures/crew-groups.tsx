import React from "react";
import { createRoot } from "react-dom/client";
import CrewGroups from "../../app/crew-groups";
import "../../app/globals.css";
import "../../app/portal-contrast.css";
import type { CrewWorkspace } from "../../app/crew-groups-model";
const group = "10000000-0000-4000-8000-000000000001",
  order = "20000000-0000-4000-8000-000000000001",
  rig = "30000000-0000-4000-8000-000000000001";
const params = new URLSearchParams(location.search);
let failure = params.has("failure");
let phoneRegistered = !params.has("expired");
const fixtureKey = new Uint8Array(65);
fixtureKey[0] = 4;
const fixturePublicKey = btoa(String.fromCharCode(...fixtureKey))
  .replace(/=/g, "")
  .replace(/\+/g, "-")
  .replace(/\//g, "_");
if (params.has("phone")) {
  const phone = params.get("phone");
  Object.defineProperty(navigator, "userAgent", {
    configurable: true,
    value:
      phone === "android" ? "Fixture Android Chrome" : "Fixture iPhone Safari",
  });
  Object.defineProperty(navigator, "maxTouchPoints", {
    configurable: true,
    value: 5,
  });
  Object.defineProperty(navigator, "standalone", {
    configurable: true,
    value: phone !== "ios-browser",
  });
  Object.defineProperty(window, "Notification", {
    configurable: true,
    value: { permission: "granted", requestPermission: async () => "granted" },
  });
  Object.defineProperty(window, "PushManager", {
    configurable: true,
    value: function () {},
  });
  const subscription = {
    endpoint: "https://fcm.googleapis.com/fixture-only",
    options: { applicationServerKey: fixtureKey.buffer },
    unsubscribe: async () => true,
    toJSON() {
      return {
        endpoint: this.endpoint,
        keys: { p256dh: "fixture-only", auth: "fixture-only" },
      };
    },
  };
  const registration = {
    pushManager: {
      getSubscription: async () => subscription,
      subscribe: async () => subscription,
    },
  };
  Object.defineProperty(navigator, "serviceWorker", {
    configurable: true,
    value: {
      register: async () => registration,
      ready: Promise.resolve(registration),
    },
  });
}
const data: CrewWorkspace = {
  groups: [
    {
      id: group,
      name: "Fixture radio team",
      topics: ["radios"],
      events: ["deficiency", "overdue", "repair", "check", "inventory"],
      actions: [
        "progress",
        "scheduled",
        "repaired",
        "replaced",
        "out_of_service",
        "retired",
      ],
      members: ["fixture-a"],
      active: true,
      version: 1,
      preference: null,
    },
  ],
  employees: [
    { id: "fixture-a", name: "Fixture Member A", eligible: true, device: true },
    {
      id: "fixture-b",
      name: "Fixture Member B",
      eligible: false,
      device: false,
    },
  ],
  work: [
    {
      id: order,
      apparatus_id: rig,
      apparatus: "Fixture engine",
      equipment_id: "40000000-0000-4000-8000-000000000001",
      equipment: "Fixture portable radio",
      summary: "Fixture radio issue",
      topics: ["radios"],
      version: "a".repeat(32),
      status: "new",
      due_at: null,
      crew_log: null,
      verification: null,
    },
  ],
  items: [
    {
      id: "40000000-0000-4000-8000-000000000002",
      name: "Fixture replacement radio",
      equipment_category: "equipment",
      apparatus_id: rig,
    },
  ],
  routes: Array.from({ length: 33 }, (_, index) => ({
    id: "40000000-0000-4000-8000-" + String(index + 1).padStart(12, "0"),
    kind: "equipment" as const,
    name:
      index < 2
        ? "Fixture R.I.T. bag " + (index + 1)
        : "Fixture portable radio " + index,
    apparatus: index === 1 ? "Fixture truck" : "Fixture engine",
    location: "Cab",
    identifier: null,
    owner: null,
    topic: index < 2 ? "airpacks" : "radios",
    version: "a".repeat(32),
    issues: index === 0 ? 1 : 0,
    checks: ["daily"],
  })),
  updates: [],
  employeeId: "fixture-a",
  canManage: !params.has("member"),
  canManageWork: false,
  canSetupInventory: !params.has("member"),
  delivery: { push: true, email: false },
};
const writes: unknown[] = [];
window.fetch = async (input, init) => {
  const url = String(input);
  if (params.has("phone") && url === "/api/push/subscriptions") {
    if (init?.method === "POST") {
      const b = JSON.parse(String(init.body));
      if (b.action === "check")
        return Response.json({ registered: phoneRegistered });
      phoneRegistered = true;
      return Response.json({ subscribed: true });
    }
    if (init?.method === "DELETE") {
      phoneRegistered = false;
      return Response.json({ subscribed: false });
    }
    return Response.json({
      configured: true,
      publicKey: fixturePublicKey,
      required: false,
    });
  }
  if (params.has("phone") && url === "/api/push/test") {
    writes.push(JSON.parse(String(init?.body)));
    document.getElementById("fixture-writes")!.textContent = JSON.stringify(
      writes,
      null,
      2,
    );
    return Response.json({ accepted: 1, received: false });
  }
  if (url !== "/api/crew-groups")
    throw Error("Isolated fixture blocks every other endpoint");
  if (init?.method === "POST") {
    const body = JSON.parse(String(init.body));
    writes.push(body);
    document.getElementById("fixture-writes")!.textContent = JSON.stringify(
      writes,
      null,
      2,
    );
    if (failure) {
      failure = false;
      return Response.json(
        { error: "Simulated lost connection. Your selections are still here." },
        { status: 503 },
      );
    }
    if (body.action === "assign") {
      for (const i of data.routes || [])
        if (body.items.some((v: { id: string }) => v.id === i.id)) {
          i.owner = body.groupId;
          i.topic = i.owner
            ? "group:" + i.owner
            : i.name.includes("R.I.T.")
              ? "airpacks"
              : "radios";
        }
    }
    if (body.action === "group") {
      data.groups[0] = {
        ...data.groups[0],
        ...body,
        version: data.groups[0].version + 1,
      };
    }
    if (body.action === "preference")
      data.groups[0].preference = {
        ...body,
        version: (data.groups[0].preference?.version || 0) + 1,
      };
    if (body.action === "work") {
      data.work[0].crew_log = [
        {
          by: "Fixture Member A",
          at: new Date().toISOString(),
          action: body.op,
          note: body.note,
        },
      ];
      data.work[0].status = ["repaired", "replaced"].includes(body.op)
        ? "completed"
        : "in_progress";
      data.work[0].version = "b".repeat(32);
    }
    return Response.json({ saved: true });
  }
  if (params.has("phone")) data.delivery.email = true;
  return Response.json(data);
};
createRoot(document.getElementById("root")!).render(
  <>
    <p style={{ padding: 12, background: "#fff0aa", color: "#111" }}>
      ISOLATED TEST — fictional records. No real data or messages.
    </p>
    <div className="app-shell sidebar-collapsed">
      <main
        className="workspace"
        style={{ maxWidth: 1100, margin: "auto", padding: 12 }}
      >
        <section id="portal-workspace">
          <CrewGroups
            personal={params.has("member")}
            preview={params.has("preview")}
          />
        </section>
      </main>
    </div>
    <details>
      <summary>Fixture requests</summary>
      <pre id="fixture-writes">[]</pre>
    </details>
  </>,
);

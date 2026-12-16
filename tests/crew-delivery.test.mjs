import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import ts from "typescript";

function load(path, imports = {}, globals = {}) {
  const mod = { exports: {} };
  vm.runInNewContext(
    ts.transpileModule(readFileSync(new URL(path, import.meta.url), "utf8"), {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2022,
      },
    }).outputText,
    {
      module: mod,
      exports: mod.exports,
      require: (name) => {
        if (!(name in imports)) throw Error("Unexpected import " + name);
        return imports[name];
      },
      Response,
      Request,
      Buffer,
      URL,
      AbortSignal,
      Uint8Array,
      crypto,
      process: { env: {} },
      ...globals,
    },
  );
  return mod.exports;
}
const mailEnv = {
  AUTH_EMAIL_FROM: "Fixture Department <alerts@fixture.invalid>",
  RESEND_API_KEY: "fixture-key",
  NOTIFICATION_EMAIL_ENABLED: "true",
};
function mailFixture({
  env = mailEnv,
  jobs = [],
  fetch = async () => Response.json({ id: "fixture-receipt" }),
  domainFetch = async () =>
    Response.json({ data: [{ name: "fixture.invalid", status: "verified" }] }),
} = {}) {
  let finished = [];
  const db = {
    prepare: (sql) => ({
      first: async () => ({ count: 0 }),
      bind: (...args) => ({
        all: async () => ({
          results: jobs
            .filter((job) => job.channel !== "email" || args[0])
            .map((job) => ({ job })),
        }),
        first: async () => {
          if (sql.includes("crew_finish"))
            finished = JSON.parse(Buffer.from(args[0], "base64").toString());
          return { saved: true };
        },
      }),
    }),
  };
  const worker = load(
    "../app/crew-notifications.ts",
    {
      "server-only": {},
      "next/server": { after: () => {} },
      "./background-database": { backgroundDatabase: () => db },
      "./cad-push": {
        webPushPublicConfig: () => ({ configured: true }),
        deliverSchedulerPush: async () => {},
      },
    },
    {
      process: { env },
      fetch: (url, init) =>
        url.includes("/domains") ? domainFetch(url, init) : fetch(url, init),
    },
  );
  return { worker, finished: () => finished };
}
test("group email uses the saved department sender, supports display names, and remains opt-in enabled", () => {
  const { worker } = mailFixture();
  assert.equal(worker.crewEmailSender().address, "alerts@fixture.invalid");
  assert.equal(worker.crewDeliveryConfig().email, true);
  for (const env of [
    { ...mailEnv, NOTIFICATION_EMAIL_ENABLED: "false" },
    { ...mailEnv, RESEND_API_KEY: "" },
    { ...mailEnv, AUTH_EMAIL_FROM: "bad\r\nBcc: other@fixture.invalid" },
    { ...mailEnv, AUTH_EMAIL_FROM: "one@fixture.invalid, two@fixture.invalid" },
  ])
    assert.equal(mailFixture({ env }).worker.crewDeliveryConfig().email, false);
  assert.equal(
    mailFixture({
      env: { ...mailEnv, NOTIFICATION_EMAIL_FROM: "group@fixture.invalid" },
    }).worker.crewEmailSender().address,
    "group@fixture.invalid",
  );
});
test("read-only provider check verifies the exact sender domain without leaking credentials", async () => {
  const { worker } = mailFixture({
    domainFetch: async (url, init) => {
      assert.equal(url, "https://api.resend.com/domains");
      assert.equal(init.redirect, "error");
      return Response.json({
        data: [{ name: "fixture.invalid", status: "verified" }],
      });
    },
  });
  const status = await worker.inspectCrewEmail();
  assert.equal(status.provider, "verified");
  assert.equal(JSON.stringify(status).includes("fixture-key"), false);
  assert.equal(JSON.stringify(status).includes("alerts@"), false);
  for (const [fetch, expected] of [
    [
      async () =>
        Response.json({
          data: [{ name: "other.invalid", status: "verified" }],
        }),
      "unverified",
    ],
    [async () => new Response(null, { status: 403 }), "unavailable"],
    [
      async () => {
        throw Error("offline");
      },
      "unavailable",
    ],
  ])
    assert.equal(
      (await mailFixture({ domainFetch: fetch }).worker.inspectCrewEmail())
        .provider,
      expected,
    );
});
test("email delivery addresses one queued verified account and requires a real provider receipt", async () => {
  const job = {
    id: crypto.randomUUID(),
    lease: crypto.randomUUID(),
    channel: "email",
    eventId: crypto.randomUUID(),
    title: "Fixture repair",
    body: "Fixture update",
    email: "member@fixture.invalid",
  };
  const fixture = mailFixture({
    jobs: [job],
    fetch: async (url, init) => {
      assert.equal(url, "https://api.resend.com/emails");
      const body = JSON.parse(init.body);
      assert.deepEqual(body.to, ["member@fixture.invalid"]);
      assert.equal(body.from, mailEnv.AUTH_EMAIL_FROM);
      assert.match(
        body.text,
        /https:\/\/stickney-firehouse-manager.vercel.app\/\?display=portal&page=my-account&crew=work/,
      );
      assert.equal(init.headers["Idempotency-Key"], job.id);
      return Response.json({ id: "provider-receipt" });
    },
  });
  assert.equal((await fixture.worker.runCrewNotifications()).accepted, 1);
  assert.equal(fixture.finished()[0].status, 201);
  for (const fetch of [
    async () => Response.json({}),
    async () => {
      throw Error("offline");
    },
    async () => new Response(null, { status: 503 }),
  ]) {
    const f = mailFixture({ jobs: [job], fetch });
    assert.equal((await f.worker.runCrewNotifications()).accepted, 0);
    assert.notEqual(f.finished()[0].status, 201);
  }
});
test("Apple setup detection covers iPhone and iPad desktop mode, but not ordinary Macs", () => {
  const model = load("../app/push-device-model.ts");
  assert.equal(model.appleMobileDevice("iPhone"), true);
  assert.equal(model.appleMobileDevice("Macintosh", 5), true);
  assert.equal(model.appleMobileDevice("Macintosh", 0), false);
  assert.equal(model.appleMobileDevice("Android", 5), false);
});
test("stale push keys require reconnecting; an active worker is awaited with timeout recovery", async () => {
  const timers = new Map();
  let id = 0;
  const model = load(
    "../app/push-device-model.ts",
    {},
    {
      setTimeout: (fn) => {
        timers.set(++id, fn);
        return id;
      },
      clearTimeout: (key) => timers.delete(key),
    },
  );
  const key = new Uint8Array([1, 2, 3]);
  assert.equal(
    model.subscriptionKeyMatches(
      { options: { applicationServerKey: key.buffer } },
      key,
    ),
    true,
  );
  assert.equal(
    model.subscriptionKeyMatches(
      { options: { applicationServerKey: new Uint8Array([3, 2, 1]).buffer } },
      key,
    ),
    false,
  );
  assert.equal(model.subscriptionKeyMatches({ options: {} }, key), false);
  const registration = { active: true };
  assert.equal(
    await model.readyPushWorker({ ready: Promise.resolve(registration) }),
    registration,
  );
  assert.equal(timers.size, 0);
  const pending = model.readyPushWorker({ ready: new Promise(() => {}) });
  const rejection = assert.rejects(pending, /Phone alerts could not start/);
  for (const fn of timers.values()) fn();
  await rejection;
  assert.equal(timers.size, 0);
});
test("personal group push tests use only the signed-in owned device and the group deep link", async () => {
  let allowed = true,
    owned = true,
    delivered = [];
  const db = {
    prepare: (sql) => ({
      bind: (...values) => ({
        all: async () => {
          assert.match(sql, /WHERE user_id=\? AND department_id=\?/);
          assert.deepEqual(values, ["fixture-user", "fixture-department"]);
          return {
            results: owned
              ? [
                  {
                    id: "fixture-device",
                    endpoint: "https://fcm.googleapis.com/fixture",
                  },
                ]
              : [],
          };
        },
        first: async () => {
          assert.match(sql, /user_id=\? AND department_id=\?/);
          assert.deepEqual(values.slice(1), [
            "fixture-user",
            "fixture-department",
          ]);
          return owned ? { id: "fixture-device", endpoint: values[0] } : null;
        },
        run: async () => ({}),
      }),
    }),
  };
  const api = load("../app/api/push/test/route.ts", {
    "../../../../db/bootstrap": { ensureDatabase: async () => db },
    "../../../cad-push": {
      webPushPublicConfig: () => ({ configured: true }),
      deliverSchedulerPush: async (s, p) => delivered.push({ s, p }),
    },
    "../../../lib/inventory-session": {
      verifyPushRequest: async () => ({
        ok: true,
        context: {
          user: { id: "fixture-user" },
          department: { id: "fixture-department" },
        },
      }),
      sameOriginInventoryRequest: () => allowed,
    },
    "../../../push-subscription-security": { trustedPushEndpoint: () => true },
  });
  const request = () =>
    new Request("https://fixture.invalid/api/push/test", {
      method: "POST",
      body: JSON.stringify({
        endpoint: "https://fcm.googleapis.com/fixture",
        context: "crew",
      }),
    });
  assert.equal((await api.POST(request())).status, 200);
  assert.equal(delivered.length, 1);
  assert.equal(delivered[0].p.kind, "crew");
  assert.match(delivered[0].p.url, /page=my-account&crew=work/);
  const registered = () =>
    new Request("https://fixture.invalid/api/push/test", {
      method: "POST",
      body: JSON.stringify({
        registered: true,
        context: "crew",
        userId: "ignored-other-account",
      }),
    });
  assert.equal((await api.POST(registered())).status, 200);
  assert.equal(delivered.length, 2);
  owned = false;
  assert.equal((await api.POST(registered())).status, 409);
  assert.equal((await api.POST(request())).status, 409);
  allowed = false;
  assert.equal((await api.POST(request())).status, 403);
  assert.equal(delivered.length, 2);
});

test("unverified sender holds email without attempting delivery; admin verification targets only its configured domain", async () => {
  let sent = 0;
  const held = mailFixture({
    jobs: [{ channel: "email" }],
    domainFetch: async () =>
      Response.json({
        data: [{ name: "fixture.invalid", status: "not_started" }],
      }),
    fetch: async () => {
      sent++;
      throw Error("Must not send");
    },
  });
  const result = await held.worker.runCrewNotifications();
  assert.equal(result.emailConfigured, false);
  assert.equal(sent, 0);
  const domainId = crypto.randomUUID(),
    requests = [];
  const f = mailFixture({
    domainFetch: async (url, init) => {
      requests.push({ url, method: init.method });
      return url.endsWith("/verify")
        ? Response.json({ object: "domain" })
        : Response.json({
            data: [
              { id: crypto.randomUUID(), name: "unrelated.invalid" },
              { id: domainId, name: "fixture.invalid", status: "verified" },
            ],
          });
    },
  });
  assert.equal(
    (await f.worker.requestCrewEmailVerification()).provider,
    "verified",
  );
  assert.equal(requests.filter((r) => r.method === "POST").length, 1);
  assert.equal(
    requests.find((r) => r.method === "POST").url,
    `https://api.resend.com/domains/${domainId}/verify`,
  );
});

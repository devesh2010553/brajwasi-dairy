import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { calculate, days } from "./billing.js";
test("Leap years and exact daily price rounding", () => {
  assert.equal(days("2028-02"), 29);
  assert.equal(days("2027-02"), 28);
  assert.equal(
    calculate("2027-01", [
      { day: 1, a: 1500, b: 0, c: 0, d: 500, cprice: 7000, bprice: 9000 },
    ]).amount,
    15000,
  );
});
test("Customer isolation, historical prices, individual PDF, duplicate send guard", async (t) => {
  const server = spawn(process.execPath, ["server.js", "--demo"], {
    env: { ...process.env, PORT: "3789" },
  });
  t.after(() => server.kill());
  await once(server.stdout, "data");
  const base = "http://127.0.0.1:3789/";
  const month = (await (await fetch(base + "config")).json()).today.slice(0, 7);
  const call = (path, id = "u0", body) =>
    fetch(base + "api/" + path, {
      method: body ? "POST" : "GET",
      body: JSON.stringify(body),
      headers: { "Content-Type": "application/json", "x-demo": id },
    });
  const book = async () =>
    (await call("book?month=" + month + "&id=u1")).json();
  const before = await book();
  assert.equal(before.backup, undefined);
  assert.equal((await call("archive.zip?month=" + month)).status, 403);
  for (const name of [
    "cloud",
    "finalize",
    "drive/start",
    "drive/finish",
    "drive/sync",
    "drive/share",
  ])
    assert.equal((await call(name, "u0", { month })).status, 403);
  const jan = "2025-01",
    feb = "2025-02";
  const register = async (m) => (await call("book?month=" + m, "admin")).json();
  const janBill = (await register(jan)).users.find((u) => u.id === "u0");
  const edit = {
    month: jan,
    id: "u0",
    hash: janBill.hash,
    cow: 7000,
    buffalo: 9000,
    changes: [{ day: 31, values: [1000, 0, 0, 500] }],
  };
  assert.equal((await call("month", "admin", edit)).status, 200);
  const january = await register(jan);
  const febBill = (await register(feb)).users.find((u) => u.id === "u0");
  assert.equal(febBill.amount, 0);
  assert.equal(febBill.rows.length, 28);
  assert.equal(
    (
      await call("month", "admin", {
        ...edit,
        month: feb,
        hash: febBill.hash,
        changes: [{ day: 1, values: [0, 2000, 0, 0] }],
      })
    ).status,
    200,
  );
  const finalJan = (await register(jan)).users.find((u) => u.id === "u0");
  assert.equal(finalJan.amount, 11500);
  assert.equal(finalJan.rows[30].amount, 11500);
  assert.equal(
    (await register(feb)).users.find((u) => u.id === "u0").amount,
    18000,
  );
  assert.equal(
    (
      await call("finalize", "admin", {
        month: jan,
        version: january.backup.version,
      })
    ).status,
    200,
  );
  assert.equal(
    (
      await call("finalize", "admin", {
        month: feb,
        version: january.backup.version,
      })
    ).status,
    409,
  );
  assert.equal(
    (await call("send", "admin", { month: feb, id: "u0", hash: finalJan.hash }))
      .status,
    400,
  );
  assert.equal(
    (await call("send", "admin", { month: jan, id: "u0", hash: finalJan.hash }))
      .status,
    200,
  );
  assert.equal(
    (await register(feb)).users.find((u) => u.id === "u0").status,
    "Unsent",
  );
  const zip = await call("archive.zip?month=" + jan, "admin");
  assert.equal(
    Buffer.from(await zip.arrayBuffer()).toString("ascii", 0, 2),
    "PK",
  );

  assert.equal((await call("brevo-check", "u0", {})).status, 403);
  assert.equal((await call("brevo-check", "admin", {})).status, 200);
  for (const path of ["announce", "invite", "rates", "customer"])
    assert.equal((await call(path, "u0", {})).status, 403);
  const adminPage = await fetch(base + "adminbd");
  assert.match(await adminPage.text(), /admin.webmanifest/);
  for (const key of ["admin", "dairy"]) {
    const manifest = await (await fetch(base + key + ".webmanifest")).json();
    assert.ok(manifest.icons.some((i) => i.purpose === "maskable"));
    assert.ok(manifest.icons.every((i) => i.src.startsWith("/cow-")));
    assert.equal(manifest.start_url, key === "admin" ? "/adminbd" : "/");
    for (const icon of manifest.icons) {
      const png = Buffer.from(
        await (await fetch(base + icon.src.slice(1))).arrayBuffer(),
      );
      assert.equal(png.readUInt32BE(16), parseInt(icon.sizes));
    }
  }
  assert.equal(
    (await call("announce", "admin", { message: "Morning update" })).status,
    200,
  );
  assert.equal((await book()).announcements[0].message, "Morning update");
  const past = "2025-06";
  const getCustom = async () =>
    (await (await call("book?month=" + past, "u1")).json()).users[0];
  const update = {
    month: past,
    id: "u1",
    hash: (await getCustom()).hash,
    cow: 6500,
    buffalo: 9000,
    changes: [
      { day: 1, values: [1000, 0, 0, 500] },
      { day: 30, values: [0, 1000, 500, 0] },
    ],
  };
  assert.equal(
    (
      await call("month", "admin", {
        ...update,
        changes: [...update.changes, { day: 31, values: null }],
      })
    ).status,
    400,
  );
  assert.equal((await getCustom()).amount, 0);
  assert.equal((await call("month", "admin", update)).status, 200);
  assert.equal((await call("month", "admin", update)).status, 409);
  const custom = await getCustom();
  assert.equal(custom.amount, 23250);
  assert.match(billText(custom, past, custom), /₹232.50/);
  assert.match(billText(custom, past, custom), /Cow ₹65.00/);
  assert.equal(
    (
      await call("month", "admin", {
        ...update,
        hash: custom.hash,
        changes: [{ day: 1, values: null }],
      })
    ).status,
    200,
  );
  assert.equal((await getCustom()).amount, 12250);

  assert.equal((await call("sheets", "u0", { month })).status, 403);
  assert.equal((await call("sheets", "admin", { month })).status, 400);
  assert.equal((await call("book?month=" + month, "unknown")).status, 403);
  assert.equal(before.users.length, 1);
  assert.equal(before.users[0].id, "u0");
  assert.equal((await call("pdf/u1?month=" + month)).status, 403);
  assert.equal((await call("month", "u0", {})).status, 403);
  assert.equal((await call("send", "u0", {})).status, 403);
  const blob = await (await call("pdf/u0?month=" + month)).arrayBuffer();
  assert.equal(Buffer.from(blob).toString("ascii", 0, 4), "%PDF");
  await call("rates", "admin", { cow: 5000, buffalo: 6000 });
  const bill = (await book()).users[0];
  assert.equal(before.users[0].amount, bill.amount);
  const send = () =>
    call("send", "admin", { month, id: bill.id, hash: bill.hash });
  assert.equal((await send()).status, 200);
  assert.equal((await send()).status, 409);
});

import { exportMonth } from "./sheets.js";
test("Sheets creates a monthly tab and refreshes its bounded range using literal customer data", async () => {
  const requests = [];
  const client = {
    request: async (q) => {
      if (q.method === "POST") {
        requests.push(q.data.requests);
        return {};
      }
      return {
        data: {
          sheets: requests.length
            ? [
                {
                  properties: {
                    sheetId: 0,
                    title: "MilkBook 2027-01",
                    gridProperties: { rowCount: 200, columnCount: 12 },
                  },
                },
              ]
            : [],
        },
      };
    },
  };
  const row = {
    day: 1,
    a: 1000,
    b: 0,
    c: 0,
    d: 500,
    cprice: 7000,
    bprice: 9000,
  };
  const user = {
    name: "=1+1",
    email: "demo@example.com",
    status: "Unsent",
    ...calculate("2027-01", [row]),
  };
  for (let i = 0; i < 2; i++)
    await exportMonth("demo", "2027-01", [user], client);
  assert.equal(requests[0][0].addSheet.properties.title, "MilkBook 2027-01");
  const update = requests[1][1].updateCells;
  assert.equal(update.range.sheetId, 0);
  assert.equal(update.range.endRowIndex, 200);
  assert.equal(update.range.endColumnIndex, 10);
  assert.equal(update.rows.length, 5);
  assert.equal(update.rows[1].values[0].userEnteredValue.stringValue, "=1+1");
  assert.equal(update.rows[4].values[9].userEnteredValue.numberValue, 115);
});

import { billText } from "./messages.js";
import { verifySession } from "./identity.js";
test("Firebase session handling distinguishes invalid tokens and unavailable verification", async () => {
  assert.equal((await verifySession(null)).status, 401);
  assert.equal(
    (await verifySession("Bearer example", async () => ({ uid: "customer" })))
      .uid,
    "customer",
  );
  for (const [code, status] of [
    ["auth/id-token-expired", 401],
    ["auth/id-token-revoked", 401],
    ["auth/user-disabled", 401],
    ["auth/insufficient-permission", 503],
  ]) {
    const result = await verifySession("Bearer sample", async () => {
      throw Object.assign(Error("private"), { code });
    });
    assert.equal(result.status, status);
    assert.ok(!result.error.includes("private"));
  }
});

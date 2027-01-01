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
  assert.equal((await call("sheets", "u0", { month })).status, 403);
  assert.equal((await call("sheets", "admin", { month })).status, 400);
  assert.equal((await call("book?month=" + month, "unknown")).status, 403);
  assert.equal(before.users.length, 1);
  assert.equal(before.users[0].id, "u0");
  assert.equal((await call("pdf/u1?month=" + month)).status, 403);
  assert.equal((await call("entry", "u0", {})).status, 403);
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

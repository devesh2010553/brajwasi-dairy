import test from "node:test";
import assert from "node:assert/strict";
import {
  registerRequests,
  validateFile,
  vault,
  writeRegister,
  ensureFile,
  workbooks,
} from "./workbooks.js";
import { calculate } from "./billing.js";
import { demoDatabase } from "./storage.js";
const owner = { role: "owner", type: "user" };
const person = { name: "=Sample", email: "customer@example.org" };
const entry = {
  day: 31,
  a: 1000,
  b: 4000,
  c: 0,
  d: 0,
  cprice: 6500,
  bprice: 8500,
};
test("January statement preserves custom rates, null days, zero days and totals", () => {
  const jan = "2027-01",
    bill = {
      ...person,
      ...calculate(jan, [entry, { ...entry, day: 1, a: 0, b: 0 }]),
    };
  const req = registerRequests(jan, bill, [{ sheetId: 0, title: "Sheet1" }]);
  assert.equal(req[0].updateSheetProperties.properties.title, "Jan 2027");
  const rows = req[1].updateCells.rows;
  assert.equal(rows.length, 34);
  assert.deepEqual(rows[0].values[1].userEnteredValue, {
    stringValue: person.name,
  });
  assert.equal(rows[2].values[7].userEnteredValue.numberValue, 0);
  assert.equal(rows[3].values[7].userEnteredValue, undefined);
  assert.deepEqual(
    rows[32].values.map((x) => Object.values(x.userEnteredValue)[0]),
    ["2027-01-31", 1, 4, 0, 0, 65, 85, 405],
  );
  assert.equal(rows[33].values[7].userEnteredValue.numberValue, 405);
  assert.ok(!JSON.stringify(req).includes(person.email));
});
test("February gets a new tab and a January edit targets only January", async () => {
  const tabs = [{ sheetId: 0, title: "Jan 2027" }],
    ids = [];
  const client = {
    async request({ url, data }) {
      assert.ok(url.includes("/spreadsheets/id1"));
      if (!data)
        return { data: { sheets: tabs.map((properties) => ({ properties })) } };
      if (data.requests[0].addSheet)
        tabs.push(data.requests[0].addSheet.properties);
      ids.push(data.requests[1].updateCells.range.sheetId);
      return { data: {} };
    },
  };
  for (const m of ["2027-02", "2027-01", "2027-02"])
    await writeRegister(client, "id1", m, { ...person, ...calculate(m, []) });
  assert.equal(tabs.length, 2);
  assert.equal(tabs[1].title, "Feb 2027");
  assert.deepEqual(ids, [tabs[1].sheetId, 0, tabs[1].sheetId]);
});
test("Duplicate names get separate files and retries reuse the correct file", async () => {
  const pool = [];
  const client = {
    async request({ params, data }) {
      if (data) {
        assert.deepEqual(data.parents, ["private"]);
        pool.push({
          ...data,
          id: String(pool.length),
          ownedByMe: true,
          permissions: [owner],
        });
        return { data: pool.at(-1) };
      }
      return {
        data: {
          files: pool.filter((f) =>
            params.q.includes("'" + f.appProperties.dairyKey + "'"),
          ),
        },
      };
    },
  };
  for (const key of ["one", "two", "one"])
    await ensureFile(client, key, "same", "private");
  assert.equal(pool.length, 2);
  const f = pool[0];
  assert.throws(() => validateFile(f, "two"));
  const reader = { role: "reader", type: "user", emailAddress: person.email };
  f.permissions.push(reader);
  validateFile(f, "one", person.email);
  assert.throws(() => validateFile(f, "one", "other@example.org"));
  assert.throws(() => validateFile(f, "one"));
  reader.role = "writer";
  assert.throws(() => validateFile(f, "one", person.email));
});
test("OAuth uses restricted file scope, offline access and PKCE. Token is encrypted.", async () => {
  const db = demoDatabase(),
    env = {
      APP_URL: "https://example.org/",
      DRIVE_CLIENT_ID: "client",
      DRIVE_CLIENT_SECRET: "secret",
      DRIVE_TOKEN_KEY: "a".repeat(32),
    };
  const book = workbooks({ db, env });
  const { url, state } = await book.begin();
  const p = new URL(url).searchParams;
  assert.equal(p.get("redirect_uri"), "https://example.org/adminbd");
  assert.equal(p.get("state"), state);
  assert.equal(p.get("access_type"), "offline");
  assert.equal(p.get("code_challenge_method"), "S256");
  assert.ok(p.get("code_challenge"));
  assert.equal(
    p.get("scope"),
    "https://www.googleapis.com/auth/drive.file openid email",
  );
  const box = vault(env.DRIVE_TOKEN_KEY),
    sealed = box.seal("token-value");
  assert.ok(!sealed.includes("token-value"));
  assert.equal(box.open(sealed), "token-value");
  assert.throws(() => vault("other").open(sealed));
  await book.queue("one", "2027-01");
  await book.queue("one", "2027-02");
  await book.queue("one", "2027-01");
  assert.equal(db.collection("driveJobs").find().toArray().length, 2);
});

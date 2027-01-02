import { test } from "node:test";
import assert from "node:assert/strict";
import { Writable } from "node:stream";
import {
  indiaDate,
  canFinalize,
  sheetBackups,
  uploadBill,
  version,
} from "./backups.js";
import { demoDatabase } from "./storage.js";
import { calculate } from "./billing.js";
import { sheetRequests } from "./sheets.js";
const january = "2027-01",
  february = "2027-02";
const user = {
  name: "Asha",
  email: "demo@example.org",
  hash: "testhash",
  status: "Unsent",
  ...calculate(january, [
    { day: 31, a: 1000, b: 0, c: 0, d: 0, cprice: 7000, bprice: 9000 },
  ]),
};
test("India calendar closes January on day 31 and opens a separate February", () => {
  assert.equal(indiaDate(Date.parse("2027-01-31T18:29:59Z")), "2027-01-31");
  assert.equal(indiaDate(Date.parse("2027-01-31T18:30:00Z")), "2027-02-01");
  assert.equal(canFinalize(january, "2027-01-30"), false);
  assert.equal(canFinalize(january, "2027-01-31"), true);
  assert.equal(canFinalize(january, "2027-02-01"), true);
  assert.equal(canFinalize(february, "2027-02-01"), false);
  assert.equal(canFinalize("2028-02", "2028-02-28"), false);
});
test("Failed Sheets jobs survive a restart. A later edit remains queued and final copies are versioned", async () => {
  const db = demoDatabase(),
    writes = [];
  let fail = true,
    concurrent = false,
    backup;
  function start() {
    return sheetBackups({
      db,
      sheetId: "demo",
      statements: async () => [user],
      write: async (_, m, list, client, title) => {
        if (fail) throw Error("Offline");
        if (concurrent) {
          concurrent = false;
          await backup.queue(m);
        }
        writes.push([m, title]);
      },
    });
  }
  backup = start();
  await backup.queue(january);
  assert.equal(await backup.sync(january), false);
  assert.equal((await backup.status(january)).state, "Retry pending");
  fail = false;
  backup = start();
  concurrent = true;
  await backup.sync(january);
  assert.equal((await backup.status(january)).state, "Retry pending");
  await backup.sync(january);
  assert.equal((await backup.status(january)).state, "Synced");
  const title = await backup.finalize(january, [user]);
  assert.notEqual(
    title,
    await backup.finalize(january, [{ ...user, hash: "changed" }]),
  );
  assert.equal(title, "Final 2027-01 " + version([user]).slice(0, 12));
  const requests = sheetRequests(january, [user], null, title);
  assert.equal(requests[0].addSheet.properties.title, title);
  const rows = requests[1].updateCells.rows;
  assert.equal(rows.length, 35);
  assert.equal(rows.at(-1).values[0].userEnteredValue.stringValue, user.name);
  assert.equal(
    rows.at(-1).values[2].userEnteredValue.stringValue,
    "2027-01-31",
  );
  assert.equal(rows.at(-1).values[9].userEnteredValue.numberValue, 70);
});
test("Cloudinary uploads use private raw PDFs with no customer information in the public ID", async () => {
  const uploader = {
    upload_stream(opts, cb) {
      assert.equal(opts.resource_type, "raw");
      assert.equal(opts.type, "authenticated");
      assert.equal(opts.overwrite, false);
      return new Writable({
        write(buf, _, done) {
          assert.equal(buf.toString("ascii", 0, 4), "%PDF");
          done();
        },
        final(done) {
          cb(null, opts);
          done();
        },
      });
    },
  };
  assert.equal(
    await uploadBill(january, user, {}, uploader),
    "brajwasi-dairy/bills/2027-01/testhash.pdf",
  );
});

import { sheetIssue } from "./sheets.js";
test("Sheets failures distinguish API activation from missing sharing and hide sensitive details", async () => {
  const err = {
    response: {
      status: 403,
      data: { error: { message: "forbidden secret-token" } },
    },
  };
  assert.match(sheetIssue(err), /Editor/);
  assert.doesNotMatch(sheetIssue(err), /secret-token/);
  const b = sheetBackups({
    db: demoDatabase(),
    sheetId: "test",
    statements: async () => [user],
    write: async () => {
      throw err;
    },
  });
  await b.queue(january);
  await b.sync(january);
  assert.match((await b.status(january)).issue, /Editor/);
  err.response.data.error.details = [{ reason: "SERVICE_DISABLED" }];
  assert.match(sheetIssue(err), /Enable the Google Sheets API/);
});

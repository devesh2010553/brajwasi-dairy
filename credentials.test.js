import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { generateKeyPairSync } from "node:crypto";
import { configureFirebase, readServiceAccount } from "./identity.js";
import { configureSheets } from "./sheets.js";
import { deleteApp, getApp } from "firebase-admin/app";
test("Firebase and Sheets accept inline or file credentials without including secrets in client config", async (t) => {
  const folder = mkdtempSync(join(tmpdir(), "dairy-test-"));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const filename = join(folder, "test.json");
  const key = generateKeyPairSync("rsa", {
    modulusLength: 2048,
  }).privateKey.export({ type: "pkcs8", format: "pem" });
  const account = {
    type: "service_account",
    project_id: "test-project",
    client_email: "test@example.com",
    private_key: key,
  };
  const json = JSON.stringify(account, null, 2);
  writeFileSync(filename, json, { mode: 0o600 });
  for (const source of [filename, json, JSON.stringify(account)]) {
    const { config, account: loaded } = configureFirebase({
      ADMIN_UID: "test",
      FIREBASE_WEB_CONFIG: JSON.stringify({
        projectId: account.project_id,
        authDomain: "test.example.com",
        apiKey: "example",
      }),
      GOOGLE_APPLICATION_CREDENTIALS: source,
    });
    assert.equal(config.private_key, undefined);
    assert.equal(config.client_email, undefined);
    assert.deepEqual(loaded, account);
    const client = await configureSheets(loaded).getClient();
    assert.equal(client.email, account.client_email);
    await deleteApp(getApp());
  }
  assert.throws(() => readServiceAccount(json, "other"), /different projects/);
  assert.throws(
    () => readServiceAccount("{invalid", "test-project"),
    /complete service account/,
  );
});

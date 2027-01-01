import { test } from "node:test";
import assert from "node:assert/strict";
import { diagnose, explanation, settings } from "./brevo.js";
test("Brevo checks are read-only and do not return private provider data", async () => {
  const env = {
    BREVO_API_KEY: " example-key ",
    BREVO_SENDER: " dairy@example.org ",
  };
  const urls = [];
  const response = await diagnose(env, async (url, options) => {
    urls.push(url);
    assert.equal(options.method, undefined);
    assert.equal(options.body, undefined);
    assert.equal(options.headers["api-key"], "example-key");
    return Response.json(
      url.endsWith("/account")
        ? { relay: { enabled: true } }
        : { senders: [{ email: "dairy@example.org", active: true }] },
    );
  });
  assert.match(response, /sender as active/);
  assert.deepEqual(urls, [
    "https://api.brevo.com/v3/account",
    "https://api.brevo.com/v3/senders",
  ]);
  assert.match(
    settings({ ...env, BREVO_SENDER: "BD <dairy@example.org>" }).error,
    /BREVO_SENDER/,
  );
  const error = explanation(401, {
    message: "unrecognised IP address private@example.org",
  });
  assert.match(error, /Render outbound/);
  assert.ok(!error.includes("private@example.org"));
  assert.match(explanation(401), /BREVO_API_KEY/);
  assert.match(explanation(429), /Rate limit/);
  assert.match(explanation(402), /credits/);
});

import express from "express";
import helmet from "helmet";
import { rateLimit } from "express-rate-limit";
import { connect, demoDatabase, keyFor } from "./storage.js";
import { exportMonth } from "./sheets.js";
import { randomBytes, createHash } from "node:crypto";
import { initializeApp } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import { getMessaging } from "firebase-admin/messaging";
import { calculate, days, pdf, money } from "./billing.js";

const env = process.env,
  demo = process.argv.includes("--demo"),
  app = express();
const config = demo ? {} : JSON.parse(env.FIREBASE_WEB_CONFIG || "{}");
if (!demo) {
  if (!env.ADMIN_UID || !config.apiKey || !config.projectId)
    throw Error("Configure .env first or use npm run demo");
  initializeApp({ projectId: config.projectId });
}
const db = demo ? demoDatabase() : (await connect(env.MONGODB_URI)).db;
const customers = db.collection("customers"),
  entries = db.collection("entries"),
  prices = db.collection("rates"),
  devices = db.collection("devices"),
  mail = db.collection("mail");
await prices.updateOne(
  { _id: "default" },
  { $setOnInsert: { cow: 7000, buffalo: 9000 } },
  { upsert: true },
);
const today = () => new Date(Date.now() + 19800000).toISOString().slice(0, 10);
if (demo) {
  for (const [i, name] of [
    "Aarav Sharma",
    "Meera Singh",
    "Rohan Verma",
    "Priya Gupta",
    "Anil Kumar",
  ].entries()) {
    const uid = "u" + i;
    await customers.insertOne({
      _id: uid,
      id: uid,
      name,
      phone: "900000000" + i,
      email: name.split(" ")[0].toLowerCase() + "@example.com",
      cow: i === 1 ? 6500 : null,
      buffalo: null,
    });
    for (let j = 0; j < 2; j++) {
      const m = new Date(Date.parse(today().slice(0, 7) + "-01") - j * 86400000)
        .toISOString()
        .slice(0, 7);
      for (let d = 1; d <= (j ? days(m) : +today().slice(-2)); d++)
        await entries.insertOne({
          _id: keyFor({ uid, month: m, day: d }),
          uid,
          month: m,
          day: d,
          a: i === 2 ? 0 : 1000,
          b: i === 2 ? 1500 : 0,
          c: 0,
          d: d % 7 ? 500 : 0,
          cprice: i === 1 ? 6500 : 7000,
          bprice: 9000,
        });
    }
  }
}
function check(ok, message = "Invalid input", status = 400) {
  if (!ok) throw Object.assign(Error(message), { status });
}
const rates = () => prices.findOne({ _id: "default" });
const customer = (id) => {
  check(typeof id === "string");
  return customers.findOne({ _id: id });
};
async function statements(m, user) {
  const list = user
    ? [user]
    : (await customers.find().toArray()).sort((a, b) =>
        a.name.localeCompare(b.name),
      );
  const deliveries = await entries
    .find(user ? { uid: user.id, month: m } : { month: m })
    .toArray();
  const grouped = new Map();
  for (const { uid, month, day, a, b, c, d, cprice, bprice } of deliveries) {
    if (!grouped.has(uid)) grouped.set(uid, []);
    grouped.get(uid).push({ uid, month, day, a, b, c, d, cprice, bprice });
  }
  const bills = list.map((u) => statement(u, m, grouped.get(u.id) || []));
  const history = demo
    ? await mail.find().toArray()
    : await mail.find({ _id: { $in: bills.map((b) => b.hash) } }).toArray();
  const statuses = new Map(history.map((r) => [r._id, r.status]));
  return bills.map((b) => ({ ...b, status: statuses.get(b.hash) || "Unsent" }));
}
function statement(user, m, records) {
  const bill = calculate(m, records);
  const hash = createHash("sha256")
    .update(JSON.stringify([user.id, user.email, user.name, m, bill]))
    .digest("hex");
  return {
    ...user,
    customCow: user.cow,
    customBuffalo: user.buffalo,
    ...bill,
    hash,
  };
}
async function push(uid, body) {
  if (demo) return;
  await Promise.allSettled(
    (await devices.find({ uid }).toArray()).map(async ({ token }) => {
      try {
        await getMessaging().send({
          token,
          notification: { title: "MilkBook", body },
        });
      } catch (e) {
        if (e.code === "messaging/registration-token-not-registered")
          await devices.deleteOne({ _id: token, uid });
      }
    }),
  );
}
app.use(
  helmet({
    contentSecurityPolicy: {
      directives: {
        "script-src": [
          "'self'",
          "https://apis.google.com",
          "https://www.gstatic.com",
        ],
        "connect-src": [
          "'self'",
          "https://*.googleapis.com",
          "https://*.firebaseapp.com",
        ],
        "frame-src": [
          "'self'",
          "https://*.firebaseapp.com",
          "https://accounts.google.com",
        ],
        "upgrade-insecure-requests": demo ? null : [],
      },
    },
    crossOriginOpenerPolicy: { policy: "same-origin-allow-popups" },
  }),
);
import { readFileSync } from "node:fs";
app.get("/sw.js", (_, res) =>
  res
    .type("js")
    .send(
      "const WEB_CONFIG=" +
        JSON.stringify(config) +
        ";" +
        readFileSync("worker.js", "utf8"),
    ),
);
app.use(express.static("public"));
for (const file of ["app", "auth", "messaging"])
  app.get("/firebase-" + file + ".js", (_, res) =>
    res.sendFile("node_modules/firebase/firebase-" + file + "-compat.js", {
      root: process.cwd(),
    }),
  );
app.use("/icons", express.static("node_modules/lucide-static/icons"));
app.get("/font", (_, res) =>
  res.sendFile(
    "node_modules/@fontsource-variable/manrope/files/manrope-latin-wght-normal.woff2",
    { root: process.cwd() },
  ),
);
app.get("/config", (_, res) =>
  res.json({ config, demo, today: today(), vapid: env.VAPID_PUBLIC_KEY }),
);
app.use(
  "/api",
  rateLimit({ windowMs: 60000, limit: 600 }),
  express.json({ limit: "12kb" }),
  async (req, res, next) => {
    res.set("Cache-Control", "no-store");
    let uid;
    if (demo) uid = req.headers["x-demo"] || "admin";
    else {
      try {
        uid = (
          await getAuth().verifyIdToken(
            (req.headers.authorization || "").replace(/^Bearer /, ""),
            true,
          )
        ).uid;
      } catch {
        return res.status(401).json({ error: "Please sign in again." });
      }
    }
    req.admin = uid === (demo ? "admin" : env.ADMIN_UID);
    req.uid = uid;
    check(
      req.admin || (req.customer = await customer(uid)),
      "This account has no milk card. Contact the dairy.",
      403,
    );
    next();
  },
);
function month(m) {
  check(typeof m === "string" && /^20\d\d-(0[1-9]|1[012])$/.test(m));
  return m;
}
app.get("/api/book", async (req, res) => {
  const m = month(req.query.month);
  res.json({
    admin: req.admin,
    rates: req.admin ? await rates() : null,
    users: await statements(m, req.customer),
  });
});
app.get("/api/pdf/:id", async (req, res) => {
  const m = month(req.query.month);
  check(req.admin || req.uid === req.params.id, "Access denied", 403);
  const u = await customer(req.params.id);
  check(u);
  res
    .attachment("MilkBook-" + m + ".pdf")
    .send(await pdf(u.name, m, (await statements(m, u))[0]));
});
app.post("/api/device", async (req, res) => {
  const { token, remove } = req.body;
  check(typeof token === "string" && token.length > 20 && token.length < 4096);
  if (remove) await devices.deleteOne({ _id: token, uid: req.uid });
  else
    await devices.updateOne(
      { _id: token },
      { $set: { token, uid: req.uid } },
      { upsert: true },
    );
  res.json({});
});
app.use("/api", (req, res, next) => {
  check(req.admin, "Admin only", 403);
  next();
});
function price(v) {
  check(
    Number.isInteger(v) && v > 0 && v <= 100000,
    "Enter a positive rate up to ₹1,000",
  );
  return v;
}
app.post("/api/rates", async ({ body: b }, res) => {
  await prices.updateOne(
    { _id: "default" },
    { $set: { cow: price(b.cow), buffalo: price(b.buffalo) } },
  );
  res.json({});
});
app.post("/api/customer", async ({ body: b }, res) => {
  const c = b.cow === null ? null : price(b.cow),
    f = b.buffalo === null ? null : price(b.buffalo);
  check(
    typeof b.name === "string" &&
      b.name.trim() &&
      b.name.length <= 60 &&
      typeof b.phone === "string" &&
      /^[+\d ()-]{7,20}$/.test(b.phone),
    "Check name and phone",
  );
  if (b.id) {
    check(await customer(b.id));
    await customers.updateOne(
      { _id: b.id },
      { $set: { name: b.name.trim(), phone: b.phone, cow: c, buffalo: f } },
    );
    return res.json({});
  }
  const email = b.email.trim().toLowerCase();
  check(
    /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) &&
      !(await customers.findOne({ email })),
    "Invalid or duplicate email",
  );
  const password = randomBytes(15).toString("base64url") + "!aA4";
  let id = randomBytes(12).toString("hex");
  if (!demo) {
    try {
      id = (
        await getAuth().createUser({
          email,
          password,
          displayName: b.name.trim(),
        })
      ).uid;
    } catch (e) {
      check(
        false,
        e.code === "auth/email-already-exists"
          ? "Email already registered in Firebase."
          : "Firebase could not create this account. Check your settings.",
      );
    }
  }
  try {
    await customers.insertOne({
      _id: id,
      id,
      name: b.name.trim(),
      phone: b.phone,
      email,
      cow: c,
      buffalo: f,
    });
  } catch (e) {
    // A timeout may happen after a successful write. Never remove the identity on an ambiguous result.
    if (!demo && e.code === 11000 && !(await customer(id)))
      await getAuth().deleteUser(id);
    throw e;
  }
  res.json({ id, password });
});
app.post("/api/entry", async ({ body: b }, res) => {
  const u = await customer(b.id),
    m = month(b.month),
    d = b.day;
  check(
    u &&
      Number.isInteger(d) &&
      d >= 1 &&
      d <= days(m) &&
      m + "-" + String(d).padStart(2, "0") <= today(),
    "Choose a valid delivery date through today",
  );
  const key = { uid: u.id, month: m, day: d };
  const query = { _id: keyFor(key) };
  if (b.clear) await entries.deleteOne(query);
  else {
    check(
      Array.isArray(b.values) &&
        b.values.length === 4 &&
        b.values.every((x) => Number.isInteger(x) && x >= 0 && x <= 1000000),
      "Enter up to 1,000 litres per field",
    );
    const defaults = await rates();
    const [a, buffalo, c, evening] = b.values;
    await entries.updateOne(
      query,
      {
        $set: { a, b: buffalo, c, d: evening },
        $setOnInsert: {
          ...key,
          cprice: u.cow ?? defaults.cow,
          bprice: u.buffalo ?? defaults.buffalo,
        },
      },
      { upsert: true },
    );
  }
  void push(
    u.id,
    "Your delivery record for " + d + " / " + m + " was updated.",
  ).catch(() => console.warn("Notification unavailable"));
  res.json({});
});
app.post("/api/sheets", async (req, res) => {
  const m = month(req.body.month);
  check(
    !demo && /^[a-zA-Z0-9_-]+$/.test(env.GOOGLE_SHEET_ID || ""),
    "Set GOOGLE_SHEET_ID to enable Sheets export.",
  );
  const users = await statements(m);
  check(users.length, "No customers to export.");
  try {
    await exportMonth(env.GOOGLE_SHEET_ID, m, users);
  } catch {
    check(
      false,
      "Export failed. Check the spreadsheet ID, Sheets API and service account editor access.",
      502,
    );
  }
  res.json({});
});
app.post("/api/send", async ({ body: b }, res) => {
  const m = month(b.month),
    u = await customer(b.id);
  check(u);
  const bill = (await statements(m, u))[0];
  check(
    bill.hash === b.hash && bill.amount > 0,
    "Bill changed or empty. Refresh and review again.",
  );
  check(
    demo || (env.BREVO_API_KEY && env.BREVO_SENDER),
    "Configure Brevo before sending.",
  );
  const content = (await pdf(u.name, m, bill)).toString("base64");
  try {
    await mail.insertOne({
      _id: bill.hash,
      status: "Pending",
      uid: u.id,
      month: m,
      createdAt: new Date(),
    });
  } catch (e) {
    if (e.code === 11000) check(false, "Already sent or pending review.", 409);
    throw e;
  }
  if (!demo) {
    const result = await fetch("https://api.brevo.com/v3/smtp/email", {
      method: "POST",
      signal: AbortSignal.timeout(20000),
      headers: {
        "api-key": env.BREVO_API_KEY,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        sender: { name: "MilkBook", email: env.BREVO_SENDER },
        to: [{ email: u.email }],
        subject: "Milk bill for " + m + " | Rs. " + money(bill.amount),
        textContent:
          "Hello " +
          u.name +
          ",\n\nYour total milk bill for " +
          m +
          " is Rs. " +
          money(bill.amount) +
          ". Your full daily statement is attached.\n\nThank you,\nMilkBook",
        attachment: [{ name: "MilkBook-" + m + ".pdf", content }],
      }),
    });
    if (!result.ok) {
      if (result.status >= 400 && result.status < 500)
        await mail.deleteOne({ _id: bill.hash });
      check(
        false,
        "Brevo rejected or could not confirm the email. Check your Brevo logs.",
      );
    }
  }
  await mail.updateOne(
    { _id: bill.hash },
    { $set: { status: demo ? "Simulated" : "Sent" } },
  );
  void push(u.id, "Your monthly milk bill is ready.").catch(() =>
    console.warn("Notification unavailable"),
  );
  res.json({});
});
app.use((e, req, res, next) => {
  if (!e.status) console.error(e.code || e.name);
  res.status(e.status || 500).json({
    error: e.status
      ? e.message
      : "Request failed. Check server and email status before retrying.",
  });
});
app.get("/health", async (req, res) => {
  await rates();
  res.json({ ok: true });
});
app.listen(env.PORT || 3000, demo ? "127.0.0.1" : env.HOST || "127.0.0.1", () =>
  console.log("MilkBook http://localhost:" + (env.PORT || 3000)),
);

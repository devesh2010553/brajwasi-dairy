import { workbooks } from "./workbooks.js";
import {
  indiaDate,
  canFinalize,
  version,
  cloudSettings,
  uploadBill,
  downloadZip,
  sheetBackups,
} from "./backups.js";
import { settings, diagnose, explanation } from "./brevo.js";
import express from "express";
import helmet from "helmet";
import { rateLimit } from "express-rate-limit";
import { connect, demoDatabase, keyFor } from "./storage.js";
import { configureSheets, sheetIssue } from "./sheets.js";
import { randomBytes, createHash } from "node:crypto";
import { configureFirebase, verifySession } from "./identity.js";
import { brand, billText, email as sendEmail, invite } from "./messages.js";
import { pwa } from "./pwa.js";
import { getAuth } from "firebase-admin/auth";
import { getMessaging } from "firebase-admin/messaging";
import { calculate, days, pdf, money } from "./billing.js";

const env = process.env,
  demo = process.argv.includes("--demo"),
  app = express();
const { config, account } = demo ? { config: {} } : configureFirebase(env);
if (!demo) configureSheets(account);
if (!demo) {
  getAuth()
    .getUser(env.ADMIN_UID.trim())
    .then((account) => {
      console.info(
        account.disabled
          ? "Firebase admin account disabled"
          : "Firebase admin account verified",
      );
    })
    .catch((error) =>
      console.error(
        "Check ADMIN_UID, Firebase project and service account permissions:",
        error.code || "unknown",
      ),
    );
}
const store = demo ? { db: demoDatabase() } : await connect(env.MONGODB_URI);
const { db } = store;
const news = db.collection("announcements");
if (!demo) await news.createIndex({ createdAt: -1 });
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
const today = indiaDate;
const backups = sheetBackups({
  db,
  statements,
  sheetId: env.GOOGLE_SHEET_ID?.trim(),
  demo,
});
const books = workbooks({
  db,
  env,
  demo,
  statements,
  projectId: config.projectId,
});
if (books.configured) {
  await db
    .collection("driveJobs")
    .createIndex({ pending: 1, next: 1, month: -1 });
  await db.collection("driveJobs").createIndex({ month: 1 });
  await db
    .collection("driveFiles")
    .createIndex({ fileId: 1 }, { unique: true });
  books.kick();
  setInterval(books.kick, 30000).unref();
}
const cloud = cloudSettings(env),
  archives = db.collection("pdfArchives");
if (!demo) await archives.createIndex({ month: 1 });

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
          notification: { title: brand, body },
          webpush: { notification: { icon: "/cow-192.png" } },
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
pwa(app, config);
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
  res
    .set("Cache-Control", "no-store")
    .json({ config, demo, today: today(), vapid: env.VAPID_PUBLIC_KEY }),
);
app.use(
  "/api",
  (req, res, next) => {
    res.set("Cache-Control", "no-store");
    next();
  },
  express.json({ limit: "12kb" }),
  async (req, res, next) => {
    if (req.method === "POST")
      check(
        req.is("application/json") &&
          req.body &&
          typeof req.body === "object" &&
          !Array.isArray(req.body),
        "A JSON request is required.",
      );
    let uid;
    if (demo) uid = req.headers["x-demo"] || "admin";
    else {
      const session = await verifySession(req.headers.authorization);
      if (session.status)
        return res.status(session.status).json({ error: session.error });
      uid = session.uid;
    }
    req.admin = uid === (demo ? "admin" : env.ADMIN_UID.trim());
    req.uid = uid;
    if (!req.admin) req.customer = await customer(uid);
    check(
      req.admin || req.customer,
      "This account has no milk card. Contact the dairy.",
      403,
    );
    next();
  },
);
app.use(
  "/api",
  rateLimit({
    windowMs: 60000,
    limit: 600,
    keyGenerator: (req) => req.uid,
    message: { error: "Too many requests. Try again shortly." },
  }),
);
function month(m) {
  check(typeof m === "string" && /^20\d\d-(0[1-9]|1[012])$/.test(m));
  return m;
}
app.get("/api/book", async (req, res) => {
  const m = month(req.query.month);
  const users = await statements(m, req.customer);
  const summary = req.admin
    ? {
        sheets: await backups.status(m),
        drive: await books.status(m),
        serviceEmail: account?.client_email,
        sheetId: backups.enabled ? env.GOOGLE_SHEET_ID.trim() : undefined,
        version: version(users),
        canFinalize: canFinalize(m),
        cloud: !!cloud && !demo,
        archived: (await archives.find({ month: m }).toArray()).map(
          (a) => a._id,
        ),
      }
    : undefined;
  res.json({
    backup: summary,
    admin: req.admin,
    today: today(),
    announcements: demo
      ? (await news.find().toArray()).reverse().slice(0, 30)
      : await news.find().sort({ createdAt: -1 }).limit(30).toArray(),
    rates: req.admin ? await rates() : null,
    users,
  });
});
app.get("/api/pdf/:id", async (req, res) => {
  const m = month(req.query.month);
  check(req.admin || req.uid === req.params.id, "Access denied", 403);
  const u = await customer(req.params.id);
  check(u);
  res
    .attachment("Brajwasi-Dairy-" + m + ".pdf")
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
app.post(
  "/api/customer",
  rateLimit({
    windowMs: 60000,
    limit: 30,
    keyGenerator: (req) => req.uid,
    message: { error: "Please wait before adding more customers." },
  }),
  async ({ body: b }, res) => {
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
      await refreshCustomer(b.id);
      return res.json({});
    }
    check(
      typeof b.email === "string" && b.email.length <= 254,
      "Enter a valid email.",
    );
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
    await refreshCustomer(id);
    const invited = !demo && (await invite({ email, id }));
    res.json({ id, invited, ...(!invited ? { password } : {}) });
  },
);
async function refreshCustomer(uid) {
  const m = today().slice(0, 7);
  try {
    await backups.queue(m);
    backups.schedule(m);
    await books.queue(uid, m);
    books.kick();
  } catch {
    console.warn("Customer sync deferred. Use Backup to retry.");
  }
}
const occasional = rateLimit({
  windowMs: 60000,
  limit: 10,
  keyGenerator: (req) => req.uid,
  message: { error: "Please wait before sending more messages." },
});
app.post("/api/drive/start", occasional, async (req, res) =>
  res.json(await books.begin()),
);
app.post("/api/drive/finish", occasional, async (req, res) => {
  await books.finish(req.body);
  res.json({});
});
app.post("/api/drive/sync", occasional, async (req, res) => {
  const m = month(req.body.month);
  check(m <= today().slice(0, 7));
  await books.sync(m);
  res.json({});
});
app.post("/api/drive/share", occasional, async (req, res) => {
  await books.share(req.body.id);
  res.json({});
});
app.post("/api/invite", occasional, async (req, res) => {
  const user = await customer(req.body.id);
  check(user);
  check(
    demo || (await invite(user)),
    "Unable to send. Check the registered account, Brevo and app URL.",
    502,
  );
  res.json({ invited: true });
});
app.post("/api/announce", occasional, async (req, res) => {
  const { message } = req.body;
  check(
    typeof message === "string" && message.trim() && message.length <= 600,
    "Enter 1–600 characters.",
  );
  await news.insertOne({
    _id: randomBytes(12).toString("hex"),
    message: message.trim(),
    createdAt: new Date(),
  });
  if (!demo) {
    const ids = await devices.distinct("uid");
    for (let i = 0; i < ids.length; i += 20)
      await Promise.allSettled(
        ids
          .slice(i, i + 20)
          .filter((id) => id !== req.uid)
          .map((id) =>
            push(id, "New dairy announcement. Open the app to read it."),
          ),
      );
  }
  res.json({});
});
app.post("/api/month", async ({ body: b }, res) => {
  const m = month(b.month),
    u = await customer(b.id);
  check(
    u &&
      Array.isArray(b.changes) &&
      b.changes.length > 0 &&
      b.changes.length <= days(m),
  );
  const unique = new Set();
  for (const change of b.changes) {
    const { day, values } = change || {};
    check(
      Number.isInteger(day) &&
        day >= 1 &&
        day <= days(m) &&
        m + "-" + String(day).padStart(2, "0") <= today() &&
        !unique.has(day),
      "Invalid or duplicate delivery date.",
    );
    unique.add(day);
    check(
      values === null ||
        (Array.isArray(values) &&
          values.length === 4 &&
          values.every((x) => Number.isInteger(x) && x >= 0 && x <= 1000000)),
      "Use up to 1,000 litres and three decimal places.",
    );
  }
  async function save(session) {
    const options = session ? { session } : {};
    const person = await customers.findOne({ _id: u.id }, options);
    const defaults = await prices.findOne({ _id: "default" }, options);
    const old = await entries.find({ uid: u.id, month: m }, options).toArray();
    const records = old.map(
      ({ uid, month, day, a, b, c, d, cprice, bprice }) => ({
        uid,
        month,
        day,
        a,
        b,
        c,
        d,
        cprice,
        bprice,
      }),
    );
    const cow = person.cow ?? defaults.cow,
      buffalo = person.buffalo ?? defaults.buffalo;
    check(
      statement(person, m, records).hash === b.hash &&
        b.cow === cow &&
        b.buffalo === buffalo,
      "This register or its rates changed. Reload before editing.",
      409,
    );
    for (const { day, values } of b.changes) {
      const key = { uid: u.id, month: m, day },
        query = { _id: keyFor(key) };
      if (values === null) await entries.deleteOne(query, options);
      else {
        const [a, b, c, d] = values;
        await entries.updateOne(
          query,
          {
            $set: { a, b, c, d },
            $setOnInsert: { ...key, cprice: cow, bprice: buffalo },
          },
          { ...options, upsert: true },
        );
      }
    }
    await backups.queue(m, options);
    await books.queue(u.id, m, options);
  }
  if (demo) await save();
  else
    await store.client.withSession((session) =>
      session.withTransaction(() => save(session), {
        writeConcern: { w: "majority" },
      }),
    );
  backups.schedule(m);
  books.kick();
  void push(u.id, "Your milk register for " + m + " was updated.").catch(() =>
    console.warn("Push unavailable"),
  );
  res.json({});
});
app.post("/api/sheets", async (req, res) => {
  const m = month(req.body.month);
  check(backups.enabled, "Set GOOGLE_SHEET_ID to enable Sheets export.");
  await backups.queue(m);
  if (!(await backups.sync(m))) {
    const status = await backups.status(m);
    check(
      false,
      "MongoDB is unchanged. " + (status.issue || "Sheets sync will retry."),
      502,
    );
  }
  res.json({});
});
app.post("/api/finalize", async (req, res) => {
  const m = month(req.body.month);
  check(
    canFinalize(m),
    "Send all is available from the last day of the month in India.",
  );
  const users = await statements(m);
  check(
    users.length && version(users) === req.body.version,
    "Records changed. Refresh and review again.",
    409,
  );
  try {
    const title = await backups.finalize(m, users);
    res.json({ title });
  } catch (error) {
    check(
      false,
      "No batch emails were sent. " +
        (backups.enabled ? sheetIssue(error) : "Check GOOGLE_SHEET_ID."),
      502,
    );
  }
});
app.get("/api/archive.zip", async (req, res) => {
  const m = month(req.query.month),
    users = await statements(m);
  check(users.length, "No customers found.");
  await downloadZip(res, m, users);
});
app.post("/api/cloud", async (req, res) => {
  const m = month(req.body.month),
    user = await customer(req.body.id);
  check(user && m <= today().slice(0, 7));
  const bill = (await statements(m, user))[0];
  check(
    req.body.hash === bill.hash,
    "Bill changed. Refresh and back up again.",
    409,
  );
  if (demo) return res.json({ simulated: true });
  check(
    cloud,
    "Set Cloudinary cloud name, API key and API secret on the server.",
  );
  if (await archives.findOne({ _id: bill.hash }))
    return res.json({ existing: true });
  let asset;
  try {
    asset = await uploadBill(m, bill, cloud);
  } catch {
    check(
      false,
      "Private PDF upload failed. Check Cloudinary credentials and upload settings.",
      502,
    );
  }
  await archives.updateOne(
    { _id: bill.hash },
    {
      $setOnInsert: {
        month: m,
        uid: user.id,
        name: user.name,
        amount: bill.amount,
        asset,
        createdAt: new Date(),
      },
    },
    { upsert: true },
  );
  res.json({ saved: true });
});
app.post("/api/brevo-check", occasional, async (req, res) => {
  res.json({
    message: demo
      ? "Demo mode. No Brevo account was contacted."
      : await diagnose(),
  });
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
  if (!demo) {
    const { error } = settings();
    check(!error, error);
  }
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
    const pending =
      " Bill remains pending. Check Brevo transactional logs before retrying.";
    let result;
    try {
      result = await sendEmail(
        u.email,
        brand + " | " + m + " | ₹" + money(bill.amount),
        billText(u, m, bill),
        [{ name: "Brajwasi-Dairy-" + m + ".pdf", content }],
      );
    } catch {
      check(false, "Brevo connection failed or timed out." + pending, 502);
    }
    const body = await result.json().catch(() => null);
    if (!result.ok) {
      const rejected =
        result.status >= 400 &&
        result.status < 500 &&
        ![408, 409].includes(result.status);
      if (rejected) await mail.deleteOne({ _id: bill.hash, status: "Pending" });
      const reason = explanation(result.status, body);
      console.warn(reason);
      check(false, reason + (rejected ? "" : pending), 502);
    }
    check(
      typeof body?.messageId === "string" && body.messageId.length > 0,
      "Brevo did not confirm acceptance." + pending,
      502,
    );
  }
  await mail.updateOne(
    { _id: bill.hash },
    { $set: { status: demo ? "Simulated" : "Sent" } },
  );
  await backups.queue(m).catch(() => console.warn("Email status sync delayed"));
  void push(u.id, "Your monthly milk bill is ready.").catch(() =>
    console.warn("Notification unavailable"),
  );
  res.json({});
});
app.use((e, req, res, next) => {
  if (e.type === "entity.parse.failed" || e.type === "entity.too.large")
    return res.status(400).json({ error: "Invalid request." });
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
  console.log("Brajwasi Dairy http://localhost:" + (env.PORT || 3000)),
);

if (backups.enabled) {
  let active = false;
  async function drain() {
    if (active) return;
    active = true;
    try {
      await backups.tick();
    } catch {
      console.warn("Sheets retry deferred");
    } finally {
      active = false;
    }
  }
  // Import older registers on first deployment. Never reset an existing marker.
  async function bootstrap() {
    for (const m of await entries.distinct("month"))
      if (/^20[0-9]{2}-(0[1-9]|1[012])$/.test(m))
        await backups.queue(m, {}, true);
  }
  bootstrap()
    .catch(() => console.warn("Historical sync deferred"))
    .finally(drain);
  setInterval(drain, 60000).unref();
}

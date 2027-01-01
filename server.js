import express from "express";
import helmet from "helmet";
import { rateLimit } from "express-rate-limit";
import { DatabaseSync } from "node:sqlite";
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
const db = new DatabaseSync(demo ? ":memory:" : env.DB_PATH || "milk.sqlite");
db.exec(`PRAGMA journal_mode=WAL;
CREATE TABLE IF NOT EXISTS customers(id TEXT PRIMARY KEY,name TEXT,phone TEXT,email TEXT UNIQUE,cow INTEGER,buffalo INTEGER);
CREATE TABLE IF NOT EXISTS rates(id INTEGER PRIMARY KEY,cow INTEGER,buffalo INTEGER);
INSERT OR IGNORE INTO rates VALUES(1,7000,9000);
CREATE TABLE IF NOT EXISTS entries(uid TEXT,month TEXT,day INTEGER,a INTEGER,b INTEGER,c INTEGER,d INTEGER,cprice INTEGER,bprice INTEGER,PRIMARY KEY(uid,month,day));
CREATE TABLE IF NOT EXISTS devices(token TEXT PRIMARY KEY,uid TEXT);
CREATE TABLE IF NOT EXISTS mail(hash TEXT PRIMARY KEY,status TEXT);`);
const run = (q, ...v) => db.prepare(q).run(...v),
  one = (q, ...v) => db.prepare(q).get(...v),
  all = (q, ...v) => db.prepare(q).all(...v);
const today = () => new Date(Date.now() + 19800000).toISOString().slice(0, 10);
if (demo) {
  for (const [i, name] of [
    "Aarav Sharma",
    "Meera Singh",
    "Rohan Verma",
    "Priya Gupta",
    "Anil Kumar",
  ].entries()) {
    run(
      "INSERT INTO customers VALUES(?,?,?,?,?,?)",
      "u" + i,
      name,
      "900000000" + i,
      name.split(" ")[0].toLowerCase() + "@example.com",
      i === 1 ? 6500 : null,
      null,
    );
    for (let j = 0; j < 2; j++) {
      const m = new Date(Date.parse(today().slice(0, 7) + "-01") - j * 86400000)
        .toISOString()
        .slice(0, 7);
      for (let d = 1; d <= (j ? days(m) : +today().slice(-2)); d++)
        run(
          "INSERT INTO entries VALUES(?,?,?,?,?,?,?,?,?)",
          "u" + i,
          m,
          d,
          i === 2 ? 0 : 1000,
          i === 2 ? 1500 : 0,
          0,
          d % 7 ? 500 : 0,
          i === 1 ? 6500 : 7000,
          9000,
        );
    }
  }
}
function check(ok, message = "Invalid input", status = 400) {
  if (!ok) throw Object.assign(Error(message), { status });
}
const rates = () => one("SELECT cow,buffalo FROM rates");
const customer = (id) => one("SELECT * FROM customers WHERE id=?", id);
function statement(user, m) {
  const bill = calculate(
    m,
    all(
      "SELECT * FROM entries WHERE uid=? AND month=? ORDER BY day",
      user.id,
      m,
    ),
  );
  const hash = createHash("sha256")
    .update(JSON.stringify([user.id, user.email, user.name, m, bill]))
    .digest("hex");
  return {
    ...user,
    customCow: user.cow,
    customBuffalo: user.buffalo,
    ...bill,
    hash,
    status:
      one("SELECT status FROM mail WHERE hash=?", hash)?.status || "Unsent",
  };
}
async function push(uid, body) {
  if (demo) return;
  await Promise.allSettled(
    all("SELECT token FROM devices WHERE uid=?", uid).map(async ({ token }) => {
      try {
        await getMessaging().send({
          token,
          notification: { title: "MilkBook", body },
        });
      } catch (e) {
        if (e.code === "messaging/registration-token-not-registered")
          run("DELETE FROM devices WHERE token=?", token);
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
      req.admin || customer(uid),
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
app.get("/api/book", (req, res) => {
  const m = month(req.query.month);
  const users = req.admin
    ? all("SELECT * FROM customers ORDER BY name")
    : [customer(req.uid)];
  res.json({
    admin: req.admin,
    rates: req.admin ? rates() : null,
    users: users.map((u) => {
      const b = statement(u, m);
      return req.admin
        ? b
        : {
            ...b,
            cowRate: u.cow ?? rates().cow,
            buffaloRate: u.buffalo ?? rates().buffalo,
          };
    }),
  });
});
app.get("/api/pdf/:id", async (req, res) => {
  const m = month(req.query.month);
  check(req.admin || req.uid === req.params.id, "Access denied", 403);
  const u = customer(req.params.id);
  check(u);
  res
    .attachment("MilkBook-" + m + ".pdf")
    .send(await pdf(u.name, m, statement(u, m)));
});
app.post("/api/device", (req, res) => {
  const { token, remove } = req.body;
  check(typeof token === "string" && token.length > 20 && token.length < 4096);
  if (remove)
    run("DELETE FROM devices WHERE token=? AND uid=?", token, req.uid);
  else run("INSERT OR REPLACE INTO devices VALUES(?,?)", token, req.uid);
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
app.post("/api/rates", ({ body: b }, res) => {
  run("UPDATE rates SET cow=?,buffalo=?", price(b.cow), price(b.buffalo));
  res.json({});
});
app.post("/api/customer", async ({ body: b }, res) => {
  const c = b.cow === null ? null : price(b.cow),
    f = b.buffalo === null ? null : price(b.buffalo);
  check(
    typeof b.name === "string" &&
      b.name.trim() &&
      b.name.length <= 60 &&
      /^[+\d ()-]{7,20}$/.test(b.phone),
    "Check name and phone",
  );
  if (b.id) {
    check(customer(b.id));
    run(
      "UPDATE customers SET name=?,phone=?,cow=?,buffalo=? WHERE id=?",
      b.name.trim(),
      b.phone,
      c,
      f,
      b.id,
    );
    return res.json({});
  }
  const email = b.email.trim().toLowerCase();
  check(
    /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) &&
      !one("SELECT id FROM customers WHERE email=?", email),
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
    run(
      "INSERT INTO customers VALUES(?,?,?,?,?,?)",
      id,
      b.name.trim(),
      b.phone,
      email,
      c,
      f,
    );
  } catch (e) {
    if (!demo) await getAuth().deleteUser(id);
    throw e;
  }
  res.json({ id, password });
});
app.post("/api/entry", ({ body: b }, res) => {
  const u = customer(b.id),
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
  const old = one(
    "SELECT * FROM entries WHERE uid=? AND month=? AND day=?",
    u.id,
    m,
    d,
  );
  if (b.clear)
    run("DELETE FROM entries WHERE uid=? AND month=? AND day=?", u.id, m, d);
  else {
    check(
      Array.isArray(b.values) &&
        b.values.length === 4 &&
        b.values.every((x) => Number.isInteger(x) && x >= 0 && x <= 1000000),
      "Enter up to 1,000 litres per field",
    );
    run(
      "INSERT OR REPLACE INTO entries VALUES(?,?,?,?,?,?,?,?,?)",
      u.id,
      m,
      d,
      ...b.values,
      old?.cprice ?? u.cow ?? rates().cow,
      old?.bprice ?? u.buffalo ?? rates().buffalo,
    );
  }
  void push(
    u.id,
    "Your delivery record for " + d + " / " + m + " was updated.",
  );
  res.json({});
});
app.post("/api/send", async ({ body: b }, res) => {
  const m = month(b.month),
    u = customer(b.id);
  check(u);
  const bill = statement(u, m);
  check(
    bill.hash === b.hash && bill.amount > 0,
    "Bill changed or empty. Refresh and review again.",
  );
  check(
    demo || (env.BREVO_API_KEY && env.BREVO_SENDER),
    "Configure Brevo before sending.",
  );
  check(
    run("INSERT OR IGNORE INTO mail VALUES(?,'Pending')", bill.hash).changes,
    "Already sent or pending review.",
    409,
  );
  const content = (await pdf(u.name, m, bill)).toString("base64");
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
        run("DELETE FROM mail WHERE hash=?", bill.hash);
      check(
        false,
        "Brevo rejected or could not confirm the email. Check your Brevo logs.",
      );
    }
  }
  run(
    "UPDATE mail SET status=? WHERE hash=?",
    demo ? "Simulated" : "Sent",
    bill.hash,
  );
  void push(u.id, "Your monthly milk bill is ready.");
  res.json({});
});
app.use((e, req, res, next) => {
  if (!e.status) console.error(e.code || e.name);
  res
    .status(e.status || 500)
    .json({
      error: e.status
        ? e.message
        : "Request failed. Check server and email status before retrying.",
    });
});
app.listen(env.PORT || 3000, demo ? "127.0.0.1" : env.HOST || "127.0.0.1", () =>
  console.log("MilkBook http://localhost:" + (env.PORT || 3000)),
);

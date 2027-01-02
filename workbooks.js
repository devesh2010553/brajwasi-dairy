import { OAuth2Client } from "google-auth-library";
import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
  randomUUID,
  randomInt,
} from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import { indiaDate } from "./backups.js";
const drive = "https://www.googleapis.com/drive/v3/files";
const sheets = "https://sheets.googleapis.com/v4/spreadsheets/";
const scope = "https://www.googleapis.com/auth/drive.file";
const digest = (s) => createHash("sha256").update(s).digest("hex");
const dateTitle = (m) =>
  new Date(m + "-01T00:00:00Z").toLocaleDateString("en-US", {
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
function requireValue(ok, message) {
  if (!ok) throw Object.assign(Error(message), { status: 400, safe: true });
}
function problem(e) {
  if (e.safe) return e.message;
  const status = e.response?.status;
  if (status === 401 || e.response?.data?.error === "invalid_grant")
    return "Reconnect the original Google account in Backup.";
  if (status === 403)
    return "Check Drive and Sheets API activation, file permissions and available storage.";
  if (status === 404)
    return "Restore the original Google Drive file or folder and retry.";
  if (status === 429) return "Google quota reached. The app will retry.";
  return "Workbook sync failed. Check Google access and retry.";
}
export function vault(secret) {
  const key = createHash("sha256").update(secret).digest();
  return {
    seal(text) {
      const iv = randomBytes(12),
        cipher = createCipheriv("aes-256-gcm", key, iv);
      return Buffer.concat([
        iv,
        cipher.update(text, "utf8"),
        cipher.final(),
        cipher.getAuthTag(),
      ]).toString("base64");
    },
    open(data) {
      const bytes = Buffer.from(data, "base64"),
        cipher = createDecipheriv("aes-256-gcm", key, bytes.subarray(0, 12));
      cipher.setAuthTag(bytes.subarray(-16));
      return Buffer.concat([
        cipher.update(bytes.subarray(12, -16)),
        cipher.final(),
      ]).toString("utf8");
    },
  };
}
export function registerRequests(m, u, tabs) {
  const title = dateTitle(m);
  const existing = tabs.find((t) => t.title === title);
  // Rename the untouched initial grid only in a newly provisioned customer file.
  const first =
    !existing &&
    tabs.length === 1 &&
    tabs[0].sheetId === 0 &&
    !/^[A-Z][a-z]{2} 20[0-9]{2}$/.test(tabs[0].title);
  const sheetId = existing?.sheetId ?? (first ? 0 : randomInt(1, 2147483647));
  const rows = [
    ["Brajwasi Dairy", u.name, title],
    [
      "Date",
      "AM cow L",
      "AM buffalo L",
      "PM cow L",
      "PM buffalo L",
      "Cow ₹/L",
      "Buffalo ₹/L",
      "Amount ₹",
    ],
  ];
  const totals = [0, 0, 0, 0];
  for (const r of u.rows) {
    const day = m + "-" + String(r.day).padStart(2, "0");
    if (r.amount == null) {
      rows.push([day]);
      continue;
    }
    const vols = [r.a, r.b, r.c, r.d];
    vols.forEach((v, i) => (totals[i] += v));
    rows.push([
      day,
      ...vols.map((v) => v / 1000),
      r.cprice / 100,
      r.bprice / 100,
      r.amount / 100,
    ]);
  }
  rows.push(["Total", ...totals.map((v) => v / 1000), "", "", u.amount / 100]);
  const props = { sheetId, title, gridProperties: { frozenRowCount: 2 } };
  const requests = [
    existing || first
      ? {
          updateSheetProperties: {
            properties: props,
            fields: "title,gridProperties.frozenRowCount",
          },
        }
      : { addSheet: { properties: props } },
  ];
  requests.push({
    updateCells: {
      range: {
        sheetId,
        startRowIndex: 0,
        endRowIndex: 34,
        startColumnIndex: 0,
        endColumnIndex: 8,
      },
      fields: "userEnteredValue,userEnteredFormat",
      rows: rows.map((values, i) => ({
        values: Array.from({ length: 8 }, (_, j) => {
          const value = values[j],
            cell = {};
          if (value != null)
            cell.userEnteredValue =
              typeof value === "number"
                ? { numberValue: value }
                : { stringValue: value };
          const format = {};
          if (i < 2 || i === rows.length - 1) {
            format.backgroundColor = {
              red: 0.03,
              green: i === 1 ? 0.48 : 0.32,
              blue: 0.31,
            };
            format.textFormat = {
              bold: true,
              foregroundColor: { red: 1, green: 1, blue: 1 },
            };
          }
          if (typeof value === "number" && j >= 5)
            format.numberFormat = { type: "NUMBER", pattern: "0.00" };
          return { ...cell, userEnteredFormat: format };
        }),
      })),
    },
  });
  requests.push({
    autoResizeDimensions: {
      dimensions: { sheetId, dimension: "COLUMNS", startIndex: 0, endIndex: 8 },
    },
  });
  return requests;
}
const fileFields =
  "id,name,trashed,ownedByMe,permissions(type,role,emailAddress),appProperties";
async function call(client, url, options = {}) {
  const { data } = await client.request({
    url,
    timeout: 25000,
    retry: false,
    ...options,
  });
  return data;
}
export function validateFile(file, tag, viewer) {
  requireValue(
    file?.ownedByMe && !file.trashed && file.appProperties?.dairyKey === tag,
    "Restore the original dairy file and reconnect its owner.",
  );
  requireValue(
    file.permissions?.length &&
      file.permissions.every(
        (p) =>
          p.role === "owner" ||
          (viewer &&
            p.type === "user" &&
            p.role === "reader" &&
            p.emailAddress?.toLowerCase() === viewer.toLowerCase()),
      ),
    "Unexpected sharing. Restrict this Drive file or folder to its owner and intended viewer.",
  );
  return file;
}
export async function ensureFile(client, tag, name, folder, id, viewer) {
  let file;
  if (id)
    file = await call(client, drive + "/" + id, {
      params: { fields: fileFields },
    });
  else {
    const { files } = await call(client, drive, {
      params: {
        q:
          "trashed = false and appProperties has { key='dairyKey' and value='" +
          tag +
          "' }",
        fields: "files(" + fileFields + ")",
        pageSize: 2,
      },
    });
    requireValue(
      files.length <= 1,
      "Duplicate Drive files found. Review the dairy folder.",
    );
    file = files[0];
    if (!file)
      file = await call(client, drive, {
        method: "POST",
        params: { fields: fileFields },
        data: {
          name,
          appProperties: { dairyKey: tag },
          mimeType: folder
            ? "application/vnd.google-apps.spreadsheet"
            : "application/vnd.google-apps.folder",
          ...(folder ? { parents: [folder] } : {}),
        },
      });
  }
  validateFile(file, tag, viewer);
  if (file.name !== name)
    await call(client, drive + "/" + file.id, {
      method: "PATCH",
      data: { name },
    });
  return file.id;
}
export async function writeRegister(client, fileId, m, u) {
  const url = sheets + fileId;
  const doc = await call(client, url, {
    params: { fields: "sheets(properties(sheetId,title))" },
  });
  const requests = registerRequests(
    m,
    u,
    doc.sheets.map((s) => s.properties),
  );
  await call(client, url + ":batchUpdate", {
    method: "POST",
    data: { requests },
  });
}
export function workbooks({ db, env, demo, statements, projectId }) {
  const credentials = db.collection("driveOwner"),
    files = db.collection("driveFiles"),
    jobs = db.collection("driveJobs"),
    customers = db.collection("customers");
  const origin = (env.APP_URL || env.RENDER_EXTERNAL_URL || "")
    .trim()
    .replace(/\/$/, "");
  const redirect = origin + "/adminbd";
  const configured =
    !demo &&
    /^https:\/\/[\w.-]+$/.test(origin) &&
    !!env.DRIVE_CLIENT_ID?.trim() &&
    !!env.DRIVE_CLIENT_SECRET?.trim() &&
    env.DRIVE_TOKEN_KEY?.trim().length >= 32;
  const box = configured ? vault(env.DRIVE_TOKEN_KEY.trim()) : null;
  const oauth = () =>
    new OAuth2Client({
      clientId: env.DRIVE_CLIENT_ID.trim(),
      clientSecret: env.DRIVE_CLIENT_SECRET.trim(),
      redirectUri: redirect,
    });
  const owner = () => credentials.findOne({ _id: "owner" });
  const namespace = digest("brajwasi:" + projectId + ":" + db.databaseName);
  const tag = (uid) => digest(namespace + "/" + uid);
  let running = false,
    activeMonth = "";
  function authorized(record) {
    requireValue(
      configured && record?.token,
      "Connect Google Drive in Backup first.",
    );
    const client = oauth();
    try {
      client.setCredentials({ refresh_token: box.open(record.token) });
    } catch {
      requireValue(
        false,
        "Restore DRIVE_TOKEN_KEY or reconnect the original Google account.",
      );
    }
    return client;
  }
  async function begin() {
    requireValue(configured, "Set the Drive environment variables first.");
    const client = oauth(),
      state = randomBytes(32).toString("hex");
    const { codeVerifier, codeChallenge } =
      await client.generateCodeVerifierAsync();
    await credentials.updateOne(
      { _id: "oauth" },
      { $set: { state, codeVerifier, expires: Date.now() + 600000 } },
      { upsert: true },
    );
    return {
      state,
      url: client.generateAuthUrl({
        scope: [scope, "openid", "email"],
        access_type: "offline",
        prompt: "consent select_account",
        state,
        code_challenge: codeChallenge,
        code_challenge_method: "S256",
      }),
    };
  }
  async function finish({ state, code }) {
    requireValue(
      configured && typeof state === "string" && typeof code === "string",
      "Invalid Google connection.",
    );
    const pending = await credentials.findOneAndDelete({
      _id: "oauth",
      state,
      expires: { $gt: Date.now() },
    });
    requireValue(pending, "Google sign-in expired. Connect again.");
    try {
      const client = oauth();
      const { tokens } = await client.getToken({
        code,
        codeVerifier: pending.codeVerifier,
      });
      requireValue(
        tokens.refresh_token &&
          tokens.id_token &&
          tokens.scope?.split(" ").includes(scope),
        "Grant access to the files created by Brajwasi Dairy.",
      );
      const ticket = await client.verifyIdToken({
        idToken: tokens.id_token,
        audience: env.DRIVE_CLIENT_ID.trim(),
      });
      const profile = ticket.getPayload();
      const record = await owner();
      requireValue(
        profile?.email_verified &&
          profile.sub &&
          (!record || record.sub === profile.sub),
        "Reconnect the original verified Google account.",
      );
      await credentials.updateOne(
        { _id: "owner", sub: profile.sub },
        {
          $set: {
            token: box.seal(tokens.refresh_token),
            email: profile.email,
            issue: null,
            backfill: true,
          },
        },
        { upsert: true },
      );
      activeMonth = "";
      kick();
    } catch (e) {
      requireValue(
        false,
        e.safe
          ? e.message
          : "Could not connect Google. Check the OAuth client, redirect URL and permissions.",
      );
    }
  }
  async function queue(uid, m, options = {}, initial = false) {
    if (!configured) return;
    const id = uid + "/" + m,
      values = {
        uid,
        month: m,
        pending: true,
        revision: randomUUID(),
        next: 0,
      };
    await jobs.updateOne(
      { _id: id },
      initial ? { $setOnInsert: values } : { $set: values },
      { ...options, upsert: true },
    );
  }
  async function seed(m, force = false) {
    const users = await customers.find({}, { projection: { id: 1 } }).toArray();
    for (const u of users) await queue(u.id, m, {}, !force);
  }
  async function processJobs() {
    const record = await owner();
    if (!record?.token) return;
    if (record.issue)
      await credentials.updateOne({ _id: "owner" }, { $set: { issue: null } });
    const month = indiaDate().slice(0, 7);
    if (record.backfill) {
      const history = db
        .collection("entries")
        .aggregate([{ $group: { _id: { uid: "$uid", month: "$month" } } }]);
      for await (const { _id } of history) await queue(_id.uid, _id.month);
      await credentials.updateOne(
        { _id: "owner" },
        { $set: { backfill: false } },
      );
    }
    if (activeMonth !== month) {
      await seed(month);
      activeMonth = month;
    }
    const client = authorized(record);
    const todo = await jobs
      .find({ pending: true, next: { $lte: Date.now() } })
      .sort({ next: 1, month: -1 })
      .limit(30)
      .toArray();
    if (!todo.length) return;
    const folder = await ensureFile(
      client,
      namespace,
      "Brajwasi Dairy",
      null,
      record.folder,
    );
    await credentials.updateOne(
      { _id: "owner" },
      { $set: { folder, issue: null } },
    );
    for (const job of todo) {
      const match = { _id: job._id, revision: job.revision };
      try {
        const user = await customers.findOne({ _id: job.uid });
        if (!user) {
          await jobs.deleteOne(match);
          continue;
        }
        const prior = await files.findOne({ _id: user.id });
        const id = await ensureFile(
          client,
          tag(user.id),
          user.name + " · " + tag(user.id).slice(0, 6),
          folder,
          prior?.fileId,
          user.email,
        );
        await files.updateOne(
          { _id: user.id },
          { $set: { fileId: id } },
          { upsert: true },
        );
        const [bill] = await statements(job.month, user);
        await writeRegister(client, id, job.month, bill);
        await jobs.updateOne(match, {
          $set: { pending: false, issue: null, syncedAt: new Date() },
        });
      } catch (e) {
        await jobs.updateOne(match, {
          $set: { issue: problem(e), next: Date.now() + 120000 },
        });
        if ([401, 429].includes(e.response?.status)) break;
      }
      await sleep(1300);
    }
  }
  async function run() {
    if (!configured || running) return;
    running = true;
    try {
      await processJobs();
    } catch (e) {
      await credentials.updateOne(
        { _id: "owner" },
        { $set: { issue: problem(e) } },
      );
    } finally {
      running = false;
    }
  }
  function kick() {
    if (configured) void run().catch(() => console.warn("Drive sync deferred"));
  }
  async function status(m) {
    if (!configured) return { configured: false };
    const record = await owner();
    if (!record?.token) return { configured: true, redirect };
    const list = await files.find().toArray(),
      rows = await jobs.find({ month: m }).toArray();
    const byUid = new Map(rows.map((j) => [j.uid, j]));
    return {
      configured: true,
      connected: true,
      email: record.email,
      folder: record.folder,
      issue: record.issue,
      redirect,
      records: list.map((f) => {
        const job = byUid.get(f._id);
        return {
          id: f._id,
          fileId: f.fileId,
          issue: job?.issue,
          synced: job?.syncedAt && !job.pending,
          shared: f.shared,
        };
      }),
      pending: rows.filter((j) => j.pending).length,
      warning: rows.find((j) => j.issue)?.issue,
    };
  }
  async function share(uid) {
    requireValue(typeof uid === "string", "Select a customer.");
    const u = await customers.findOne({ _id: uid }),
      file = await files.findOne({ _id: uid });
    requireValue(u && file, "Sync the workbook first.");
    const client = authorized(await owner());
    try {
      const doc = await call(client, drive + "/" + file.fileId, {
        params: { fields: fileFields },
      });
      validateFile(doc, tag(uid), u.email);
      if (
        !doc.permissions.some(
          (p) => p.emailAddress?.toLowerCase() === u.email.toLowerCase(),
        )
      )
        await call(client, drive + "/" + file.fileId + "/permissions", {
          method: "POST",
          params: { sendNotificationEmail: true },
          data: { type: "user", role: "reader", emailAddress: u.email },
        });
      await files.updateOne({ _id: uid }, { $set: { shared: true } });
    } catch (e) {
      requireValue(false, problem(e));
    }
  }
  return {
    configured,
    queue,
    begin,
    finish,
    status,
    kick,
    share,
    async sync(m) {
      requireValue(
        configured && (await owner())?.token,
        "Connect Drive first.",
      );
      await seed(m, true);
      kick();
    },
  };
}

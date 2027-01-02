import { v2 as cloudinary } from "cloudinary";
import { createHash, randomUUID } from "node:crypto";
import { ZipFile } from "yazl";
import { pdf, days } from "./billing.js";
import { exportMonth, sheetIssue } from "./sheets.js";

export const indiaDate = (now = Date.now()) =>
  new Date(now + 19800000).toISOString().slice(0, 10);
export const canFinalize = (m, date = indiaDate()) => m + "-" + days(m) <= date;
export const version = (users) =>
  createHash("sha256")
    .update(JSON.stringify(users.map((u) => u.hash).sort()))
    .digest("hex");
export function cloudSettings(env) {
  const cloud_name = env.CLOUDINARY_CLOUD_NAME?.trim(),
    api_key = env.CLOUDINARY_API_KEY?.trim(),
    api_secret = env.CLOUDINARY_API_SECRET?.trim();
  if (!cloud_name || !api_key || !api_secret) return null;
  return { cloud_name, api_key, api_secret, secure: true };
}
export function archiveId(month, user) {
  return "brajwasi-dairy/bills/" + month + "/" + user.hash + ".pdf";
}
export async function uploadBill(
  month,
  user,
  settings,
  uploader = cloudinary.uploader,
) {
  const bytes = await pdf(user.name, month, user);
  const public_id = archiveId(month, user);
  const result = await new Promise((resolve, reject) => {
    const stream = uploader.upload_stream(
      {
        ...settings,
        resource_type: "raw",
        type: "authenticated",
        public_id,
        overwrite: false,
        timeout: 60000,
      },
      (err, file) => (err ? reject(err) : resolve(file)),
    );
    stream.on("error", reject);
    stream.end(bytes);
  });
  if (
    result?.public_id !== public_id ||
    result.resource_type !== "raw" ||
    result.type !== "authenticated"
  )
    throw Error("Unexpected upload response");
  return public_id;
}
export async function downloadZip(res, month, users) {
  const zip = new ZipFile();
  res.attachment("Brajwasi-Dairy-" + month + ".zip");
  zip.outputStream.on("error", (e) => res.destroy(e)).pipe(res);
  res.on("close", () => zip.outputStream.destroy());
  try {
    for (const [i, u] of users.entries()) {
      if (res.destroyed) return;
      const name =
        u.name
          .normalize("NFC")
          .replace(/[^\p{L}\p{M}\p{N} -]/gu, "")
          .trim() || "Customer";
      zip.addBuffer(
        await pdf(u.name, month, u),
        String(i + 1).padStart(3, "0") + "-" + name + "-" + month + ".pdf",
        { compress: false },
      );
    }
    zip.end();
  } catch (e) {
    res.destroy(e);
  }
}

// Each edit and its pending marker commit together. A newer marker survives an older export.
export function sheetBackups({
  db,
  statements,
  sheetId,
  demo,
  write = exportMonth,
}) {
  const jobs = db.collection("sheetJobs");
  const enabled = !demo && /^[a-zA-Z0-9_-]+$/.test(sheetId || "");
  const running = new Map();
  async function queue(m, options = {}, initial = false) {
    const info = { revision: randomUUID(), pending: true };
    await jobs.updateOne(
      { _id: m },
      initial ? { $setOnInsert: info } : { $set: info },
      { ...options, upsert: true },
    );
  }
  async function perform(m) {
    const job = await jobs.findOne({ _id: m });
    if (!job?.pending) return true;
    const match = { _id: m, revision: job.revision };
    try {
      const users = await statements(m);
      await write(sheetId, m, users);
      await jobs.updateOne(match, {
        $set: {
          pending: false,
          syncedAt: new Date(),
          failed: false,
          issue: null,
        },
      });
      return true;
    } catch (error) {
      const issue = sheetIssue(error);
      console.warn("Google Sheets sync pending for", m, issue);
      await jobs.updateOne(match, { $set: { failed: true, issue } });
      return false;
    }
  }
  async function sync(m) {
    if (!enabled) return false;
    while (running.has(m)) await running.get(m);
    const task = perform(m).finally(() => running.delete(m));
    running.set(m, task);
    return task;
  }
  function schedule(m) {
    if (enabled && !running.has(m))
      void sync(m).catch(() => console.warn("Sheet retry deferred"));
  }
  async function tick() {
    if (!enabled) return;
    const current = indiaDate().slice(0, 7);
    if (!(await jobs.findOne({ _id: current }))) await queue(current, {}, true);
    for (const job of await jobs.find({ pending: true }).toArray())
      await sync(job._id);
  }
  async function status(m) {
    const job = await jobs.findOne({ _id: m });
    return {
      state: demo
        ? "Demo"
        : !enabled
          ? "Not configured"
          : job?.pending
            ? job.failed
              ? "Retry pending"
              : "Queued"
            : job?.syncedAt
              ? "Synced"
              : "No sync yet",
      issue: demo
        ? null
        : !enabled
          ? "Set GOOGLE_SHEET_ID to the spreadsheet ID only."
          : job?.failed
            ? job.issue
            : null,
      syncedAt: job?.syncedAt,
      final: job?.final,
    };
  }
  async function finalize(m, users) {
    const hash = version(users),
      title = "Final " + m + " " + hash.slice(0, 12);
    if (!demo) {
      if (!enabled) throw Error("Sheets unavailable");
      await write(sheetId, m, users, undefined, title);
      await jobs.updateOne(
        { _id: m },
        { $set: { final: title } },
        { upsert: true },
      );
    }
    return title;
  }
  return { enabled, queue, sync, schedule, tick, status, finalize };
}

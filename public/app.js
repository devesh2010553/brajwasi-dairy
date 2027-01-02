const $ = (s) => document.querySelector(s),
  main = $("main"),
  modal = $("dialog");
let cfg,
  auth,
  data,
  month,
  selected = "",
  tab = "Customers",
  demoUser = "admin",
  timer;
const esc = (s) =>
  String(s)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
const icon = (n) =>
  n ? '<i class="icon" style="--i:url(/icons/' + n + '.svg)"></i>' : "";
const btn = (action, label = "", img = "", style = "", id = "") =>
  `<button type="button" data-act="${action}" data-id="${esc(id)}" class="${style}" aria-label="${esc(label || action)}">${icon(img)}${label}</button>`;
const money = (p) =>
  "₹" +
  (p / 100).toLocaleString("en-IN", {
    minimumFractionDigits: p % 100 ? 2 : 0,
    maximumFractionDigits: 2,
  });
const liters = (n) => n / 1000 + " L";
const brand =
  '<div class="brand"><span class="logo">' +
  '<img src="/brajwasi-dairy.svg" alt="" width="42" height="42">' +
  "</span>Brajwasi Dairy</div>";
const labelMonth = () =>
  new Date(month + "-01T00:00:00").toLocaleDateString("en-IN", {
    year: "numeric",
    month: "long",
  });
const current = () => data.users.find((u) => u.id === selected);
const initials = (n) =>
  esc(
    n
      .trim()
      .split(/\s+/)
      .slice(0, 2)
      .map((v) => v[0])
      .join("")
      .toUpperCase(),
  );
const avatar = (n) => '<span class="avatar">' + initials(n) + "</span>";
function notify(s) {
  clearTimeout(timer);
  const out = $("output");
  out.hidden = false;
  out.textContent = s;
  timer = setTimeout(() => (out.hidden = true), 5000);
}
function message(e) {
  const friendly = {
    "auth/invalid-credential": "Wrong email or password.",
    "auth/invalid-login-credentials": "Wrong email or password.",
    "auth/wrong-password": "Wrong email or password.",
    "auth/user-not-found": "Wrong email or password.",
    "auth/invalid-email": "Enter a valid email address.",
    "auth/too-many-requests": "Too many attempts. Please wait and try again.",
    "auth/network-request-failed":
      "Check your internet connection and try again.",
    "auth/popup-closed-by-user": "Google sign-in cancelled.",
    "auth/popup-blocked": "Allow pop-ups for Google sign-in.",
    "auth/unauthorized-domain":
      "This website needs to be authorized in Firebase.",
    "auth/user-disabled": "This account has been disabled.",
    "auth/operation-not-allowed": "This sign-in method is unavailable.",
  };
  return (
    friendly[e.code] ||
    (e.code?.startsWith?.("auth/")
      ? "Unable to sign in. Please try again."
      : e.message)
  );
}
function fail(e) {
  const target = modal.open ? $("dialog .error") : $("main .error");
  if (target) target.textContent = message(e);
  else notify(message(e));
}
async function api(path, body, retry = false) {
  const identity = auth?.currentUser;
  if (!cfg.demo && !identity) throw Error("Sign in to continue.");
  const headers = cfg.demo
    ? { "X-Demo": demoUser }
    : { Authorization: "Bearer " + (await identity.getIdToken(retry)) };
  const r = await fetch("/api/" + path, {
    headers: { ...headers, "Content-Type": "application/json" },
    method: body ? "POST" : "GET",
    body: body ? JSON.stringify(body) : undefined,
  });
  if (identity !== auth?.currentUser) throw Error("Account changed.");
  if (!cfg.demo && r.status === 401 && !retry) return api(path, body, true);
  if (!r.ok) {
    const result = await r.json().catch(() => ({}));
    if (!cfg.demo && r.status === 401) {
      await auth.signOut();
      notify("Session expired. Please sign in again.");
    }
    throw Error(result.error || "Request failed. Try again.");
  }
  return path.startsWith("pdf") || path.startsWith("archive.zip")
    ? r.blob()
    : r.json();
}
async function load() {
  const account = auth?.currentUser;
  const m = month;
  const result = await api("book?month=" + m);
  if (m !== month || account !== auth?.currentUser) return;
  if (
    !changes.size &&
    !busy &&
    !modal.open &&
    month === cfg.today.slice(0, 7) &&
    data &&
    result.today.slice(0, 7) !== month
  ) {
    cfg.today = result.today;
    month = result.today.slice(0, 7);
    return load();
  }
  if (changes.size) return;
  data = result;
  cfg.today = data.today;
  if (!cfg.demo && data.admin && !adminPath)
    return location.replace("/adminbd");
  if (!cfg.demo && !data.admin && adminPath) return location.replace("/");
  if (!data.admin) selected = data.users[0].id;
  render();
}
function render() {
  const admin = data.admin,
    u = current(),
    name = admin ? "Admin" : u.name;
  const tabs = admin
    ? ["Customers", "Bills", "Rates", "Announce", "Backup"]
    : ["Milk card", "Updates"];
  const items = admin
    ? ["users", "receipt-text", "tags", "megaphone", "archive"]
    : ["milk", "megaphone"];
  const view =
    tab === "Backup"
      ? backupPage()
      : tab === "Announce" || tab === "Updates"
        ? announcements()
        : u
          ? ledger(u)
          : tab === "Rates"
            ? pricing()
            : overview();
  main.innerHTML =
    (cfg.demo
      ? `<div class="demo">Demo · Sample data only ${btn("switch", admin ? "View as customer →" : "Return to admin →")}</div>`
      : "") +
    `<header><div class="wrap">${brand}<nav>${tabs.map((n, i) => btn("tab", n, items[i], tab === n || (!admin && tab === "Customers" && i === 0) ? "active" : "", n)).join("")}</nav><div class="inline">${standalone() ? "" : btn("Install", "", "download")}${btn("Notifications", "", "bell")}<button class="identity" data-act="Account">${avatar(name)}<span class="desktop">${esc(name)}</span>${icon("chevron-down")}</button></div></div></header>
 <section>${view}</section>`;
}
const stat = (img, title, val, color = "") =>
  `<div class="stat"><span class="badge ${color}">${icon(img)}</span><div><small>${title}</small><b>${val}</b></div></div>`;
const picker = () =>
  `<input aria-label="Month" class="month" type="month" min="2000-01" max="${cfg.today.slice(0, 7)}" value="${month}">`;
const ready = (u) => u.amount > 0 && u.status === "Unsent";
const status = (u) =>
  `<span class="chip ${["Sent", "Simulated"].includes(u.status) ? "good" : ""}">${u.amount ? u.status : "No bill"}</span>`;
function overview() {
  const bills = tab === "Bills",
    users = data.users,
    total = (k) => users.reduce((s, u) => s + u[k], 0);
  return `<div class="title"><div><h1>${bills ? "Monthly bills" : "Customers"}</h1><p>${bills ? "Review statements and send individual emails." : "Manage deliveries and monthly milk records."}</p></div><div class="inline">${picker()}${bills ? btn("brevo", "Check Brevo", "mail-check") + btn("sheets", "Export to Sheets", "sheet") + btn("bulk", "Send bills to everyone", "send", "primary") : btn("new", "Add customer", "plus", "primary")}</div></div>
 <div class="grid">${bills ? stat("mail", "Ready to send", users.filter(ready).length) : stat("users", "Customers", users.length)}${stat("milk", "Milk delivered", liters(total("cow") + total("buffalo")), "blue")}${stat("indian-rupee", "Total billed", money(total("amount")), "gold")}</div>
 <div class="panel"><div class="row pad"><h2>${labelMonth()} · ${bills ? "Statements" : "Delivery register"}</h2><input type="search" placeholder="Search customers" class="search"></div>
 <div class="scroll"><table class="stack"><thead><tr><th>Customer</th><th>${bills ? "Milk" : "Cow"}</th><th>${bills ? "Email status" : "Buffalo"}</th><th>Bill total</th><th>Actions</th></tr></thead><tbody>
 ${users
   .map(
     (
       u,
     ) => `<tr data-search="${esc([u.name, u.phone, u.email].join(" ").toLowerCase())}"><td><button class="link" data-act="open" data-id="${esc(u.id)}">${avatar(u.name)}<div><b>${esc(u.name)}</b><small>${esc(bills ? u.email : u.phone)}</small></div></button></td>
 <td data-label="${bills ? "Milk" : "Cow"}">${liters(u.cow + (bills ? u.buffalo : 0))}</td><td data-label="${bills ? "Status" : "Buffalo"}">${bills ? status(u) : liters(u.buffalo)}</td><td data-label="Total"><b>${money(u.amount)}</b></td><td><div class="inline">${bills ? btn("pdf", "PDF", "download", "", u.id) + (ready(u) ? btn("send", "Send", "send", "", u.id) : "") : btn("open", "Register", "notebook-pen", "", u.id) + btn("edit", "", "pencil", "plain", u.id)}</div></td></tr>`,
   )
   .join(
     "",
   )}</tbody></table></div><p class="pad empty" ${users.length ? "hidden" : ""}>No customers found.</p></div>`;
}
const milkKeys = ["a", "b", "c", "d"];
let changes = new Map(),
  busy = false;
function leave() {
  if (busy) return false;
  if (changes.size && !confirm("Discard your unsaved milk entries?"))
    return false;
  changes.clear();
  return true;
}
window.addEventListener("beforeunload", (e) => {
  if (changes.size || busy || sending) {
    e.preventDefault();
    e.returnValue = true;
  }
});
function ledger(u) {
  const admin = data.admin;
  const rows = u.rows
    .map((r) => {
      const edit = admin && dateOf(r.day) <= cfg.today;
      return `<tr data-day="${r.day}" class="${dateOf(r.day) === cfg.today ? "current" : ""}"><td>${r.amount != null ? btn("day", String(r.day).padStart(2, "0"), "", "link", r.day) : r.day}</td>${milkKeys.map((k, i) => `<td>${edit ? `<input type="text" inputmode="decimal" autocomplete="off" aria-label="Day ${r.day} ${["morning cow", "morning buffalo", "evening cow", "evening buffalo"][i]}" value="${r[k] == null ? "" : r[k] / 1000}" placeholder="–">` : r[k] == null ? "–" : r[k] / 1000}</td>`).join("")}<td>${r.amount == null ? "–" : money(r.amount)}</td></tr>`;
    })
    .join("");
  return `${admin ? btn("back", "All customers", "arrow-left", "plain") : ""}
 <div class="title"><div><h1>${admin ? esc(u.name) : "My milk card"}</h1><p>${admin ? esc(u.phone + " · " + u.email) : esc(u.name) + " · Monthly delivery record"}</p></div><div class="inline">${picker()}${btn("pdf", "PDF", "download", "", u.id)}${admin ? btn("edit", "Edit", "pencil", "", u.id) : ""}</div></div>
 ${
   admin
     ? ""
     : `<div class="hero">Total bill · ${labelMonth()}<strong>${money(u.amount)}</strong><p>${liters(u.cow + u.buffalo)} delivered this month</p></div>
 <div class="grid">${stat("milk", "Cow milk", liters(u.cow), "blue")}${stat("milk", "Buffalo milk", liters(u.buffalo), "gold")}${stat("calendar-check", "Entries", u.rows.filter((r) => r.amount != null).length + " / " + u.rows.length)}</div>`
 }
 <div class="panel register"><div class="pad"><h2>${admin ? "Monthly register" : "Daily milk register"}</h2><p>${admin ? "New entries · Cow " + money(u.customCow ?? data.rates.cow) + "/L · Buffalo " + money(u.customBuffalo ?? data.rates.buffalo) + "/L<br>Enter litres directly. Clear all four boxes to remove a day." : "Quantities in litres · Tap a recorded date for rates."}</p></div>
 <table class="ledger"><thead><tr><th rowspan="2">Day</th><th class="am" colspan="2">${icon("sunrise")}Morning</th><th class="pm" colspan="2">${icon("moon")}Evening</th><th rowspan="2">Total</th></tr><tr><th>Cow</th><th>Buffalo</th><th>Cow</th><th>Buffalo</th></tr></thead>
 <tbody>${rows}</tbody>
 <tfoot><tr><td>Total</td>${milkKeys.map((k) => "<td>" + u.rows.reduce((s, r) => s + (r[k] || 0), 0) / 1000 + "</td>").join("")}<td>${money(u.amount)}</td></tr></tfoot></table></div>
 ${admin ? `<div class="savebar row"><div><small id="count">Monthly total</small><b id="sum">${money(u.amount)}</b></div><button class="primary" data-act="save" disabled>${icon("check")}Save month</button></div>` : ""}`;
}
document.addEventListener("input", (e) => {
  if (!e.target.matches(".ledger input")) return;
  const tr = e.target.closest("tr"),
    day = Number(tr.dataset.day),
    u = current(),
    r = u.rows[day - 1];
  const fields = Array.from(tr.querySelectorAll("input"));
  let invalid = false;
  const values = fields.map((f) => {
    const value = f.value.trim();
    const bad =
      value !== "" &&
      (!/^(?:\d+(?:\.\d{0,3})?|\.\d{1,3})$/.test(value) ||
        Number(value) > 1000);
    f.setAttribute("aria-invalid", String(bad));
    invalid ||= bad;
    return Math.round(Number(value) * 1000);
  });
  const empty = fields.every((f) => !f.value.trim());
  const same = empty
    ? r.amount == null
    : r.amount != null && values.every((v, i) => v === r[milkKeys[i]]);
  if (!invalid && same) changes.delete(day);
  else changes.set(day, { day, values: empty ? null : values, invalid });
  tr.classList.toggle("changed", changes.has(day));
  const sum = [0, 0, 0, 0];
  let total = 0;
  for (const row of u.rows) {
    const change = changes.get(row.day);
    const v = change ? change.values : milkKeys.map((k) => row[k] || 0);
    let amount = 0;
    if (v && !change?.invalid) {
      v.forEach((x, i) => (sum[i] += x));
      amount = Math.round(
        ((v[0] + v[2]) * (row.cprice ?? u.customCow ?? data.rates.cow) +
          (v[1] + v[3]) *
            (row.bprice ?? u.customBuffalo ?? data.rates.buffalo)) /
          1000,
      );
      total += amount;
    }
    if (row.day === day)
      tr.lastElementChild.textContent = invalid
        ? "Check"
        : empty
          ? "–"
          : money(amount);
  }
  const bad = [...changes.values()].some((c) => c.invalid);
  const footer = $(".ledger tfoot tr").cells;
  sum.forEach((v, i) => (footer[i + 1].textContent = bad ? "–" : v / 1000));
  footer[5].textContent = $("#sum").textContent = bad
    ? "Invalid entry"
    : money(total);
  $("#count").textContent = bad
    ? "0–1000 L · up to 3 decimals"
    : changes.size
      ? changes.size + " days changed"
      : "Monthly total";
  $("[data-act=save]").disabled = bad || !changes.size;
});
async function saveMonth() {
  if (!changes.size || busy) return;
  const u = current(),
    list = Array.from(changes.values());
  if (list.some((r) => r.invalid)) return;
  if (
    list.some((r) => r.values === null) &&
    !confirm("Remove the cleared days from this bill?")
  )
    return;
  busy = true;
  const controls = document.querySelectorAll(
    "main button,main input:not(:disabled)",
  );
  controls.forEach((el) => (el.disabled = true));
  try {
    await api("month", {
      id: u.id,
      month,
      hash: u.hash,
      cow: u.customCow ?? data.rates.cow,
      buffalo: u.customBuffalo ?? data.rates.buffalo,
      changes: list,
    });
    changes.clear();
    await load();
    notify(
      data.backup.sheets.state === "Retry pending"
        ? "Saved in MongoDB. Sheets retry pending."
        : "Milk register saved",
    );
  } finally {
    busy = false;
    controls.forEach((el) => (el.disabled = false));
  }
}
function announcements() {
  return `<div class="title"><h1>Announcements</h1></div>${data.admin ? `<form class="panel pad" id="announce"><label>Message to all customers<textarea required maxlength="600" name="message" rows="4" placeholder="Write a dairy update…"></textarea></label>${submit("Publish announcement")}<p class="error"></p></form>` : ""}
 ${data.announcements.map((a) => `<article class="panel pad"><small>${new Date(a.createdAt).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" })}</small><p>${esc(a.message)}</p></article>`).join("") || "<p>No announcements yet.</p>"}`;
}
function dateOf(d) {
  return month + "-" + String(d).padStart(2, "0");
}
const field = (name, label, value = "", type = "text", extra = "required") =>
  `<label>${label}<input name="${name}" type="${type}" value="${esc(value)}" ${extra}></label>`;
const rateFields = (u, optional = false) =>
  '<div class="two">' +
  ["cow", "buffalo"]
    .map((k, i) =>
      field(
        k,
        (i ? "Buffalo" : "Cow") + " ₹ / L",
        u[k] == null ? "" : u[k] / 100,
        "number",
        `min=".01" max="1000" step=".01" placeholder="${data.rates[k] / 100}" ${optional ? "" : "required"}`,
      ),
    )
    .join("") +
  "</div>";
const submit = (s) => '<button class="primary">' + s + "</button>";
function pricing() {
  return `<div class="title"><h1>Milk rates</h1></div><form class="panel pad" id="rates"><h2>Default prices</h2><p>New entries use these prices unless a customer has a custom rate. Saved days keep their original rates.</p>${rateFields(data.rates)}<div class="error"></div>${submit("Save prices")}</form><div class="panel pad"><h2>Customer rates</h2>${data.users.map((u) => `<div class="row pad"><div>${esc(u.name)}<small>Cow ${money(u.customCow ?? data.rates.cow)} · Buffalo ${money(u.customBuffalo ?? data.rates.buffalo)} ${u.customCow || u.customBuffalo ? "· Custom" : ""}</small></div>${btn("edit", "Edit", "pencil", "", u.id)}</div>`).join("")}</div>`;
}
function popup(title, html) {
  modal.innerHTML = `<div class="row"><h2>${title}</h2>${btn("close", "", "x", "plain")}</div>${html}<p class="error"></p>`;
  if (!modal.open) modal.showModal();
}
function profile(u) {
  popup(
    u ? "Edit customer" : "Add customer",
    `<form id="customer">${field("name", "Full name", u?.name, "text", 'maxlength="60" required')}${field("phone", "Phone number", u?.phone, "tel")}${field("email", "Email for login and bills", u?.email, "email", u ? "disabled" : "required")}<input type="hidden" name="id" value="${esc(u?.id || "")}"><p>Optional custom prices. Leave blank for defaults.</p>${rateFields({ cow: u?.customCow, buffalo: u?.customBuffalo }, true)}${submit(u ? "Save changes" : "Create & email login")}${u ? btn("invite", "Resend setup link", "mail", "", u.id) : ""}</form>`,
  );
}
function entry(u, d) {
  const r = u.rows[d - 1];
  const prices =
    "Cow " +
    money(r.cprice ?? u.customCow ?? data.rates?.cow) +
    "/L · Buffalo " +
    money(r.bprice ?? u.customBuffalo ?? data.rates?.buffalo) +
    "/L";
  return popup(
    dateOf(d),
    "<p>" + prices + "</p><h3>" + money(r.amount) + "</h3>",
  );
}
let batch = [],
  sending = false;
let finalVersion = null;
function review(list, bulk = false) {
  finalVersion = bulk ? data.backup.version : null;
  if (bulk && !data.backup.canFinalize)
    return popup(
      "Month still open",
      "<p>Send all is available on the last day of " +
        labelMonth() +
        " (India time) or later. Choose a previous month for earlier bills.</p>",
    );

  batch = list;
  popup(
    "Review · " + labelMonth(),
    list.length || bulk
      ? `<p>${cfg.demo ? "Simulation only. " : ""}${bulk ? "The final register for every customer will be saved in Google Sheets before sending. " : ""}Each customer gets a separate email with their own PDF. Only unsent, positive balances are included. Changed bills can be sent again. Keep this page open until complete.</p>${list.map((u) => "<p>" + esc(u.email) + " · " + money(u.amount) + "</p>").join("")}<form id="send">${submit((cfg.demo ? "Simulate" : "Confirm") + " · " + list.length + " emails")}</form>`
      : "<p>No unsent bills with a positive total.</p>",
  );
}
async function deliver() {
  sending = true;
  const errors = [];
  let count = 0;
  try {
    let title = "";
    if (finalVersion) {
      modal.querySelector("h2").textContent = "Saving final register…";
      const result = await api("finalize", { month, version: finalVersion });
      title = result.title;
    }
    for (const u of batch) {
      modal.querySelector("h2").textContent =
        "Processing " + (count + errors.length + 1) + " of " + batch.length;
      try {
        await api("send", { id: u.id, hash: u.hash, month });
        count++;
      } catch (e) {
        errors.push(u.email + " — " + e.message);
      }
    }
    popup(
      cfg.demo ? "Simulation complete" : "Email results",
      "<p>" +
        count +
        " of " +
        batch.length +
        (cfg.demo ? " simulated" : " accepted by Brevo") +
        "</p>" +
        (title
          ? "<p>" +
            (cfg.demo ? "Simulated" : "Saved") +
            " · " +
            esc(title) +
            "</p>"
          : ""),
    );
    $("dialog .error").textContent = errors.join("\n");
    await load();
  } finally {
    sending = false;
  }
}
modal.oncancel = (e) => {
  if (sending) e.preventDefault();
};
document.addEventListener("input", (e) => {
  if (e.target.matches(".search")) {
    let found = 0;
    document.querySelectorAll("[data-search]").forEach((row) => {
      row.hidden = !row.dataset.search.includes(
        e.target.value.toLowerCase().trim(),
      );
      if (!row.hidden) found++;
    });
    $(".empty").hidden = !!found;
  }
});
document.addEventListener("change", (e) => {
  if (
    e.target.matches(".month") &&
    (!e.target.validity.valid ||
      !/^20\d\d-(0[1-9]|1[012])$/.test(e.target.value) ||
      e.target.value > cfg.today.slice(0, 7))
  ) {
    e.target.value = month;
    return;
  }
  if (e.target.matches(".month") && e.target.validity.valid && e.target.value) {
    if (!leave()) {
      e.target.value = month;
      return;
    }
    const prior = month;
    month = e.target.value;
    main.inert = true;
    load()
      .catch((err) => {
        month = prior;
        e.target.value = prior;
        fail(err);
      })
      .finally(() => (main.inert = false));
  }
});
function workbookCard(drive, users) {
  const intro =
    "<h2>Customer workbooks</h2><p>One private Google spreadsheet per customer, with a separate tab for each month. Only share individual files.</p>";
  if (!drive?.configured)
    return `<article class="panel pad drive">${intro}<details class="access"><summary>Set up Google Drive</summary><p>${cfg.demo ? "Demo mode does not access Google Drive." : "Set DRIVE_CLIENT_ID, DRIVE_CLIENT_SECRET and DRIVE_TOKEN_KEY on the server, then redeploy. Add the following redirect URI to the Google web client."}</p><code>${esc(location.origin)}/adminbd</code></details></article>`;
  if (!drive.connected)
    return `<article class="panel pad drive">${intro}<p>Connect the dairy owner's Google account. This creates a private folder and imports earlier delivery months.</p>${btn("driveStart", "Connect Google Drive", "folder-plus", "primary")}</article>`;
  const byUser = new Map(drive.records.map((f) => [f.id, f]));
  const link = (href, label) =>
    `<a target="_blank" rel="noopener noreferrer" href="${href}">${label} ↗</a>`;
  return `<article class="panel pad drive">${intro}<div class="row"><small>${esc(drive.email)} · ${drive.pending} pending for ${labelMonth()}</small>${drive.folder ? link("https://drive.google.com/drive/folders/" + encodeURIComponent(drive.folder), "Open folder") : ""}</div>
 ${drive.issue || drive.warning ? '<p class="error">' + esc(drive.issue || drive.warning) + "</p>" : ""}
 <div class="inline">${btn("driveSync", "Sync workbooks", "refresh-cw", "primary")}${btn("refresh", "Refresh status")}${btn("driveStart", "Reconnect")}</div>
 <details class="access"><summary>View workbooks and sharing</summary>
 ${users
   .map((u) => {
     const f = byUser.get(u.id);
     return `<div class="row drivefile"><div><b>${esc(u.name)}</b><small>${esc(u.email)}</small><small>${esc(f?.issue || (f?.synced ? "Synced" : "Waiting for sync"))}</small></div><div class="inline">${f ? link("https://docs.google.com/spreadsheets/d/" + encodeURIComponent(f.fileId) + "/edit", "Open") : ""}${f?.shared ? "<small>Viewer invited</small>" : f?.synced ? btn("shareBook", "Invite viewer", "user-plus", "", u.id) : ""}</div></div>`;
   })
   .join("")}</details></article>`;
}
let driveReturn;
function readDriveReturn() {
  const p = new URLSearchParams(location.search);
  if (!adminPath || !p.has("state")) return;
  history.replaceState(null, "", "/adminbd");
  const state = sessionStorage.getItem("dairyDriveState");
  sessionStorage.removeItem("dairyDriveState");
  driveReturn =
    state && state === p.get("state") && p.get("code")
      ? { state, code: p.get("code") }
      : { cancelled: true };
}
async function afterLogin() {
  if (!driveReturn || !data?.admin) return promptPush();
  const result = driveReturn;
  driveReturn = null;
  tab = "Backup";
  render();
  if (result.cancelled)
    return notify("Drive connection cancelled. Start again from Backup.");
  try {
    await api("drive/finish", result);
    await load();
    notify("Drive connected. Workbook creation is queued.");
  } catch (e) {
    popup("Drive connection", "<p>" + esc(e.message) + "</p>");
  }
}

function backupPage() {
  const b = data.backup,
    s = b.sheets,
    users = data.users;
  const saved = new Set(b.archived);
  const count = users.filter((u) => saved.has(u.hash)).length;
  const syncTime = s.syncedAt
    ? new Date(s.syncedAt).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" })
    : null;
  return `<div class="title"><div><h1>Backup</h1><p>${labelMonth()} · ${users.length} customer bills</p></div>${picker()}</div>
 ${workbookCard(b.drive, users)}<div class="backgrid">
 <article class="panel pad"><div class="row"><span class="badge">${icon("sheet")}</span><span class="chip ${s.state === "Synced" ? "good" : ""}">${esc(s.state)}</span></div><h2>Google Sheets</h2>
 <p>MilkBook ${month} updates automatically after a save. ${syncTime ? "Last sync " + esc(syncTime) + " IST." : ""}</p>
 ${s.issue ? '<p class="error">' + esc(s.issue) + "</p>" : ""}
 ${b.serviceEmail ? '<details class="access" ' + (s.issue ? "open" : "") + "><summary>Google Sheets access</summary><p>Share a private spreadsheet with this service account as Editor. Everyone with access can see all customer bills.</p><code>" + esc(b.serviceEmail) + "</code>" + (b.sheetId ? '<a href="https://docs.google.com/spreadsheets/d/' + encodeURIComponent(b.sheetId) + '/edit" target="_blank" rel="noopener noreferrer">Open spreadsheet</a>' : "") + "</details>" : ""}
 ${s.final ? "<small>Last month-end copy · " + esc(s.final) + "</small>" : ""}
 <div class="inline">${btn("sheets", "Sync now", "refresh-cw")}${btn("refresh", "Refresh status")}</div></article>
 <article class="panel pad"><div class="row"><span class="badge blue">${icon("cloud-upload")}</span><span class="chip">${count} / ${users.length} saved</span></div><h2>Cloudinary</h2><p>${cfg.demo ? "Demo mode simulates private uploads." : b.cloud ? "Save a private PDF for each customer. Unchanged copies are skipped." : "Add your Cloudinary credentials on the server to enable private PDF backups."}</p>
 ${btn("cloud", "Back up PDFs", "cloud-upload", "primary")}</article></div>
 <div class="panel"><div class="row pad"><div><h2>Customer PDFs</h2><p>Download one bill or a ZIP for ${labelMonth()}.</p></div>${btn("zip", "Download all", "folder-down")}</div>
 ${users.map((u) => `<div class="row fileline"><div class="inline">${avatar(u.name)}<div><b>${esc(u.name)}</b><small>${money(u.amount)} · ${saved.has(u.hash) ? "Backed up" : "Not backed up"}</small></div></div>${btn("pdf", "PDF", "download", "", u.id)}</div>`).join("")}</div>`;
}
function download(blob, filename) {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 20000);
}
async function cloudBackup() {
  const b = data.backup,
    done = new Set(b.archived);
  if (!cfg.demo && !b.cloud) throw Error("Cloudinary credentials are missing.");
  const list = data.users.filter((u) => !done.has(u.hash));
  if (!list.length) return notify("All current PDFs are backed up.");
  if (
    !confirm(
      "Save " +
        list.length +
        " private customer PDFs for " +
        labelMonth() +
        " in Cloudinary?",
    )
  )
    return;
  sending = true;
  const failures = [];
  let saved = 0;
  try {
    popup(
      "Preparing PDFs",
      "<p>Keep this page open until the uploads finish.</p>",
    );
    for (const [index, u] of list.entries()) {
      modal.querySelector("h2").textContent =
        "Backing up " + (index + 1) + " of " + list.length;
      try {
        await api("cloud", { id: u.id, month, hash: u.hash });
        saved++;
      } catch (e) {
        failures.push(u.name + " — " + e.message);
      }
    }
    popup(
      cfg.demo ? "Simulation complete" : "Backup results",
      "<p>" +
        saved +
        " of " +
        list.length +
        (cfg.demo ? " simulated." : " saved in Cloudinary.") +
        "</p>",
    );
    $("dialog .error").textContent = failures.join("\n");
    await load();
  } finally {
    sending = false;
  }
}

async function action(a, id) {
  const u = data?.users.find((x) => x.id === id);
  if (busy) return;
  if (["switch", "tab", "back", "open", "logout"].includes(a) && !leave())
    return;
  if (changes.size && ["edit", "pdf"].includes(a))
    throw Error("Save your changes first.");
  switch (a) {
    case "save":
      return saveMonth();
    case "invite":
      await api("invite", { id });
      modal.close();
      return notify(
        cfg.demo ? "Invitation simulated" : "Setup email submitted",
      );
    case "Install":
      if (installEvent) {
        await installEvent.prompt();
        installEvent = null;
        return;
      }
      return popup(
        "Install Brajwasi Dairy",
        "<p>On iPhone, open in Safari and choose Share → Add to Home Screen. On Android or desktop, open the browser menu and choose Install app or Add to Home screen if available.</p>",
      );
    case "allow":
      modal.close();
      return action("Notifications", "");
    case "close":
      return modal.close();
    case "switch":
      demoUser = data.admin ? selected || data.users[0].id : "admin";
      selected = "";
      tab = "Customers";
      return load();
    case "tab":
    case "back":
      selected = data.admin ? "" : data.users[0].id;
      tab = id || "Customers";
      return render();
    case "open":
      selected = id;
      render();
      return scrollTo(0, 0);
    case "edit":
    case "new":
      return profile(u);
    case "day":
      return entry(current(), +id);
    case "brevo": {
      const result = await api("brevo-check", {});
      return popup(
        "Brevo check",
        "<p>" +
          esc(result.message) +
          "</p><small>No email was sent by this check.</small>",
      );
    }
    case "driveStart": {
      if (location.origin + "/adminbd" !== data.backup.drive.redirect)
        return popup(
          "Open the main site",
          "<p>Sign in from " +
            esc(data.backup.drive.redirect) +
            " to connect Google Drive.</p>",
        );
      const connect = await api("drive/start", {});
      sessionStorage.setItem("dairyDriveState", connect.state);
      return location.assign(connect.url);
    }
    case "driveSync":
      await api("drive/sync", { month });
      await load();
      return notify("Workbooks queued. Use Refresh status to see progress.");
    case "shareBook":
      if (
        !confirm(
          "Give " +
            u.email +
            " viewer access to all months in " +
            u.name +
            "’s workbook? Google will email this invitation.",
        )
      )
        return;
      await api("drive/share", { id });
      await load();
      return notify("Viewer access granted.");
    case "cloud":
      return cloudBackup();
    case "refresh":
      return load();
    case "zip": {
      const m = month;
      notify("Preparing PDFs…");
      return download(
        await api("archive.zip?month=" + m),
        "Brajwasi-Dairy-" + m + ".zip",
      );
    }
    case "sheets": {
      if (cfg.demo) return notify("Google Sheets export requires live mode.");
      if (
        !confirm(
          "Export all customer names, emails, daily entries, rates and totals to the configured private spreadsheet? This replaces columns A–J in MilkBook " +
            month +
            ".",
        )
      )
        return;
      try {
        await api("sheets", { month });
      } catch (e) {
        await load();
        return popup("Google Sheets", "<p>" + esc(e.message) + "</p>");
      }
      await load();
      return notify("Monthly ledger exported to Google Sheets.");
    }
    case "bulk":
      return review(data.users.filter(ready), true);
    case "send":
      return review([u]);
    case "pdf": {
      const m = month;
      const name =
        u.name.replace(/[^\p{L}\p{M}\p{N} -]/gu, "").trim() || "Customer";
      return download(
        await api("pdf/" + encodeURIComponent(id) + "?month=" + m),
        name + "-" + m + ".pdf",
      );
    }
    case "Account":
      return popup(
        "Account",
        cfg.demo
          ? "<p>Demo mode. Use the switch above to change views.</p>"
          : "<p>" +
              esc(auth.currentUser.email) +
              "</p>" +
              btn("reset", "Email password reset link") +
              btn("logout", "Sign out"),
      );
    case "reset": {
      const email = auth.currentUser?.email || $("#login input").value.trim();
      if (!email) throw Error("Enter your email first.");
      await auth.sendPasswordResetEmail(email);
      modal.close();
      return notify("Check your email for a password reset link.");
    }
    case "google":
      return auth.signInWithPopup(new firebase.auth.GoogleAuthProvider());
    case "logout":
      try {
        if (localStorage.device) {
          await api("device", { token: localStorage.device, remove: true });
          localStorage.removeItem("device");
          await firebase.messaging().deleteToken();
        }
      } finally {
        modal.close();
        await auth.signOut();
      }
      return;
    case "Notifications": {
      if (cfg.demo)
        return popup(
          "Notifications",
          "<p>Live delivery and bill alerts require Firebase. This demo sends no notifications.</p>",
        );
      if (!cfg.vapid || !(await supportsPush()))
        throw Error(
          "Push is unavailable. Check browser support, HTTPS and VAPID settings.",
        );
      if (Notification.permission === "denied")
        return popup(
          "Notifications blocked",
          "<p>Open your browser’s site settings, allow notifications for this website, then tap the bell again.</p>",
        );
      if ((await Notification.requestPermission()) !== "granted")
        throw Error("Allow notifications in browser settings first.");
      const reg = await navigator.serviceWorker.register("/sw.js");
      await navigator.serviceWorker.ready;
      const token = await firebase
        .messaging()
        .getToken({ vapidKey: cfg.vapid, serviceWorkerRegistration: reg });
      await api("device", { token });
      localStorage.device = token;
      if (id !== "silent") return notify("Notifications enabled");
      return;
    }
  }
}
document.onclick = async (e) => {
  const b = e.target.closest("[data-act]");
  if (!b || sending) return;
  b.disabled = true;
  try {
    await action(b.dataset.act, b.dataset.id);
  } catch (e) {
    fail(e);
  } finally {
    b.disabled = false;
  }
};
document.onsubmit = async (e) => {
  e.preventDefault();
  const form = e.target,
    b = Object.fromEntries(new FormData(form)),
    button = form.querySelector("button");
  if (button.disabled) return;
  button.disabled = true;
  try {
    if (form.getAttribute("id") === "announce") {
      if (!confirm("Publish this message to all customers?")) return;
      await api("announce", b);
      await load();
      return notify("Announcement published");
    }
    if (form.getAttribute("id") === "login")
      return await auth.signInWithEmailAndPassword(b.email, b.password);
    if (form.getAttribute("id") === "send") return await deliver();
    {
      for (const k of ["cow", "buffalo"])
        b[k] = b[k] ? Math.round(b[k] * 100) : null;
      const result = await api(form.getAttribute("id"), b);
      if (result.invited) {
        modal.close();
        await load();
        return notify("Account created. Setup email submitted.");
      }
      if (result.password) {
        popup(
          "Customer created",
          "<p>Setup email was not sent. Share this temporary password privately with " +
            esc(b.email) +
            ". It is shown once. They can request a password reset link or sign in with Google using that address.</p><code>" +
            esc(result.password) +
            "</code>" +
            btn("close", "Done", "", "primary"),
        );
        return await load();
      }
    }
    modal.close();
    await load();
    notify("Changes saved");
  } catch (error) {
    fail(error);
  } finally {
    button.disabled = false;
  }
};
function login() {
  modal.close();
  changes.clear();
  data = null;
  selected = "";
  tab = "Customers";
  main.innerHTML = `<div class="login panel">${brand}<div class="hero"></div><h1>${adminPath ? "Admin sign in" : "Customer sign in"}</h1><p>Sign in with your registered dairy account.</p><form id="login">${field("email", "Email", "", "email")}${field("password", "Password", "", "password")}${submit("Sign in")}${btn("google", "Continue with Google")}${btn("reset", "Forgot password?", "", "plain")}<p class="error"></p></form></div>`;
}
async function start() {
  readDriveReturn();
  cfg = await (await fetch("/config")).json();
  month = cfg.today.slice(0, 7);
  if (cfg.demo) return load();
  firebase.initializeApp(cfg.config);
  auth = firebase.auth();
  if (await supportsPush())
    firebase.messaging().onMessage((m) => {
      notify(m.notification?.body || "Brajwasi Dairy updated");
      if (!modal.open && data && !changes.size && !$("form"))
        load().catch(fail);
    });
  auth.onAuthStateChanged((user) => {
    if (!user) return login();
    data = null;
    selected = "";
    tab = "Customers";
    changes.clear();
    modal.close();
    main.textContent = "Opening your dairy account…";
    load()
      .then(afterLogin)
      .catch((e) => {
        if (auth.currentUser !== user) return;
        main.innerHTML =
          '<div class="login panel">' +
          brand +
          '<p class="error"></p>' +
          btn("logout", "Sign out") +
          "</div>";
        fail(e);
      });
  });
}
document.addEventListener("visibilitychange", () => {
  if (
    !document.hidden &&
    data &&
    !changes.size &&
    !busy &&
    !modal.open &&
    !$("form") &&
    !$(".search")?.value
  )
    load().catch(fail);
});
const adminPath = location.pathname.startsWith("/adminbd");
let installEvent = null;
const standalone = () =>
  matchMedia("(display-mode: standalone)").matches || navigator.standalone;
window.addEventListener("beforeinstallprompt", (event) => {
  event.preventDefault();
  installEvent = event;
});
if ("serviceWorker" in navigator)
  navigator.serviceWorker
    .register("/sw.js")
    .catch(() => notify("App installation unavailable."));
async function supportsPush() {
  try {
    return await firebase.messaging.isSupported();
  } catch {
    return false;
  }
}
async function promptPush() {
  if (
    !data ||
    !cfg.vapid ||
    !("Notification" in window) ||
    !(await supportsPush())
  )
    return;
  if (Notification.permission === "granted") {
    try {
      await action("Notifications", "silent");
    } catch {
      notify("Tap the bell to reconnect notifications.");
    }
    return;
  }
  if (!modal.open)
    popup(
      "Dairy notifications",
      "<p>" +
        (Notification.permission === "denied"
          ? "Notifications are blocked. Allow them in browser site settings, then tap the bell."
          : "Get notified about delivery changes, bills and announcements.") +
        "</p>" +
        btn("allow", "Enable notifications", "bell", "primary") +
        btn("close", "Later"),
    );
}
setInterval(() => {
  if (!data || busy || sending || modal.open || document.hidden || changes.size)
    return;
  const now = new Date(Date.now() + 19800000).toISOString().slice(0, 10);
  if (now !== cfg.today) {
    if (!$("form")) load().catch(fail);
  }
}, 60000);
start().catch((e) => {
  main.textContent = e.message;
});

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
  icon("milk") +
  "</span>MilkBook</div>";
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
function fail(e) {
  const target = modal.open ? $("dialog .error") : $("main .error");
  if (target) target.textContent = e.message;
  else notify(e.message);
}
async function api(path, body) {
  const headers = cfg.demo
    ? { "X-Demo": demoUser }
    : { Authorization: "Bearer " + (await auth.currentUser.getIdToken()) };
  const r = await fetch("/api/" + path, {
    headers: { ...headers, "Content-Type": "application/json" },
    method: body ? "POST" : "GET",
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!r.ok) throw Error((await r.json()).error);
  return path.startsWith("pdf") ? r.blob() : r.json();
}
async function load() {
  const m = month;
  const result = await api("book?month=" + m);
  if (m !== month) return;
  data = result;
  if (!data.admin) selected = data.users[0].id;
  render();
}
function render() {
  const admin = data.admin,
    u = current(),
    name = admin ? "Admin" : u.name;
  main.innerHTML =
    (cfg.demo
      ? `<div class="demo">Demo · Sample data only ${btn("switch", admin ? "View as customer →" : "Return to admin →")}</div>`
      : "") +
    `<header><div class="wrap">${brand}<nav>${admin ? ["Customers", "Bills", "Pricing"].map((n, i) => btn("tab", n, ["users", "receipt-text", "tags"][i], tab === n ? "active" : "", n)).join("") : ""}</nav><div class="inline">${btn("Notifications", "", "bell")}<button class="identity" data-act="Account">${avatar(name)}<span class="desktop">${esc(name)}</span>${icon("chevron-down")}</button></div></div></header>
 <section>${u ? ledger(u) : tab === "Pricing" ? pricing() : overview()}</section>`;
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
  return `<div class="title"><div><h1>${bills ? "Monthly bills" : "Customers"}</h1><p>${bills ? "Review statements and send individual emails." : "Manage deliveries and monthly milk records."}</p></div><div class="inline">${picker()}${bills ? btn("sheets", "Export to Sheets", "sheet") + btn("bulk", "Send bills to everyone", "send", "primary") : btn("new", "Add customer", "plus", "primary")}</div></div>
 <div class="grid">${bills ? stat("mail", "Ready to send", users.filter(ready).length) : stat("users", "Customers", users.length)}${stat("milk", "Milk delivered", liters(total("cow") + total("buffalo")), "blue")}${stat("indian-rupee", "Total billed", money(total("amount")), "gold")}</div>
 <div class="panel"><div class="row pad"><h2>${labelMonth()} · ${bills ? "Statements" : "Delivery register"}</h2><input type="search" placeholder="Search customers" class="search"></div>
 <div class="scroll"><table class="stack"><thead><tr><th>Customer</th><th>${bills ? "Milk" : "Cow"}</th><th>${bills ? "Email status" : "Buffalo"}</th><th>Bill total</th><th>Actions</th></tr></thead><tbody>
 ${users
   .map(
     (
       u,
     ) => `<tr data-search="${esc([u.name, u.phone, u.email].join(" ").toLowerCase())}"><td><button class="link" data-act="open" data-id="${esc(u.id)}">${avatar(u.name)}<div><b>${esc(u.name)}</b><small>${esc(bills ? u.email : u.phone)}</small></div></button></td>
 <td data-label="${bills ? "Milk" : "Cow"}">${liters(u.cow + (bills ? u.buffalo : 0))}</td><td data-label="${bills ? "Status" : "Buffalo"}">${bills ? status(u) : liters(u.buffalo)}</td><td data-label="Total"><b>${money(u.amount)}</b></td><td><div class="inline">${bills ? btn("pdf", "PDF", "download", "", u.id) + (ready(u) ? btn("send", "Send", "send", "", u.id) : "") : btn("entry", "Entry", "plus", "", u.id) + btn("edit", "", "pencil", "plain", u.id)}</div></td></tr>`,
   )
   .join(
     "",
   )}</tbody></table></div><p class="pad empty" ${users.length ? "hidden" : ""}>No customers found.</p></div>`;
}
function ledger(u) {
  const admin = data.admin,
    tot = (k) => u.rows.reduce((s, r) => s + (r[k] || 0), 0);
  return `${admin ? btn("back", "All customers", "arrow-left", "plain") : ""}<div class="title"><div><h1>${admin ? esc(u.name) : "My milk card"}</h1><p>${admin ? esc(u.phone + " · " + u.email) : esc(u.name) + " · Monthly delivery record"}</p></div><div class="inline">${picker()}${btn("pdf", "Download PDF", "download", "primary", u.id)}${admin ? btn("edit", "Edit", "pencil", "", u.id) : ""}</div></div>
 <div class="hero">Total bill · ${labelMonth()}<strong>${money(u.amount)}</strong><p>${liters(u.cow + u.buffalo)} delivered over ${u.rows.filter((r) => r.amount).length} day${u.rows.filter((r) => r.amount).length === 1 ? "" : "s"}</p></div>
 <div class="grid">${stat("milk", "Cow milk", liters(u.cow), "blue")}${stat("milk", "Buffalo milk", liters(u.buffalo), "gold")}${stat("calendar-check", "Entries", u.rows.filter((r) => r.amount != null).length + " / " + u.rows.length)}</div>
 <div class="panel"><div class="row pad"><div><h2>Daily milk register</h2><p>Quantities in litres · Tap a day for rates${admin ? " or edits" : ""}</p></div>${admin ? btn("entry", "Add entry", "plus", "primary", u.id) : ""}</div>
 <table class="ledger"><thead><tr><th rowspan="2">Day</th><th class="am" colspan="2">${icon("sunrise")}Morning</th><th class="pm" colspan="2">${icon("moon")}Evening</th><th rowspan="2">Total</th></tr><tr><th>Cow</th><th>Buffalo</th><th>Cow</th><th>Buffalo</th></tr></thead>
 <tbody>${u.rows.map((r) => `<tr class="${dateOf(r.day) === cfg.today ? "current" : ""}"><td>${dateOf(r.day) <= cfg.today && (admin || r.amount != null) ? btn("day", String(r.day).padStart(2, "0"), "", "link", r.day) : r.day}</td>${["a", "b", "c", "d"].map((k) => "<td>" + (r[k] == null ? "–" : r[k] / 1000) + "</td>").join("")}<td>${r.amount == null ? "–" : money(r.amount)}</td></tr>`).join("")}</tbody>
 <tfoot><tr><td>Total</td>${["a", "b", "c", "d"].map((k) => "<td>" + tot(k) / 1000 + "</td>").join("")}<td>${money(u.amount)}</td></tr></tfoot></table></div>`;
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
  return `<div class="title"><h1>Milk pricing</h1></div><form class="panel pad" id="rates"><h2>Default prices</h2><p>New entries use these prices unless a customer has a custom rate. Saved days keep their original rates.</p>${rateFields(data.rates)}<div class="error"></div>${submit("Save prices")}</form><div class="panel pad"><h2>Customer rates</h2>${data.users.map((u) => `<div class="row pad"><div>${esc(u.name)}<small>Cow ${money(u.customCow ?? data.rates.cow)} · Buffalo ${money(u.customBuffalo ?? data.rates.buffalo)} ${u.customCow || u.customBuffalo ? "· Custom" : ""}</small></div>${btn("edit", "Edit", "pencil", "", u.id)}</div>`).join("")}</div>`;
}
function popup(title, html) {
  modal.innerHTML = `<div class="row"><h2>${title}</h2>${btn("close", "", "x", "plain")}</div>${html}<p class="error"></p>`;
  if (!modal.open) modal.showModal();
}
function profile(u) {
  popup(
    u ? "Edit customer" : "Add customer",
    `<form id="customer">${field("name", "Full name", u?.name, "text", 'maxlength="60" required')}${field("phone", "Phone number", u?.phone, "tel")}${field("email", "Email for login and bills", u?.email, "email", u ? "disabled" : "required")}<input type="hidden" name="id" value="${esc(u?.id || "")}"><p>Optional custom prices. Leave blank for defaults.</p>${rateFields({ cow: u?.customCow, buffalo: u?.customBuffalo }, true)}${submit(u ? "Save changes" : "Create account")}</form>`,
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
  if (!data.admin)
    return popup(
      dateOf(d),
      "<p>" + prices + "</p><h3>" + money(r.amount) + "</h3>",
    );
  popup(
    "Delivery · " + esc(u.name),
    `<form id="entry" data-id="${esc(u.id)}">${field("date", "Delivery date", dateOf(d), "date", `min="${dateOf(1)}" max="${[cfg.today, dateOf(u.rows.length)].sort()[0]}" required`)}<p>${prices}</p>${[
      "Morning",
      "Evening",
    ]
      .map(
        (s, i) =>
          "<h3>" +
          s +
          '</h3><div class="two">' +
          ["Cow", "Buffalo"]
            .map((l, j) => {
              const k = "abcd"[2 * i + j];
              return field(
                k,
                l + " (L)",
                (r[k] || 0) / 1000,
                "number",
                'min="0" max="1000" step=".001" required',
              );
            })
            .join("") +
          "</div>",
      )
      .join(
        "",
      )}${submit("Save entry")}${r.amount != null ? btn("clear", "Remove entry", "trash-2", "danger") : ""}</form>`,
  );
}
let batch = [],
  sending = false;
function review(list) {
  batch = list;
  popup(
    "Review · " + labelMonth(),
    list.length
      ? `<p>${cfg.demo ? "Simulation only. " : ""}Each customer gets a separate email with their own PDF. Only unsent, positive balances are included. Changed bills can be sent again. Keep this page open until complete.</p>${list.map((u) => "<p>" + esc(u.email) + " · " + money(u.amount) + "</p>").join("")}<form id="send">${submit((cfg.demo ? "Simulate" : "Confirm") + " · " + list.length + " emails")}</form>`
      : "<p>No unsent bills with a positive total.</p>",
  );
}
async function deliver() {
  sending = true;
  const errors = [];
  let count = 0;
  try {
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
        "</p>",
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
  if (e.target.matches(".month") && e.target.validity.valid && e.target.value) {
    month = e.target.value;
    load().catch(fail);
  }
  if (e.target.name === "date" && e.target.validity.valid)
    entry(
      data.users.find((u) => u.id === e.target.form.dataset.id),
      +e.target.value.slice(-2),
    );
});
async function action(a, id) {
  const u = data?.users.find((x) => x.id === id);
  switch (a) {
    case "close":
      return modal.close();
    case "switch":
      demoUser = data.admin ? selected || data.users[0].id : "admin";
      selected = "";
      tab = "Customers";
      return load();
    case "tab":
    case "back":
      selected = "";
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
    case "entry":
      return entry(
        u,
        month === cfg.today.slice(0, 7) ? +cfg.today.slice(-2) : 1,
      );
    case "clear": {
      const f = $("#entry");
      if (!confirm("Remove this day from the bill?")) return;
      await api("entry", {
        clear: true,
        month,
        id: f.dataset.id,
        day: +f.date.value.slice(-2),
      });
      modal.close();
      return load();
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
      await api("sheets", { month });
      return notify("Monthly ledger exported to Google Sheets.");
    }
    case "bulk":
      return review(data.users.filter(ready));
    case "send":
      return review([u]);
    case "pdf": {
      const link = document.createElement("a");
      link.href = URL.createObjectURL(
        await api("pdf/" + encodeURIComponent(id) + "?month=" + month),
      );
      link.download = "MilkBook-" + month + ".pdf";
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 20000);
      return;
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
      if (!cfg.vapid || !(await firebase.messaging.isSupported()))
        throw Error(
          "Push is unavailable. Check browser support, HTTPS and VAPID settings.",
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
      return notify("Notifications enabled");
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
    if (form.getAttribute("id") === "login")
      return await auth.signInWithEmailAndPassword(b.email, b.password);
    if (form.getAttribute("id") === "send") return await deliver();
    if (form.getAttribute("id") === "entry")
      await api("entry", {
        id: form.dataset.id,
        day: +b.date.slice(-2),
        month,
        values: [b.a, b.b, b.c, b.d].map((v) => Math.round(v * 1000)),
      });
    else {
      for (const k of ["cow", "buffalo"])
        b[k] = b[k] ? Math.round(b[k] * 100) : null;
      const result = await api(form.getAttribute("id"), b);
      if (result.password) {
        popup(
          "Customer created",
          "<p>Share this temporary password privately with " +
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
  data = null;
  selected = "";
  tab = "Customers";
  main.innerHTML = `<div class="login panel">${brand}<div class="hero"></div><h1>Welcome back</h1><p>Sign in with your registered dairy account.</p><form id="login">${field("email", "Email", "", "email")}${field("password", "Password", "", "password")}${submit("Sign in")}${btn("google", "Continue with Google")}${btn("reset", "Forgot password?", "", "plain")}<p class="error"></p></form></div>`;
}
async function start() {
  cfg = await (await fetch("/config")).json();
  month = cfg.today.slice(0, 7);
  if (cfg.demo) return load();
  firebase.initializeApp(cfg.config);
  auth = firebase.auth();
  if (await firebase.messaging.isSupported())
    firebase.messaging().onMessage((m) => {
      notify(m.notification?.body || "MilkBook updated");
      if (!modal.open && data) load().catch(fail);
    });
  auth.onAuthStateChanged((user) => {
    if (!user) return login();
    load().catch((e) => {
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
    !modal.open &&
    !$("form") &&
    !$(".search")?.value
  )
    load().catch(fail);
});
start().catch((e) => {
  main.textContent = e.message;
});

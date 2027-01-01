import { settings } from "./brevo.js";
import { getAuth } from "firebase-admin/auth";
import { money } from "./billing.js";
export const brand = "Brajwasi Dairy";
export function billText(u, m, bill) {
  const rates = [
    ...new Set(
      bill.rows
        .filter((r) => r.amount != null)
        .map(
          (r) =>
            "Cow ₹" +
            money(r.cprice) +
            "/L, buffalo ₹" +
            money(r.bprice) +
            "/L",
        ),
    ),
  ];
  const period = new Date(m + "-01T00:00:00Z").toLocaleDateString("en-IN", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
  return [
    "Hello " + u.name + ",",
    "",
    "Your milk bill for " + period + " is ₹" + money(bill.amount) + ".",
    "Cow milk: " + bill.cow / 1000 + " L",
    "Buffalo milk: " + bill.buffalo / 1000 + " L",
    "Your rates:",
    ...rates,
    "",
    "Your daily bill is attached as a PDF.",
    "Thank you,",
    brand,
  ].join("\n");
}
export async function email(to, subject, textContent, attachment) {
  const { key, sender, error } = settings();
  if (error) throw Error(error);
  return fetch("https://api.brevo.com/v3/smtp/email", {
    redirect: "error",
    method: "POST",
    signal: AbortSignal.timeout(20000),
    headers: {
      "api-key": key,
      "content-type": "application/json",
    },
    body: JSON.stringify({
      sender: { name: brand, email: sender },
      to: [{ email: to }],
      subject,
      textContent,
      attachment,
    }),
  });
}
export async function invite(user) {
  const { APP_URL, RENDER_EXTERNAL_URL, BREVO_SENDER, BREVO_API_KEY } =
    process.env;
  const home = (APP_URL || RENDER_EXTERNAL_URL || "").replace(/\/$/, "");
  if (!BREVO_SENDER || !BREVO_API_KEY || !/^https:\/\/[\w.-]+$/.test(home))
    return false;
  try {
    const record = await getAuth().getUserByEmail(user.email);
    if (record.uid !== user.id || record.disabled) return false;
    const link = await getAuth().generatePasswordResetLink(user.email);
    const result = await email(
      user.email,
      "Your Brajwasi Dairy login",
      [
        "Welcome to Brajwasi Dairy.",
        "",
        "Your login email: " + user.email,
        "Set your password using this private link:",
        link,
        "",
        "Sign in at " + home + "/",
        "You can also use Google with the same email address.",
        "Never share your password or setup link.",
      ].join("\n"),
    );
    return result.ok;
  } catch {
    return false;
  }
}

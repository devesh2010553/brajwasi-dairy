const base = "https://api.brevo.com/v3/";
export function settings(env = process.env) {
  const key = env.BREVO_API_KEY?.trim(),
    sender = env.BREVO_SENDER?.trim();
  if (!key || /\s|["']/.test(key) || key.startsWith("xsmtpsib-"))
    return {
      error:
        "Check BREVO_API_KEY. Use the Brevo API key without quotes or spaces, not an SMTP key.",
    };
  if (!sender || !/^[^\s@<>"']+@[^\s@<>"']+\.[^\s@<>"']+$/.test(sender))
    return {
      error:
        "Use only your verified sender email in BREVO_SENDER, without a name or angle brackets.",
    };
  return { key, sender };
}
// Return only fixed explanations. Provider messages can include addresses, keys or other private data.
export function explanation(status, body = {}) {
  const info = (
    String(body?.code || "") +
    " " +
    String(body?.message || "")
  ).toLowerCase();
  let reason = "Check Brevo transactional logs and account alerts.";
  if (
    /unrecognised ip|unrecognized ip|unauthorized ip|unauthorised ip|ip address|whitelist|ip restriction/.test(
      info,
    )
  )
    reason =
      "Brevo blocked an IP address. Compare its alert with your Render outbound IPs before authorizing it.";
  else if (status === 429)
    reason = "Rate limit reached. Wait before trying again.";
  else if (status === 402 || /credit|quota|daily limit/.test(info))
    reason = "Check your Brevo sending credits, limits and account activation.";
  else if (
    /suspend|not activated|not enabled|activate your|account.*blocked/.test(
      info,
    )
  )
    reason =
      "Check Brevo account activation and transactional email restrictions.";
  else if (status === 401 || /key not found|invalid api key/.test(info))
    reason = "Check BREVO_API_KEY in Render and the API key status in Brevo.";
  else if (/sender|from email/.test(info))
    reason =
      "Verify BREVO_SENDER under Senders in the same Brevo account as your API key.";
  else if (status === 403)
    reason = "Access denied. Check API permissions and account restrictions.";
  else if (/attachment/.test(info))
    reason = "Brevo rejected the attachment. Check the bill PDF.";
  else if (/recipient|invalid email/.test(info))
    reason = "Check the recipient address and any Brevo blocks.";
  else if (status === 400 || status === 422)
    reason = "The request was invalid. Check sender, recipient and attachment.";
  else if (status >= 500) reason = "Brevo service error.";
  return "Brevo " + status + " · " + reason;
}
export async function diagnose(env = process.env, request = fetch) {
  const { key, sender, error } = settings(env);
  if (error) return error;
  try {
    for (const path of ["account", "senders"]) {
      const result = await request(base + path, {
        headers: { "api-key": key, accept: "application/json" },
        signal: AbortSignal.timeout(10000),
        redirect: "error",
      });
      const body = await result.json().catch(() => null);
      if (!result.ok) return explanation(result.status, body);
      if (!body) return "Unexpected Brevo response. Try again later.";
      if (path === "account" && body.relay?.enabled === false)
        return "Brevo reports that transactional relay is disabled. Check your transactional email activation.";
      if (path === "senders") {
        const match = body.senders?.find(
          (s) => s.email?.toLowerCase() === sender.toLowerCase(),
        );
        if (!match)
          return "BREVO_SENDER was not found in the sender list for this API key. Check the email and Brevo account.";
        if (match.active !== true)
          return "Your Brevo sender is not active. Complete sender verification.";
      }
    }
    return "Brevo accepted the API key and lists your sender as active. Delivery and recipient status are untested.";
  } catch {
    return "Could not reach Brevo. Check the connection and try again.";
  }
}

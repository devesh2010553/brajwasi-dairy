import { GoogleAuth, JWT } from "google-auth-library";
import { randomInt } from "node:crypto";
let auth;
export function configureSheets(account) {
  const scopes = ["https://www.googleapis.com/auth/spreadsheets"];
  auth = new GoogleAuth({
    authClient: account
      ? new JWT({
          email: account.client_email,
          key: account.private_key,
          scopes,
        })
      : undefined,
    projectId: account?.project_id,
    scopes,
  });
  return auth;
}
export function sheetRequests(
  month,
  users,
  existing,
  title = "MilkBook " + month,
) {
  const final = title.startsWith("Final ");
  const sheetId = existing?.sheetId ?? randomInt(1, 2147483647);
  const rows = [
    [
      "Customer",
      "Email",
      "Cow L",
      "Buffalo L",
      "Bill INR",
      final ? "Status at review" : "Email status",
    ],
  ];
  for (const u of users)
    rows.push([
      u.name,
      u.email,
      u.cow / 1000,
      u.buffalo / 1000,
      u.amount / 100,
      u.status,
    ]);
  const section = rows.length + 1;
  rows.push(
    [],
    [
      "Customer",
      "Email",
      "Date",
      "AM cow L",
      "AM buffalo L",
      "PM cow L",
      "PM buffalo L",
      "Cow ₹/L",
      "Buffalo ₹/L",
      "Daily INR",
    ],
  );
  for (const u of users)
    for (const r of u.rows)
      if (final || r.amount != null)
        rows.push([
          u.name,
          u.email,
          month + "-" + String(r.day).padStart(2, "0"),
          ...(r.amount == null
            ? ["", "", "", "", "", "", ""]
            : [
                r.a / 1000,
                r.b / 1000,
                r.c / 1000,
                r.d / 1000,
                r.cprice / 100,
                r.bprice / 100,
                r.amount / 100,
              ]),
        ]);
  const gridProperties = {
    rowCount: Math.max(rows.length, existing?.gridProperties.rowCount || 100),
    columnCount: Math.max(10, existing?.gridProperties.columnCount || 0),
    frozenRowCount: 1,
  };
  const requests = existing
    ? [
        {
          updateSheetProperties: {
            properties: { sheetId, gridProperties },
            fields: "gridProperties(rowCount,columnCount,frozenRowCount)",
          },
        },
      ]
    : [{ addSheet: { properties: { sheetId, title, gridProperties } } }];
  // Explicit string values keep names beginning with '=' literal. A bounded range clears stale rows in A:J.
  requests.push({
    updateCells: {
      range: {
        sheetId,
        startRowIndex: 0,
        endRowIndex: gridProperties.rowCount,
        startColumnIndex: 0,
        endColumnIndex: 10,
      },
      fields: "userEnteredValue,userEnteredFormat",
      rows: rows.map((row, i) => ({
        values: row.map((v) => ({
          userEnteredValue:
            typeof v === "number" ? { numberValue: v } : { stringValue: v },
          ...(i === 0 || i === section
            ? {
                userEnteredFormat: {
                  backgroundColor: { red: 0.04, green: 0.44, blue: 0.37 },
                  textFormat: {
                    bold: true,
                    foregroundColor: { red: 1, green: 1, blue: 1 },
                  },
                },
              }
            : {}),
        })),
      })),
    },
  });
  requests.push({
    autoResizeDimensions: {
      dimensions: {
        sheetId,
        dimension: "COLUMNS",
        startIndex: 0,
        endIndex: 10,
      },
    },
  });
  return requests;
}
export async function exportMonth(
  id,
  month,
  users,
  client = auth,
  title = "MilkBook " + month,
) {
  const url = "https://sheets.googleapis.com/v4/spreadsheets/" + id;
  const { data } = await client.request({
    url,
    params: { fields: "sheets(properties(sheetId,title,gridProperties))" },
    timeout: 15000,
  });
  const existing = data.sheets.find(
    (s) => s.properties.title === title,
  )?.properties;
  if (existing && title.startsWith("Final ")) return;
  await client.request({
    url: url + ":batchUpdate",
    method: "POST",
    data: { requests: sheetRequests(month, users, existing, title) },
    timeout: 60000,
  });
}

// Never expose provider response bodies, signed requests or tokens in logs or in the admin page.
export function sheetIssue(error) {
  const status = Number(error?.response?.status || error?.code);
  const raw = error?.response?.data?.error;
  const reason = String(
    raw?.details?.[0]?.reason || raw?.errors?.[0]?.reason || "",
  );
  const text = reason + " " + String(raw?.message || error?.message || "");
  if (
    /SERVICE_DISABLED|accessNotConfigured|has not been used|api.*disabled/i.test(
      text,
    )
  )
    return "Enable the Google Sheets API in the Firebase service account project, then retry.";
  if (status === 429 || /quota|rateLimit/i.test(text))
    return "Sheets quota reached. Sync will retry automatically.";
  if (status === 401 || /invalid_grant|invalid_client|invalid jwt/i.test(text))
    return "Check the Firebase service account credentials on the server.";
  if (status === 403 || /PERMISSION_DENIED/i.test(text))
    return "Sheets denied access. Share the spreadsheet with the service account as Editor and check protected ranges.";
  if (status === 404)
    return "Spreadsheet unavailable. Check GOOGLE_SHEET_ID and grant the service account Editor access.";
  if (status === 400)
    return "Sheets rejected the request. Check the destination tab, spreadsheet limits and formatting.";
  if (status >= 500 || /timeout|network|ECONN/i.test(text))
    return "Google Sheets is temporarily unreachable. Sync will retry.";
  return "Could not complete Sheets sync. Check service account access, API activation and the spreadsheet ID.";
}

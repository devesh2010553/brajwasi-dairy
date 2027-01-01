import { readFileSync, existsSync } from "node:fs";
import { initializeApp, cert, applicationDefault } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";

export function readServiceAccount(value, projectId) {
  const input = value.trim();
  let account;
  try {
    const text = input.startsWith("{") ? input : readFileSync(input, "utf8");
    account = JSON.parse(text.trim());
  } catch {
    throw Error(
      "GOOGLE_APPLICATION_CREDENTIALS must be a complete service account JSON object or a readable JSON file path.",
    );
  }
  if (
    account?.type !== "service_account" ||
    typeof account.client_email !== "string" ||
    typeof account.private_key !== "string"
  )
    throw Error(
      "Use the Firebase Admin service account JSON in GOOGLE_APPLICATION_CREDENTIALS.",
    );
  if (account.project_id !== projectId)
    throw Error(
      "Firebase service account and web config belong to different projects.",
    );
  return {
    type: "service_account",
    project_id: account.project_id,
    client_email: account.client_email,
    private_key: account.private_key.replaceAll("\\n", "\n"),
  };
}

export function configureFirebase(env) {
  const raw = JSON.parse(env.FIREBASE_WEB_CONFIG || "{}");
  const config = {};
  for (const key of [
    "apiKey",
    "authDomain",
    "projectId",
    "storageBucket",
    "messagingSenderId",
    "appId",
    "measurementId",
  ]) {
    if (typeof raw[key] === "string") config[key] = raw[key].trim();
  }
  if (
    !env.ADMIN_UID?.trim() ||
    !config.apiKey ||
    !config.projectId ||
    !config.authDomain
  )
    throw Error("Check ADMIN_UID and FIREBASE_WEB_CONFIG.");
  const source =
    env.GOOGLE_APPLICATION_CREDENTIALS?.trim() ||
    (existsSync("/etc/secrets/firebase-admin.json")
      ? "/etc/secrets/firebase-admin.json"
      : "");
  let credential, account;
  if (source) {
    account = readServiceAccount(source, config.projectId);
    try {
      credential = cert(account);
    } catch {
      throw Error(
        "Invalid Firebase service account. Check the private key file.",
      );
    }
  } else credential = applicationDefault();
  initializeApp({ projectId: config.projectId, credential });
  return { config, account };
}
export async function verifySession(
  header,
  verify = (token) => getAuth().verifyIdToken(token, true),
) {
  const match = /^Bearer ([^\s]+)$/i.exec(header || "");
  if (!match) return { status: 401, error: "Sign in to continue." };
  try {
    const { uid } = await verify(match[1]);
    return { uid };
  } catch (e) {
    const code = e.code || "unknown";
    if (
      [
        "auth/id-token-expired",
        "auth/id-token-revoked",
        "auth/user-disabled",
        "auth/user-not-found",
        "auth/invalid-id-token",
        "auth/argument-error",
      ].includes(code)
    )
      return {
        status: 401,
        error: "Your session ended. Please sign in again.",
      };
    console.error("Firebase Admin verification failed", code);
    return {
      status: 503,
      error:
        "Sign-in service unavailable. Ask the dairy to check its Firebase setup.",
    };
  }
}

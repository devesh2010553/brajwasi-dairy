import { readFileSync, existsSync } from "node:fs";
import { initializeApp, cert, applicationDefault } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";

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
  const path =
    env.GOOGLE_APPLICATION_CREDENTIALS?.trim() ||
    (existsSync("/etc/secrets/firebase-admin.json")
      ? "/etc/secrets/firebase-admin.json"
      : "");
  let credential;
  if (path) {
    env.GOOGLE_APPLICATION_CREDENTIALS = path;
    let account;
    try {
      account = JSON.parse(readFileSync(path, "utf8"));
    } catch {
      throw Error(
        "Cannot read GOOGLE_APPLICATION_CREDENTIALS. Check the Render secret file path and JSON.",
      );
    }
    if (account.project_id !== config.projectId)
      throw Error(
        "Firebase service account and web config belong to different projects.",
      );
    try {
      credential = cert(account);
    } catch {
      throw Error(
        "Invalid Firebase service account. Check the private key file.",
      );
    }
  } else credential = applicationDefault();
  initializeApp({ projectId: config.projectId, credential });
  return config;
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

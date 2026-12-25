import { reportUnauthenticated, retryAfter } from "../auth/client";
import type { Role } from "../auth/client";

export interface LoginRecord {
  readonly loggedInAt: number;
  readonly client: string;
}

export interface ManagedAccount {
  readonly username: string;
  readonly role: Role;
  readonly disabled: boolean;
  readonly createdAt: number;
  readonly sessions: number;
  readonly recentLogins: readonly LoginRecord[];
}

export type AdminError =
  | "invalid_username"
  | "invalid_password"
  | "username_taken"
  | "account_not_found"
  | "root_protected"
  | "forbidden"
  | "failed";

export type AdminResult<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly error: AdminError };

export type ChangePasswordResult =
  | { readonly kind: "changed" }
  | { readonly kind: "incorrect" }
  | { readonly kind: "invalid" }
  | { readonly kind: "conflict" }
  | { readonly kind: "limited"; readonly retryAfterSeconds: number }
  | { readonly kind: "failed" };

const JSON_HEADERS = { "Content-Type": "application/json" };
const ACCOUNT_KEYS = [
  "createdAt",
  "disabled",
  "recentLogins",
  "role",
  "sessions",
  "username",
];
const LOGIN_KEYS = ["client", "loggedInAt"];
const KNOWN_ERRORS: readonly AdminError[] = [
  "invalid_username",
  "invalid_password",
  "username_taken",
  "account_not_found",
  "root_protected",
  "forbidden",
];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isCount(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function decodeLoginRecord(value: unknown): LoginRecord {
  if (!isRecord(value)) throw new Error("Expected a login record object.");
  const keys = Object.keys(value).sort();
  const { loggedInAt, client } = value;
  if (
    keys.length !== LOGIN_KEYS.length ||
    keys.some((key, index) => key !== LOGIN_KEYS[index]) ||
    !isCount(loggedInAt) ||
    typeof client !== "string" ||
    client === ""
  ) {
    throw new Error("The login record is invalid.");
  }
  return { loggedInAt, client };
}

function decodeManagedAccount(value: unknown): ManagedAccount {
  if (!isRecord(value)) throw new Error("Expected an account object.");
  const keys = Object.keys(value).sort();
  const { username, role, disabled, createdAt, sessions, recentLogins } = value;
  if (
    keys.length !== ACCOUNT_KEYS.length ||
    keys.some((key, index) => key !== ACCOUNT_KEYS[index]) ||
    typeof username !== "string" ||
    username === "" ||
    (role !== "root" && role !== "member") ||
    typeof disabled !== "boolean" ||
    !isCount(createdAt) ||
    !isCount(sessions) ||
    !Array.isArray(recentLogins) ||
    recentLogins.length > 10
  ) {
    throw new Error("The account response is invalid.");
  }
  return {
    username,
    role,
    disabled,
    createdAt,
    sessions,
    recentLogins: recentLogins.map(decodeLoginRecord),
  };
}

function decodeList(value: unknown): readonly ManagedAccount[] {
  if (
    !isRecord(value) ||
    Object.keys(value).length !== 1 ||
    !Array.isArray(value["accounts"])
  ) {
    throw new Error("The account list is invalid.");
  }
  return value["accounts"].map(decodeManagedAccount);
}

async function rawCode(response: Response): Promise<unknown> {
  try {
    const body: unknown = await response.json();
    if (isRecord(body) && isRecord(body["error"])) return body["error"]["code"];
  } catch {
    // An unreadable error body is a generic failure.
  }
  return undefined;
}

async function errorCode(response: Response): Promise<AdminError> {
  const code = await rawCode(response);
  return KNOWN_ERRORS.find((candidate) => candidate === code) ?? "failed";
}

async function request<T>(
  path: string,
  init: RequestInit,
  success: number,
  decode: (value: unknown) => T,
): Promise<AdminResult<T>> {
  try {
    const response = await fetch(path, init);
    if (response.status === 401) {
      reportUnauthenticated();
      return { ok: false, error: "failed" };
    }
    if (response.status !== success) {
      return { ok: false, error: await errorCode(response) };
    }
    return { ok: true, value: decode(await response.json()) };
  } catch {
    return { ok: false, error: "failed" };
  }
}

function post(body: unknown): RequestInit {
  return {
    method: "POST",
    headers: JSON_HEADERS,
    body: JSON.stringify(body),
  };
}

function accountPath(username: string, action: string): string {
  return `/api/admin/accounts/${encodeURIComponent(username)}/${action}`;
}

export function listAccounts(
  signal?: AbortSignal,
): Promise<AdminResult<readonly ManagedAccount[]>> {
  return request(
    "/api/admin/accounts",
    { method: "GET", ...(signal ? { signal } : {}) },
    200,
    decodeList,
  );
}

export function createMember(
  username: string,
  password: string,
): Promise<AdminResult<ManagedAccount>> {
  return request(
    "/api/admin/accounts",
    post({ username, password }),
    201,
    decodeManagedAccount,
  );
}

export function setAccountDisabled(
  username: string,
  disabled: boolean,
): Promise<AdminResult<ManagedAccount>> {
  return request(
    accountPath(username, disabled ? "disable" : "enable"),
    post({}),
    200,
    decodeManagedAccount,
  );
}

export function resetPassword(
  username: string,
  password: string,
): Promise<AdminResult<ManagedAccount>> {
  return request(
    accountPath(username, "password"),
    post({ password }),
    200,
    decodeManagedAccount,
  );
}

export function revokeSessions(
  username: string,
): Promise<AdminResult<ManagedAccount>> {
  return request(
    accountPath(username, "sessions/revoke"),
    post({}),
    200,
    decodeManagedAccount,
  );
}

export async function changePassword(
  currentPassword: string,
  newPassword: string,
): Promise<ChangePasswordResult> {
  try {
    const response = await fetch(
      "/api/auth/password",
      post({ currentPassword, newPassword }),
    );
    switch (response.status) {
      case 204:
        return { kind: "changed" };
      case 401:
        reportUnauthenticated();
        return { kind: "failed" };
      case 403:
        return (await rawCode(response)) === "incorrect_password"
          ? { kind: "incorrect" }
          : { kind: "failed" };
      case 409:
        return (await rawCode(response)) === "credentials_changed"
          ? { kind: "conflict" }
          : { kind: "failed" };
      case 422:
        return { kind: "invalid" };
      case 429:
        return { kind: "limited", retryAfterSeconds: retryAfter(response) };
      default:
        return { kind: "failed" };
    }
  } catch {
    return { kind: "failed" };
  }
}

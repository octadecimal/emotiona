export type Role = "root" | "member";
export interface Account {
  readonly username: string;
  readonly role: Role;
}

export type SignInResult =
  | { readonly kind: "signed-in"; readonly account: Account }
  | { readonly kind: "invalid" }
  | { readonly kind: "limited"; readonly retryAfterSeconds: number }
  | { readonly kind: "failed" };

const DEFAULT_RETRY_SECONDS = 60;
const JSON_HEADERS = { "Content-Type": "application/json" };

export function decodeAccount(value: unknown): Account {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error("Expected an account object.");
  }
  const body = value as Record<string, unknown>;
  const keys = Object.keys(body);
  const { username, role } = body;
  if (
    keys.length !== 2 ||
    typeof username !== "string" ||
    username === "" ||
    (role !== "root" && role !== "member")
  ) {
    throw new Error("The account response is invalid.");
  }
  return { username, role };
}

export async function fetchAccount(
  signal?: AbortSignal,
): Promise<Account | null> {
  const response = await fetch("/api/auth/me", {
    method: "GET",
    ...(signal ? { signal } : {}),
  });
  if (response.status === 401) return null;
  if (response.status !== 200) {
    throw new Error(`Account check failed with status ${response.status}.`);
  }
  return decodeAccount(await response.json());
}

export function retryAfter(response: Response): number {
  const header = response.headers.get("Retry-After")?.trim() ?? "";
  const seconds = /^[0-9]{1,7}$/u.test(header) ? Number(header) : 0;
  return seconds >= 1 ? seconds : DEFAULT_RETRY_SECONDS;
}

export async function signIn(
  username: string,
  password: string,
): Promise<SignInResult> {
  try {
    const response = await fetch("/api/auth/login", {
      method: "POST",
      headers: JSON_HEADERS,
      body: JSON.stringify({ username, password }),
    });
    switch (response.status) {
      case 200:
        return {
          kind: "signed-in",
          account: decodeAccount(await response.json()),
        };
      case 400:
      case 401:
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

export async function signOut(): Promise<void> {
  const response = await fetch("/api/auth/logout", {
    method: "POST",
    headers: JSON_HEADERS,
    body: "{}",
  });
  if (response.status !== 204 && response.status !== 401) {
    throw new Error(`Sign-out failed with status ${response.status}.`);
  }
}

export function safeNext(value: string | null): string {
  if (
    value === null ||
    !value.startsWith("/") ||
    value.startsWith("//") ||
    value.startsWith("/\\") ||
    /^\/sign-in(?:[/?#]|$)/u.test(value)
  ) {
    return "/";
  }
  return value;
}

const listeners = new Set<() => void>();

export function onUnauthenticated(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function reportUnauthenticated(): void {
  for (const listener of [...listeners]) listener();
}

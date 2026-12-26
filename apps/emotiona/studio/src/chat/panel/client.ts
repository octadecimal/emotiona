import { reportUnauthenticated } from "../../auth/client";
import type { ChatResponse, ChatState } from "../contract";
import { readResponse, readState } from "../validate";

const path = "/api/studio/chat";

/** Which sources the account has, or nothing when the chat can't be asked. */
export async function fetchChatState(
  signal: AbortSignal,
): Promise<ChatState | undefined> {
  try {
    const response = await fetch(path, { signal });
    return response.ok ? readState(await response.json()) : undefined;
  } catch {
    return undefined;
  }
}

/**
 * One message. A chat answer is a ChatResponse under every status, so the body
 * is read whatever the status. Undefined means no answer could be read.
 */
export async function postChat(
  body: string,
  signal: AbortSignal,
): Promise<ChatResponse | undefined> {
  try {
    const response = await fetch(path, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body,
      signal,
    });
    if (response.status === 401 && !signal.aborted) reportUnauthenticated();
    return readResponse(await response.json());
  } catch {
    return undefined;
  }
}

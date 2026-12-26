// Every Studio reference to the shared chat contract is here, so a move of the
// contract folder changes only this file.
export { default as limits } from "../../../../../libs/emotiona/contract/chat/limits.json";
export { default as replySchema } from "../../../../../libs/emotiona/contract/chat/reply.schema.json";
export { default as requestSchema } from "../../../../../libs/emotiona/contract/chat/request.schema.json";
export { default as responseSchema } from "../../../../../libs/emotiona/contract/chat/response.schema.json";
export { default as retryReasons } from "../../../../../libs/emotiona/contract/chat/retry-reasons.json";
export { default as stateSchema } from "../../../../../libs/emotiona/contract/chat/state.schema.json";
export { default as workerSchema } from "../../../../../libs/emotiona/contract/chat/worker.schema.json";

// Recorded samples, which only tests import.
export { default as badRequestSamples } from "../../../../../libs/emotiona/contract/chat/samples/bad-requests.json";
export { default as messageSamples } from "../../../../../libs/emotiona/contract/chat/samples/messages.json";
export { default as replySamples } from "../../../../../libs/emotiona/contract/chat/samples/replies.json";
export { default as requestSamples } from "../../../../../libs/emotiona/contract/chat/samples/requests.json";
/** Studio's built drafts, which the contract's tests play. */
export const newGameFixtures =
  "../../../../../libs/emotiona/contract/tests/fixtures/chat-new-games.jsonl";

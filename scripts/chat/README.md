# Chat command and local settings

`send.ts` sends one chat message to a service on this machine and prints the
reply. It asks for the password without showing it, or reads it from stdin, so
it stays out of the process list and the shell history. It refuses any address
that is not local, and signs out when it is done.

```sh
node scripts/chat/send.ts --user root "make 5 cherries pay 10x"
node scripts/chat/send.ts --url http://127.0.0.1:43132 --source openrouter "hello"
```

Only the root account is offered the chat. Two settings are for tests and local
previews. The service refuses to start with either when `EMOTIONA_RELEASE` is
set or it listens on a public address.

| Setting                         | Effect                                            |
| ------------------------------- | ------------------------------------------------- |
| `EMOTIONA_CHAT_ACCESS=everyone` | Offers the chat to every account                  |
| `EMOTIONA_CHAT_SOURCE=recorded` | Answers from recorded replies, and calls no model |

The recorded replies are in the service's `chat/recorded.json`.

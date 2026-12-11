# 0034. Telegram connection diagnostics

## Context

Grouped connection incidents lose failure stages and upstream causes. GramJS logging is disabled because raw exceptions can include request data. Requests can remain pending while the reported transport is connected.

## Decision

Write UTC JSON diagnostics to stderr for connection stages, recognized transport events, failed operations and retries. Emit a one-minute health summary with operation ages, completion counters and last progress times. Translate only known provider error codes and transport messages; keep GramJS raw exception output disabled.

## Consequences

Operators can correlate incidents with reconnection and stalled operations using supervisor logs. Grouped Activity incidents remain unchanged. No additional Telegram requests, retries or message processing are introduced. Logs need supervisor retention or operator rotation.

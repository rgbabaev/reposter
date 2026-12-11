# 0036. Deduplicate Telegram session entities

## Context

GramJS 2.26.22 adds a new session-cache row for each peer in a response or update. Repeated appearances of the same peer keep growing the JavaScript heap.

## Decision

Replace the previous row for each marked peer ID in the adapter's `StringSession` subclass. Retain the latest lookup data and use GramJS's existing row conversion, lookups, and session serialization.

## Consequences

The cache scales with distinct Telegram peers instead of total responses. Existing session files work without reauthorization. Recheck the subclass when upgrading GramJS because it uses the library's protected row storage.

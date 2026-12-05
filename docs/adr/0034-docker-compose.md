# 0034. Docker Compose for container operation

## Context

The image packages the application and Telegram setup CLI. Both need the same private configuration and local data, and the server needs time for graceful shutdown.

## Decision

Use one Compose service and run Telegram setup as a one-off command with the same mounts. Bind the configuration read-only, let the runtime UID and GID match the host file owner, and publish the web port on host loopback by default. Allow 60 seconds for shutdown.

## Consequences

The operator can back up the host data directory while the service is stopped. The configuration and data directory must exist and have private permissions before starting the service.

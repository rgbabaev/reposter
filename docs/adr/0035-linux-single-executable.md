# 0035. Linux single executable

## Context

Standalone deployment needs the server, Telegram setup CLI, browser assets, and migrations on hosts without Node.js installed.

## Decision

Use Node.js 24 SEA with an esbuild CommonJS bundle and postject. Embed client assets and SQL migrations and read them through `node:sea`. Bundle the upstream JavaScript fallbacks for the two WebSocket native addons. Dispatch Telegram setup with `reposter setup:telegram`.

## Consequences

SEA is experimental in Node.js 24. Each binary targets the build host's Linux architecture and requires compatible system libraries. Configuration, SQLite data, and the Telegram session stay on disk. Default config and relative data paths use the executable's directory for standalone deployments.

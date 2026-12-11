# ADR 0039: Node.js 26 for packaging

## Context

The Linux executable bundles Node.js. Updating Node.js on the host does not update existing executables. The Docker build and runtime stages also use a pinned version.

## Decision

Use Node.js 26.15.0 LTS for development, CI, Docker, and standalone builds. Use Node.js 26.15.0 as the minimum version for source installations.

## Consequences

Rebuild standalone executables and container images to pick up runtime security fixes. Replacing an executable or image does not require replacing configuration or data.

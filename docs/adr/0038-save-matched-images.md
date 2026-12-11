# 0038. Save images with matches

## Context

Matched images could disappear from Telegram before someone opened them, or from the preview cache after eviction.

## Decision

After rules match an item, download supported images within the existing size and concurrency limits. Commit successful downloads in SQLite with the match, its delivery jobs and processing position. Use a small full image as its own preview. Keep on-demand downloads in the existing cache for older matches and missing variants.

## Consequences

Saved images remain available offline until the match is deleted. Database usage grows with retained images. Download failures still allow the match to be committed. This supersedes the on-demand-only storage in [ADR 0015](0015-matched-image-previews.md).

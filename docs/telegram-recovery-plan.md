# Telegram connection recovery plan

Restore Telegram access and resume monitoring in the same process after the laptop wakes and the network returns. Treat suspend and resume as one hypothesis alongside a silent network failure, a stalled Telegram request, and overlapping reconnect attempts. Keep Telegram waits, saved monitoring positions, and delivery safeguards intact. [Specification](specification.md)

The adapter starts its retry timer after the first connection attempt settles. Later, it relies on GramJS's connection flag and adapter state. A startup hang can prevent retries from starting, and a pending history call can hold a monitoring slot until it settles or shutdown cancels it. [Telegram adapter](../server/src/adapters/telegram/adapter.ts), [monitor](../server/src/monitor.ts)

## 1. Establish the failure timeline

- Identify the deployed build and launch method. Correlate stderr diagnostics with OS sleep and wake events and network return in UTC. Mark the last successful Telegram request, reconnect stages, and first successful history check. Compare the process ID and local `/health` response to distinguish a Telegram outage from a process restart or stall. `/health` checks SQLite. If the build predates the diagnostics, use them in the isolated reproduction and at the next deployment. [Log capture](operations.md#telegram-connection-diagnostics)
- Check whether the existing logs distinguish a stuck startup stage, pending calls while the transport reports connected, reconnect attempts that overlap or stop, and explicit Telegram waits or auth failures. Quiet chats are normal. If the timeline has gaps, add only the missing signals, such as a client instance number, timer gap, or read-only RPC outcome. Keep raw exceptions, payloads, and credentials out of logs. [Diagnostics decision](adr/0034-telegram-connection-diagnostics.md)
- Start controlled reproduction even if the laptop or incident logs are unavailable. Record any remaining gaps in the live evidence.

## 2. Reproduce on the current build

- Use a disposable database and a fake client with a controllable clock. Simulate a connection that reports connected while calls never settle, a hang in connect, authorization, or dialog loading, and a stalled history read that occupies a monitoring slot. Simulate GramJS reconnecting as the adapter starts its own attempt. Capture the state, retry decisions, and worker progress before restoring the fake connection.
- With an isolated test instance, compare a clean disconnect with a silent packet drop, then restore the link. Repeat with a process pause and actual laptop sleep and wake when the host is available. Run an awake, idle baseline and check both idle and in-flight recovery. Use a separate test session and controlled chats for live checks. Capture a failing regression for the path the evidence supports.

## 3. Fix the reproduced failure

- In the Telegram adapter, bound startup stages and individual provider calls or iterator reads. Use successful RPCs as evidence of liveness. If fresh evidence is missing, try a bounded read-only probe and allow a bounded window for GramJS to recover. Treat a resume-like timer gap as a reason to verify liveness. Route failures through one reconnect path with capped backoff that respects Telegram's retry time. Keep permanent authorization failures visible with the existing CLI instructions.
- If reusing a stalled client fails, retire it before connecting a replacement with the saved session. Cancel its application calls, ignore late results and callbacks, and verify that teardown stops its sockets and background work. Rebuild the dialog cache and install handlers once per client before marking the connector ready. If GramJS teardown itself hangs, test a targeted library fix or supervisor recovery and record any remaining restart dependency. [Shutdown cancellation](adr/0003-cancel-provider-work-on-shutdown.md)
- Resume history from saved positions and durable buffers. Preserve deduplication, queued report IDs, and acknowledged progress. Keep sends with an unknown outcome in publication review and preserve replacement deletion checkpoints. [Durable publication runs](adr/0004-durable-publication-runs.md)

## 4. Verify recovery and roll out

- Run `npm run check`, `npm run build`, and `node --test server/tests/*.test.mjs`. Add focused regressions for the reproduced stall, recovery across repeated faults, stale callbacks, flood waits, revoked authorization, and shutdown during reconnect. Check that an interrupted history read releases its worker slot and that pending work resumes.
- For an isolated live run, repeat at least three sleep and wake cycles, including one with delayed network return. Use six minutes from a stable link as the initial target for a successful authorized RPC and resumed history processing when no Telegram wait applies. Keep the process ID and saved session, recover test messages posted during the outage once in SQLite, and verify live monitoring resumes. Check queued report delivery and publication outcomes in test chats.
- Record the selected reconnect design in an ADR. Roll out through the existing single-instance deployment and compare the next incident timeline with the controlled results. Retain the previous build for rollback if reconnects repeatedly disrupt healthy traffic or durable work regresses. Keep live acceptance pending if the laptop run is unavailable. Record elapsed times and test results, then document the signals needed to diagnose recurrence. [Update checks](update-checks.md), [operations](operations.md)

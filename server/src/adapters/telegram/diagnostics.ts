import { performance } from "node:perf_hooks";
import { Logger, LogLevel } from "telegram/extensions/Logger.js";

interface ConnectionSnapshot {
  state: string;
  connecting: boolean;
  transportConnected: boolean;
  retryAt?: string;
  dataCenterId?: number;
}

const connectionOperations = new Set([
  "session_load",
  "transport_connect",
  "authorization",
  "dialog_cache",
]);
const errorCodes = new Set([
  "ECONNRESET", "ECONNREFUSED", "ECONNABORTED", "ETIMEDOUT", "EPIPE",
  "ENETUNREACH", "EHOSTUNREACH", "ENOTFOUND", "EAI_AGAIN", "ERR_SOCKET_CLOSED",
  "AUTH_KEY_UNREGISTERED", "AUTH_KEY_INVALID", "AUTH_KEY_DUPLICATED",
  "AUTH_KEY_PERM_EMPTY", "SESSION_REVOKED", "SESSION_EXPIRED", "SESSION_PASSWORD_NEEDED",
  "UNAUTHORIZED", "USER_DEACTIVATED", "USER_DEACTIVATED_BAN", "FLOOD_WAIT",
  "FLOOD_TEST_PHONE_WAIT", "FLOOD", "SLOWMODE_WAIT", "CHANNEL_PRIVATE", "CHAT_ADMIN_REQUIRED",
  "USER_BANNED_IN_CHANNEL", "CHANNEL_INVALID", "CHAT_ID_INVALID", "MSG_ID_INVALID",
  "RPC_CALL_FAIL", "RPC_MCGET_FAIL", "CONNECTION_NOT_INITED", "TIMEOUT",
  "TELEGRAM_AUTH", "TELEGRAM_CONNECTION", "TELEGRAM_WAIT", "TELEGRAM_STOPPED",
  "TELEGRAM_ACCESS", "TELEGRAM_HISTORY", "TELEGRAM_REPORT_CONNECTION", "TELEGRAM_REPORT_UNCERTAIN",
  "PEER_ID_INVALID", "CHAT_WRITE_FORBIDDEN", "CHAT_SEND_PLAIN_FORBIDDEN", "TOPIC_CLOSED",
]);
const errorTypes = new Set([
  "Error", "TypeError", "RangeError", "TimeoutError", "AbortError", "AggregateError",
  "RPCError", "ServerError", "FloodWaitError", "FloodTestPhoneWaitError", "SlowModeWaitError",
  "SecurityError", "ProviderError", "NotificationError", "PublicationError",
]);

export function telegramErrorDetails(error: unknown, depth = 0): Record<string, unknown> {
  const value = error && typeof error === "object"
    ? error as {
      name?: unknown; code?: unknown; errorMessage?: unknown; message?: unknown;
      seconds?: unknown; retryAfterSeconds?: unknown; cause?: unknown;
    }
    : {};
  const type = error instanceof Error && errorTypes.has(error.constructor.name)
    ? error.constructor.name : value.name;
  const seconds = value.seconds ?? value.retryAfterSeconds;
  const codes = [value.code, value.errorMessage, value.message, error]
    .filter((code): code is string => typeof code === "string" && errorCodes.has(code));
  return {
    errorType: typeof type === "string" && errorTypes.has(type) ? type : "UnknownError",
    ...(codes.length ? { errorCode: codes[0] } : {}),
    ...(typeof value.code === "number" && [303, 400, 401, 403, 404, 406, 420, 500, 503].includes(value.code)
      ? { rpcStatus: value.code } : {}),
    ...(typeof seconds === "number" && Number.isFinite(seconds) && seconds > 0
      ? { waitSeconds: seconds } : {}),
    ...(depth < 2 && value.cause !== undefined
      ? { cause: telegramErrorDetails(value.cause, depth + 1) } : {}),
    ...(value.message === "Maximum reconnection retries reached. Aborting!" ||
        error === "Maximum reconnection retries reached. Aborting!"
      ? { reason: "reconnection_retries_exhausted" } : {}),
    ...(typeof value.message === "string" && /^Request was unsuccessful \d+ time\(s\)$/.test(value.message)
      ? { reason: "request_retries_exhausted" } : {}),
  };
}

const transportEvents = new Map([
  ["Connection closed while receiving data", "transport_closed"],
  ["Started reconnecting", "transport_reconnecting"],
  ["[Reconnect] Closing current connection...", "transport_disconnecting"],
  ["User is already connected!", "transport_already_connected"],
]);

class TelegramTransportLogger extends Logger {
  constructor(private diagnostics: TelegramDiagnostics) {
    super(LogLevel.NONE);
  }

  override _log(level: LogLevel, message: string, _color: string) {
    if (level === LogLevel.DEBUG) return;
    const event = transportEvents.get(message);
    if (event) this.diagnostics.event(event);
    else if (/^Connection to .+ complete!$/.test(message))
      this.diagnostics.event("transport_connected");
    else if (/^WebSocket connection failed attempt: \d+$/.test(message))
      this.diagnostics.event("transport_attempt_failed");
  }
}

export class TelegramDiagnostics {
  readonly logger = new TelegramTransportLogger(this);
  private timer?: ReturnType<typeof setInterval>;
  private stopped = true;
  private active = new Map<object, { operation: string; started: number }>();
  private completed = 0;
  private failed = 0;
  private signals = 0;
  private lastSuccessAt?: string;
  private lastSignalAt?: string;

  constructor(
    private snapshot: () => ConnectionSnapshot,
    private write: (line: string) => void = (line) => console.error(line),
  ) {}

  start() {
    if (this.timer) return;
    this.stopped = false;
    this.event("connector_started");
    this.timer = setInterval(() => this.health(), 60_000);
    this.timer.unref();
  }

  stop() {
    this.event("connector_stopping");
    this.stopped = true;
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
  }

  event(event: string, fields: Record<string, unknown> = {}) {
    if (this.stopped) return;
    this.write(JSON.stringify({
      time: new Date().toISOString(),
      component: "telegram",
      event,
      ...this.snapshot(),
      ...fields,
    }));
  }

  signal() {
    this.signals++;
    this.lastSignalAt = new Date().toISOString();
  }

  health() {
    this.event("health", {
      completedOperations: this.completed,
      failedOperations: this.failed,
      receivedSignals: this.signals,
      lastSuccessAt: this.lastSuccessAt,
      lastSignalAt: this.lastSignalAt,
      pendingOperations: [...this.active.values()].map(({ operation, started }) => ({
        operation,
        elapsedMs: Math.round(performance.now() - started),
      })),
    });
  }

  async run<T>(operation: string, action: () => Promise<T>): Promise<T> {
    const token = {};
    const started = performance.now();
    this.active.set(token, { operation, started });
    if (connectionOperations.has(operation)) this.event("operation_started", { operation });
    try {
      const result = await action();
      this.completed++;
      this.lastSuccessAt = new Date().toISOString();
      if (connectionOperations.has(operation)) this.event("operation_completed", {
        operation, elapsedMs: Math.round(performance.now() - started),
      });
      return result;
    } catch (error) {
      this.failed++;
      this.event("operation_failed", {
        operation,
        elapsedMs: Math.round(performance.now() - started),
        ...telegramErrorDetails(error),
      });
      throw error;
    } finally {
      this.active.delete(token);
    }
  }

  async *iterate<T>(operation: string, items: AsyncIterable<T>): AsyncIterable<T> {
    const iterator = items[Symbol.asyncIterator]();
    try {
      while (true) {
        const item = await this.run(operation, () => iterator.next());
        if (item.done) return;
        yield item.value;
      }
    } finally {
      void iterator.return?.().catch(() => {});
    }
  }
}

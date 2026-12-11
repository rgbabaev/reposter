import type { NotificationDestination } from "@monitor/shared";
import { isIP } from "node:net";
import { readFileSync, statSync, lstatSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, isAbsolute, resolve } from "node:path";
import { isSea } from "node:sea";
import { fileURLToPath } from "node:url";
export type TelegramNotificationTarget = NotificationDestination;
export interface TelegramNotificationsConfig {
  enabled: boolean;
  externalId?: string;
  topicId?: string;
}
export interface Config {
  password: string;
  bind: string;
  port: number;
  publicOrigin: string;
  trustedProxies: string[];
  databasePath: string;
  sessionPath: string;
  telegram: { apiId: number; apiHash: string };
  telegramNotifications?: TelegramNotificationsConfig;
  smtp: {
    host: string;
    port: number;
    secure: boolean;
    user: string;
    password: string;
    from: string;
    to: string;
  };
}
const singleExecutable = isSea();
export const applicationRoot = singleExecutable
  ? dirname(process.execPath)
  : fileURLToPath(new URL("../../", import.meta.url));

function defaultConfigPath(): string {
  const localConfig = resolve(applicationRoot, "config.json");
  if (!singleExecutable) return localConfig;
  try {
    if (lstatSync(localConfig, { throwIfNoEntry: false })) return localConfig;
  } catch {
    return localConfig;
  }

  const xdgConfigHome = process.env.XDG_CONFIG_HOME;
  const configHome = xdgConfigHome && isAbsolute(xdgConfigHome)
    ? xdgConfigHome
    : resolve(homedir(), ".config");
  return resolve(configHome, "reposter", "config.json");
}

export function loadConfig(
  path = process.env.MONITOR_CONFIG || defaultConfigPath(),
): Config {
  if (!isAbsolute(path))
    throw new Error("MONITOR_CONFIG: must be an absolute path");
  let value: unknown;
  try {
    const stat = statSync(path);
    if (!stat.isFile() || stat.mode & 0o077) throw new Error();
    value = JSON.parse(readFileSync(path, "utf8"));
  } catch {
    throw new Error(
      "configuration: must be valid JSON in an owner-only (0600) regular file",
    );
  }
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new Error("configuration: must be an object");
  const x = value as Record<string, any>;
  const errors: string[] = [];
  const check = (ok: boolean, field: string, message: string) => {
    if (!ok) errors.push(`${field}: ${message}`);
  };
  const text = (v: unknown) => typeof v === "string" && v.trim().length > 0;
  const port = (v: unknown) =>
    Number.isInteger(v) && Number(v) > 0 && Number(v) < 65536;
  check(
    typeof x.password === "string" &&
      x.password.length >= 12 &&
      x.password.length <= 1024,
    "password",
    "must contain 12–1024 characters",
  );
  check(
    typeof x.bind === "string" &&
      (isIP(x.bind) !== 0 ||
        /^(?=.{1,253}$)[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?$/i.test(x.bind)),
    "bind",
    "must be a hostname or IP address",
  );
  check(port(x.port), "port", "must be an integer from 1 to 65535");
  let origin: URL | undefined;
  try {
    origin = new URL(x.publicOrigin);
  } catch {
    /* field error below */
  }
  check(
    !!origin &&
      origin.origin === x.publicOrigin &&
      !origin.username &&
      !origin.password &&
      (origin.protocol === "https:" || origin.protocol === "http:"),
    "publicOrigin",
    "must be an HTTP or HTTPS origin with no path or trailing slash",
  );
  check(
    Array.isArray(x.trustedProxies) &&
      x.trustedProxies.every(
        (p: unknown) => typeof p === "string" && isIP(p) !== 0,
      ),
    "trustedProxies",
    "must list exact proxy IP addresses",
  );
  if (origin?.protocol === "https:")
    check(
      Array.isArray(x.trustedProxies) && x.trustedProxies.length > 0,
      "trustedProxies",
      "HTTPS requires at least one trusted reverse proxy IP",
    );
  for (const key of ["databasePath", "sessionPath"]) {
    check(text(x[key]), key, "must be a non-empty path");
    if (text(x[key])) x[key] = resolve(applicationRoot, x[key]);
  }
  if (text(x.sessionPath)) {
    try {
      check(
        !lstatSync(x.sessionPath).isSymbolicLink(),
        "sessionPath",
        "must not be a symbolic link",
      );
    } catch {
      /* new file */
    }
  }
  check(
    Number.isInteger(x.telegram?.apiId) && x.telegram.apiId > 0,
    "telegram.apiId",
    "must be a positive application ID from my.telegram.org",
  );
  check(
    typeof x.telegram?.apiHash === "string" &&
      /^[a-f\d]{32}$/i.test(x.telegram.apiHash),
    "telegram.apiHash",
    "must be a 32-character application hash",
  );
  check(
    typeof x.databasePath === "string" &&
      typeof x.sessionPath === "string" &&
      resolve(x.databasePath) !== resolve(x.sessionPath),
    "sessionPath",
    "must differ from databasePath",
  );
  if (x.telegramNotifications !== undefined) {
    const notifications = x.telegramNotifications;
    const object =
      notifications &&
      typeof notifications === "object" &&
      !Array.isArray(notifications);
    check(
      !!object && typeof notifications.enabled === "boolean",
      "telegramNotifications.enabled",
      "must be boolean",
    );
    if (object && notifications.enabled === true) {
      check(
        typeof notifications.externalId === "string" &&
          (/^-?[1-9]\d{0,19}$/.test(notifications.externalId) ||
            /^@[A-Za-z][A-Za-z0-9_]{4,31}$/.test(notifications.externalId) ||
            notifications.externalId === "me"),
        "telegramNotifications.externalId",
        "must be a chat ID string, @username or me for Saved Messages",
      );
    }
    if (object && notifications.topicId !== undefined)
      check(
        typeof notifications.topicId === "string" &&
          /^[1-9]\d*$/.test(notifications.topicId) &&
          Number(notifications.topicId) <= 2147483647,
        "telegramNotifications.topicId",
        "must be a positive topic ID string",
      );
  }
  const smtp = x.smtp;
  check(text(smtp?.host), "smtp.host", "is required");
  check(port(smtp?.port), "smtp.port", "must be a valid port");
  check(
    typeof smtp?.secure === "boolean",
    "smtp.secure",
    "must be boolean (false uses required STARTTLS)",
  );
  check(
    typeof smtp?.user === "string" && typeof smtp?.password === "string",
    "smtp",
    "user and password must be strings",
  );
  for (const field of ["from", "to"])
    check(
      typeof smtp?.[field] === "string" &&
        /^[^\s<>@]+@[^\s<>@]+\.[^\s<>@]+$/.test(smtp[field]),
      `smtp.${field}`,
      "must be one email address",
    );
  if (errors.length) throw new Error(errors.join("\n"));
  return x as unknown as Config;
}

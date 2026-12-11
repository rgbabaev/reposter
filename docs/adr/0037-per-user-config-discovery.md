# 0037. Per-user config discovery for the Linux executable

## Context

Installing Reposter in `~/.local/bin` separates the executable from its private config. Existing installs can keep a config beside the binary.

## Decision

Use `MONITOR_CONFIG` when set to a nonempty absolute path. The executable checks for adjacent `config.json` and searches `reposter/config.json` under an absolute `$XDG_CONFIG_HOME` or `~/.config` only when that adjacent entry is absent.

## Consequences

When both files exist, startup and Telegram setup select the adjacent file and validate it. Source installs use the checkout config by default. Relative database and session paths resolve from the executable directory or checkout root.

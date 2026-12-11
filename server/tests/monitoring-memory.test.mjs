import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { setImmediate } from "node:timers/promises";
import { Api } from "telegram";
import { AuthKey } from "telegram/crypto/AuthKey.js";
import { StringSession } from "telegram/sessions/index.js";
import { makeClient } from "../dist/adapters/telegram/session.js";
import { Storage } from "../dist/db.js";
import { Monitor } from "../dist/monitor.js";
import { Serial } from "../dist/serial.js";
import { Store } from "../dist/store.js";

function temporaryDirectory(t) {
  const directory = mkdtempSync(join(tmpdir(), "reposter-monitoring-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  return directory;
}

test("repeated Telegram responses retain one current session row per marked peer ID", async (t) => {
  const sessionPath = join(temporaryDirectory(t), "session");
  const legacySession = new StringSession();
  legacySession.setDC(2, "192.0.2.1", 443);
  const key = new AuthKey();
  await key.setKey(Buffer.alloc(256, 1));
  legacySession.authKey = key;
  const serialized = legacySession.save();
  writeFileSync(sessionPath, serialized, { mode: 0o600 });
  const { session } = makeClient({
    sessionPath,
    telegram: { apiId: 1, apiHash: "fixture" },
  });
  await session.load();
  assert.equal(session.save(), serialized);

  const response = new Api.messages.ChannelMessages({
    users: [new Api.User({ id: 42n, accessHash: 1n, username: "oldname" })],
    chats: [
      new Api.Chat({ id: 42n, title: "Group" }),
      new Api.Channel({
        id: 42n,
        accessHash: 2n,
        title: "Channel",
        username: "testchannel",
      }),
    ],
  });
  for (let i = 0; i < 1000; i++) session.processEntities(response);

  session.processEntities(new Api.Updates({
    users: [new Api.User({ id: 42n, accessHash: 3n, username: "newname" })],
    chats: [],
    updates: [],
  }));
  assert.equal(session._entities.size, 3);
  assert.equal(session.getInputEntity("@newname").accessHash.toString(), "3");
  assert.equal(session.getInputEntity("@testchannel").accessHash.toString(), "2");
  assert.ok(session.getInputEntity("Group") instanceof Api.InputPeerChat);
  assert.equal(session.getEntityRowsByUsername("oldname"), undefined);
  assert.equal(session.save(), serialized);
});

test("monitor signals wake enabled sources and discard other chats' polling state", async (t) => {
  const store = new Store(new Storage(join(temporaryDirectory(t), "monitor.sqlite")));
  const first = store.addSource({ externalId: "-10042", name: "Channel", kind: "channel" }, "0");
  const second = store.addSource({ externalId: "-10043", name: "Group", kind: "group" }, "0");
  const recovered = [];
  let state = "connected";
  const monitor = new Monitor(store, {
    status: () => ({ state }),
    async *recover(id) {
      recovered.push(id);
    },
  }, new Serial());
  try {
    monitor.start();
    await setImmediate();
    assert.deepEqual(recovered, [first.externalId, second.externalId]);

    store.setSourceEnabled(first.id, false);
    store.removeSource(second.id);
    monitor.signal(first.externalId);
    for (let i = 0; i < 1000; i++) monitor.signal(String(i));
    await setImmediate();
    assert.equal(monitor.due.size, 0);
    assert.equal(recovered.length, 2);

    store.setSourceEnabled(first.id, true, "0");
    monitor.signal(first.externalId);
    await setImmediate();
    state = "waiting";
    monitor.signal(first.externalId);
    await setImmediate();
    assert.equal(recovered.length, 3);
    state = "connected";
    monitor.signal("unmonitored");
    await setImmediate();
    assert.deepEqual(recovered, [
      first.externalId,
      second.externalId,
      first.externalId,
      first.externalId,
    ]);
    assert.deepEqual([...monitor.due.keys()], [first.externalId]);
  } finally {
    await monitor.stop();
    store.db.close();
  }
});

import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { ProviderError } from "../dist/connector.js";
import { Storage } from "../dist/db.js";
import { MatchImages } from "../dist/match-images.js";
import { Monitor } from "../dist/monitor.js";
import { Serial } from "../dist/serial.js";
import { Store } from "../dist/store.js";

const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a2ZkAAAAASUVORK5CYII=", "base64");

function setup(t) {
  const directory = mkdtempSync(join(tmpdir(), "reposter-matched-images-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const path = join(directory, "monitor.sqlite");
  const store = new Store(new Storage(path));
  const source = store.addSource({ externalId: "-10042", name: "Group", kind: "group" }, "0");
  store.saveRule({
    sourceIds: [source.id],
    enabled: true,
    conditions: [{ kind: "word", value: "save" }],
    attachmentTypes: [],
  });
  return { store, source, path };
}

function item(source, id, text, albumId) {
  return {
    accountId: "telegram",
    externalSourceId: source.externalId,
    externalItemId: id,
    identity: albumId ? `album:${albumId}` : `message:${id}`,
    position: id,
    albumId,
    text,
    eventTime: "2026-10-01T00:00:00.000Z",
    attachments: [{ type: "image", externalItemId: id }],
  };
}

function connector(items, downloadMatchImage) {
  return {
    accountId: "telegram",
    status: () => ({ state: "connected" }),
    async *recover(_externalId, after) {
      yield* items.filter((item) => Number(item.position) > Number(after));
    },
    downloadMatchImage,
  };
}

test("matching saves album images before delivery and serves them offline after restart", async (t) => {
  const { store, source, path } = setup(t);
  const largeImage = Buffer.concat([png, Buffer.alloc(1024 * 1024)]);
  const requests = [];
  const telegram = connector([
    item(source, "1", "ignore"),
    item(source, "2", "save", "999"),
    item(source, "3", "ignore"),
    item(source, "4", "", "999"),
  ], async (_source, id, variant) => {
    requests.push([id, variant]);
    assert.equal(store.matches().total, 0);
    assert.equal(store.source(source.id).position, "1");
    return id === "4" && variant === "full" ? largeImage : png;
  });
  const monitor = new Monitor(store, telegram, new Serial());
  let matchId;
  try {
    await monitor.catchUp(source.externalId);
    store.db.run("UPDATE albums SET ready_at='2026-10-01T00:00:00.000Z'");
    await monitor.catchUp(source.externalId);

    assert.deepEqual(requests, [["2", "full"], ["4", "full"], ["4", "preview"]]);
    const matches = store.matches();
    assert.equal(matches.total, 1);
    const match = matches.items[0];
    assert.equal(match.delivery.status, "pending");
    assert.equal(store.source(source.id).position, "4");
    assert.equal(store.db.get("SELECT count(*) AS n FROM match_saved_images").n, 3);
    assert.equal(store.db.get("SELECT count(*) AS n FROM match_image_cache").n, 0);
    matchId = match.id;
    store.removeSource(source.id);
  } finally {
    await monitor.stop();
    store.db.close();
  }

  const reopened = new Store(new Storage(path));
  try {
    const offline = new MatchImages(reopened, undefined, 0);
    assert.deepEqual(await offline.list(matchId), [{ externalItemId: "2" }, { externalItemId: "4" }]);
    assert.deepEqual((await offline.get(matchId, "2", "preview")).data, png);
    assert.deepEqual((await offline.get(matchId, "4", "preview")).data, png);
    assert.deepEqual((await offline.get(matchId, "4", "full")).data, largeImage);
    reopened.deleteMatch(matchId);
    assert.equal(reopened.db.get("SELECT count(*) AS n FROM match_saved_images").n, 0);
    assert.equal(reopened.db.get("SELECT count(*) AS n FROM match_image_refs").n, 0);
    await assert.rejects(offline.get(matchId, "2", "full"), { status: 404 });
  } finally {
    reopened.db.close();
  }
});

test("a failed download still saves the match and the viewer can fetch the missing image", async (t) => {
  const { store, source } = setup(t);
  let available = false;
  const telegram = connector([item(source, "1", "save")], async () => {
    if (!available) throw new ProviderError("TELEGRAM_CONNECTION");
    return png;
  });
  const images = new MatchImages(store, telegram);
  const monitor = new Monitor(store, telegram, new Serial(), undefined, images);
  try {
    await monitor.catchUp(source.externalId);
    const { id } = store.matches().items[0];
    assert.equal(store.source(source.id).position, "1");
    assert.equal(store.db.get("SELECT count(*) AS n FROM match_saved_images").n, 0);
    assert.deepEqual(await images.list(id), [{ externalItemId: "1" }]);

    available = true;
    assert.deepEqual((await images.get(id, "1", "full")).data, png);
    assert.equal(store.db.get("SELECT count(*) AS n FROM match_image_cache").n, 1);
  } finally {
    await monitor.stop();
    await images.stop();
    store.db.close();
  }
});

test("shutdown during an image download leaves the match recoverable", async (t) => {
  const { store, source } = setup(t);
  const items = [item(source, "1", "save")];
  const started = Promise.withResolvers();
  const telegram = connector(items, (_source, _id, _variant, signal) =>
    new Promise((_resolve, reject) => {
      signal.addEventListener("abort", () => reject(new ProviderError("TELEGRAM_STOPPED")), { once: true });
      started.resolve();
    }),
  );
  const monitor = new Monitor(store, telegram, new Serial());
  try {
    monitor.start();
    await started.promise;
    await monitor.stop();
    assert.equal(store.matches().total, 0);
    assert.equal(store.source(source.id).position, "0");
    assert.equal(store.db.get("SELECT count(*) AS n FROM recovery_items").n, 1);

    const resumed = new Monitor(store, connector(items, async () => png), new Serial());
    await resumed.catchUp(source.externalId);
    assert.equal(store.matches().total, 1);
    assert.equal(store.source(source.id).position, "1");
    assert.equal(store.db.get("SELECT count(*) AS n FROM match_saved_images").n, 1);
  } finally {
    await monitor.stop();
    store.db.close();
  }
});

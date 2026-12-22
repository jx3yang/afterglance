import assert from "node:assert/strict";

export async function verifyIsolation(context, ui, base, check) {
  const second = (w) => w.url().endsWith("/neighbor.js");
  const neighbor =
    context.serviceWorkers().find(second) ??
    (await context.waitForEvent("serviceworker", { predicate: second }));
  assert.notEqual(new URL(neighbor.url()).host, base);
  // Positive control: real fixture history exists in this profile.
  const read = () =>
    ui.evaluate(async () => {
      const { value } = await chrome.runtime.sendMessage({ type: "read" });
      return value.items.map((item) => item.videoId).sort();
    });
  const before = await read();
  assert.equal(before.length, 5);
  const dbName = "recsaver-next";
  assert.ok(
    await ui.evaluate(
      async (name) =>
        (await indexedDB.databases()).some((db) => db.name === name),
      dbName,
    ),
  );
  await ui.evaluate(() =>
    chrome.storage.local.set({ isolationMarker: "primary" }),
  );
  try {
    const result = await neighbor.evaluate(
      async ({ base, dbName }) => {
        const visible = (await indexedDB.databases()).some(
          (db) => db.name === dbName,
        );
        const fresh = await new Promise((resolve, reject) => {
          const open = indexedDB.open(dbName);
          let created = false;
          open.onupgradeneeded = () => {
            created = open.result.objectStoreNames.length === 0;
          };
          open.onerror = () => reject(open.error);
          open.onsuccess = () => {
            open.result.close();
            resolve(created);
          };
        });
        const marker = (await chrome.storage.local.get("isolationMarker"))
          .isolationMarker;
        await chrome.storage.local.set({ isolationMarker: "neighbor" });
        const denied = [];
        for (const type of ["read", "clear", "restoreHistory"]) {
          try {
            await chrome.runtime.sendMessage(base, { type });
            denied.push(false);
          } catch (error) {
            denied.push(error.message.includes("Receiving end does not exist"));
          }
        }
        return { visible, fresh, hasMarker: marker !== undefined, denied };
      },
      { base, dbName },
    );
    assert.deepEqual(result, {
      visible: false,
      fresh: true,
      hasMarker: false,
      denied: [true, true, true],
    });
    assert.equal(
      await ui.evaluate(
        async () =>
          (await chrome.storage.local.get("isolationMarker")).isolationMarker,
      ),
      "primary",
    );
    assert.deepEqual(await read(), before);
    check(
      "Second extension has separate IndexedDB and local storage, cannot read or clear fixture history",
    );
  } finally {
    await ui.evaluate(() => chrome.storage.local.remove("isolationMarker"));
  }
}

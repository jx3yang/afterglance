import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { verify } from "./verify.mjs";

let snapshot;
const install = async (context, base) => {
  await context.route(/^https?:/, (route) =>
    route.request().url() === "https://www.youtube.com/"
      ? route.fulfill({
          contentType: "text/html",
          body: '<ytd-rich-grid-renderer><ytd-rich-item-renderer><a href="/watch?v=AAAAAAAAAAA" id="video-title">Alpine journey</a></ytd-rich-item-renderer></ytd-rich-grid-renderer>',
        })
      : route.abort(),
  );
  const ui = context.pages()[0];
  await ui.goto("chrome-extension://" + base + "/library.html");
  await ui.getByRole("button", { name: "Backups" }).click();
  return ui;
};
await verify("backup", async ({ context, base, check, snap }) => {
  const ui = await install(context, base);
  // Replace the OS picker only. Exercise a real browser file handle, IDB
  // structured cloning and service-worker writes while the Library is closed.
  await ui.evaluate(() => {
    window.showSaveFilePicker = async () =>
      (await navigator.storage.getDirectory()).getFileHandle("test.json", {
        create: true,
      });
  });
  await ui.getByText("Choose new backup file").click();
  await ui.getByText("Automatic backup connected.").waitFor();
  const feed = await context.newPage();
  const url = ui.url();
  await ui.close();
  await feed.goto("https://www.youtube.com/");
  const page = await context.newPage();
  await feed.bringToFront();
  await feed.waitForTimeout(6200);
  await page.goto(url);
  await page.waitForFunction(
    async () => {
      const file = await (
        await (
          await navigator.storage.getDirectory()
        ).getFileHandle("test.json")
      ).getFile();
      const data = JSON.parse(await file.text());
      return data.items.length === 1 && data.moments.length === 1;
    },
    null,
    { timeout: 15000 },
  );
  await page.bringToFront();
  await page.getByRole("button", { name: "Backups" }).click();
  await page.getByText("Back up now").waitFor();
  await snap(page, "connected");
  check("Capture updates the connected file via the worker");
  const started = page.waitForEvent("download");
  await page.getByText("Download snapshot").click();
  const download = await started;
  snapshot = await readFile(await download.path());
  assert.equal(JSON.parse(snapshot).items[0].title, "Alpine journey");
  // A successful deletion should reach the mirror, but leave our download intact.
  await page.getByText("Clear history", { exact: true }).click();
  await page.getByText("Delete all", { exact: true }).click();
  await page.getByText("Your library is empty").waitFor();
  const mirrored = await page.evaluate(async () => {
    const handle = await (
      await navigator.storage.getDirectory()
    ).getFileHandle("test.json");
    return JSON.parse(await (await handle.getFile()).text());
  });
  assert.deepEqual(mirrored.items, []);
  assert.deepEqual(mirrored.moments, []);
  await page
    .getByLabel("History backup file")
    .setInputFiles({
      name: "snapshot.json",
      mimeType: "application/json",
      buffer: snapshot,
    });
  await page.getByText("Merge history", { exact: true }).click();
  await page.getByText(/Added 1 entry/).waitFor();
  check(
    "Clearing history clears the connected mirror and keeps the downloaded snapshot intact",
  );
  const write = async () =>
    page.evaluate(async () => {
      const handle = await (
        await navigator.storage.getDirectory()
      ).getFileHandle("test.json");
      const writer = await handle.createWritable();
      await writer.write("External edit");
      await writer.close();
    });
  await write();
  await page.getByRole("button", { name: "Remove Alpine journey" }).click();
  await page.getByText(/Updates stopped/).waitFor();
  assert.equal(
    await page.evaluate(async () =>
      (
        await (
          await (
            await navigator.storage.getDirectory()
          ).getFileHandle("test.json")
        ).getFile()
      ).text(),
    ),
    "External edit",
  );
  await page.getByText("Disconnect", { exact: true }).click();
  await page.getByText(/Disconnected/).waitFor();
  check("External edits block writes without preventing local deletion");
});
if (snapshot)
  await verify("restore", async ({ context, base, check, snap }) => {
    const ui = await install(context, base);
    await ui.getByText("Your library is empty").waitFor();
    const choose = (buffer) =>
      ui.getByLabel("History backup file").setInputFiles({
        name: "backup.json",
        mimeType: "application/json",
        buffer,
      });
    await choose(Buffer.from('{"format":"other"}'));
    await ui.getByText(/Invalid or unsupported/).waitFor();
    await choose(snapshot);
    const merge = ui.getByText("Merge history", { exact: true });
    await merge.waitFor();
    assert.equal(await ui.locator("article").count(), 0);
    await merge.click();
    await ui.locator("article").getByText("Alpine journey").waitFor();
    await choose(snapshot);
    await merge.click();
    await ui.getByText(/Added 0 entries and 0 moments/).waitFor();
    await ui.reload();
    await ui.locator(".time-machine summary").click();
    await ui.locator(".tm-grid").getByText("Alpine journey").waitFor();
    assert.equal(await ui.locator("article").count(), 1);
    await snap(ui, "restored");
    check(
      "A separate fresh installation restores the real download and rejects invalid data and duplicates",
    );
  });

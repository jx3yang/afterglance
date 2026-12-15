import { readFile } from "node:fs/promises";
import { basename } from "node:path";
const files = JSON.parse(await readFile("src/visual/semantic/models.json"));

export async function serveClip(ui) {
  // Stream fixtures in chunks. Large single Playwright route payloads can exhaust
  // Chromium's protocol buffers. The real downloader still verifies all bytes.
  const downloaded = new Set();
  const data = await Promise.all(
    files.map((f) => readFile("artifacts/visual/" + basename(f.url))),
  );
  await ui.exposeFunction("fixtureChunk", (index, offset) => {
    downloaded.add(files[index].url);
    return data[index]
      .subarray(offset, offset + 1024 * 1024)
      .toString("base64");
  });
  await ui.addInitScript((list) => {
    const fetch = window.fetch.bind(window);
    window.fetch = async (url, options) => {
      const index = list.findIndex((f) => f.url === String(url));
      if (index < 0) return fetch(url, options);
      if (
        options.credentials !== "omit" ||
        options.referrerPolicy !== "no-referrer"
      )
        throw Error("Unexpected credentials");
      let offset = 0;
      return new Response(
        new ReadableStream({
          async pull(controller) {
            options.signal.throwIfAborted();
            const chunk = atob(await window.fixtureChunk(index, offset));
            const bytes = new Uint8Array(chunk.length);
            for (let i = 0; i < chunk.length; i++)
              bytes[i] = chunk.charCodeAt(i);
            controller.enqueue(bytes);
            offset += bytes.length;
            if (offset >= list[index].bytes) controller.close();
          },
        }),
      );
    };
  }, files);
  return downloaded;
}

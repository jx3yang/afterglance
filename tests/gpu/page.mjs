const log = (data) =>
  fetch("./log", { method: "POST", body: JSON.stringify(data) });
try {
  const { probe, gpuOnly, samples } = await (await fetch("./config")).json();
  await log({ gpu: !!navigator.gpu });
  for (const pref of ["high-performance", "low-power"]) {
    const a = await navigator.gpu?.requestAdapter({ powerPreference: pref });
    const i = a?.info;
    await log({
      pref,
      available: !!a,
      vendor: i?.vendor,
      architecture: i?.architecture,
      device: i?.device,
      description: i?.description,
      fallback: i?.isFallbackAdapter,
    });
  }
  const results = [];
  if (!probe)
    for (const backend of gpuOnly ? ["webgpu"] : ["webgpu", "wasm"])
      for (const model of ["cross", "llm"]) {
        const worker = new Worker("./worker.mjs", { type: "module" });
        await log({ model, backend });
        try {
          const result = await new Promise((resolve, reject) => {
            worker.onerror = (e) => reject(Error(e.message));
            worker.onmessage = (e) => resolve(e.data);
            worker.postMessage({ backend, model, samples: samples[model] });
          });
          results.push({ backend, model, ...result });
          await log({ ...result, values: undefined });
        } finally {
          worker.terminate();
        }
      }
  await log({
    done: true,
    results: probe ? undefined : results,
    error: results.find((r) => r.error)?.error,
  });
} catch (e) {
  await log({ error: String(e), done: true });
}

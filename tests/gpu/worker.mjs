function feedsFor(ort, model, { tokens, types }, width) {
  const shape = [tokens.length, width];
  const ids = new Int32Array(tokens.length * width);
  tokens.forEach((row, i) => ids.set(row, i * width));
  const feeds = { ids: new ort.Tensor("int32", ids, shape) };
  if (model === "cross") {
    const segments = new Int32Array(ids.length),
      mask = new Int32Array(ids.length);
    types.forEach((row, i) => {
      segments.set(row, i * width);
      mask.fill(1, i * width, i * width + row.length);
    });
    feeds.types = new ort.Tensor("int32", segments, shape);
    feeds.mask = new ort.Tensor("int32", mask, shape);
  } else {
    const mask = new Float32Array(width * width);
    for (let i = 0; i < width; i++)
      mask.fill(-1e9, i * width + i + 1, (i + 1) * width);
    feeds.positions = new ort.Tensor(
      "int32",
      Int32Array.from({ length: width }, (_, i) => i),
      [width],
    );
    feeds.mask = new ort.Tensor("float32", mask, [width, width]);
  }
  return feeds;
}
self.onmessage = async ({ data: { backend, model, samples } }) => {
  try {
    const ort = await import("./ort." + backend + ".min.mjs");
    ort.env.wasm.numThreads = 1;
    ort.env.wasm.wasmPaths = new URL("./", import.meta.url).href;
    let dispatches = 0,
      adapter;
    if (backend === "webgpu") {
      const gpu = await navigator.gpu.requestAdapter({
        powerPreference: "high-performance",
      });
      if (!gpu || gpu.info.isFallbackAdapter || !gpu.info.vendor)
        throw Error("Hardware WebGPU unavailable");
      const { vendor, architecture, isFallbackAdapter } = gpu.info;
      adapter = { vendor, architecture, isFallbackAdapter };
      ort.env.webgpu.adapter = gpu;
      const proto = GPUComputePassEncoder.prototype;
      const dispatch = proto.dispatchWorkgroups;
      proto.dispatchWorkgroups = function (...args) {
        dispatches++;
        return dispatch.apply(this, args);
      };
    }
    const bytes = await (await fetch("./" + model + ".onnx")).arrayBuffer();
    const start = performance.now();
    const session = await ort.InferenceSession.create(bytes, {
      executionProviders: [backend],
      graphOptimizationLevel: "basic",
    });
    const initMs = performance.now() - start;
    const width = Math.max(
      ...samples.flatMap((s) => s.tokens.map((t) => t.length)),
    );
    const ms = [],
      calls = [],
      values = [];
    for (const sample of samples) {
      const feeds = feedsFor(ort, model, sample, width);
      const before = dispatches;
      const t = performance.now();
      const { scores } = await session.run(feeds);
      const row = sample.tokens.map(
        (r, i) => scores.data[model === "cross" ? i : i * width + r.length - 1],
      );
      ms.push(performance.now() - t);
      calls.push(dispatches - before);
      if (!row.every(Number.isFinite)) throw Error("Invalid scores");
      if (backend === "webgpu" && before === dispatches)
        throw Error("No GPU compute dispatches");
      values.push(row);
      scores.dispose();
      for (const f of Object.values(feeds)) f.dispose();
    }
    await session.release();
    self.postMessage({ adapter, width, initMs, ms, calls, values });
  } catch (e) {
    self.postMessage({ error: String(e).slice(0, 500) });
  }
};

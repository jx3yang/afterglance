// Add observation only to this test bundle. The packaged worker is also run
// separately without observers to ensure the exact same permutation.
import * as ort from "onnxruntime-web/webgpu";

let dispatches = 0;
const proto = GPUComputePassEncoder.prototype;
const dispatch = proto.dispatchWorkgroups;
proto.dispatchWorkgroups = function (...args) {
  dispatches++;
  return dispatch.apply(this, args);
};
const adapterRequest = GPU.prototype.requestAdapter;
GPU.prototype.requestAdapter = async function (options) {
  if (options?.powerPreference !== undefined)
    throw Error("Unexpected WebGPU power hint in ranking worker");
  const adapter = await adapterRequest.call(this, options);
  if (adapter) {
    const { vendor, architecture, isFallbackAdapter } = adapter.info;
    self.postMessage({ adapter: { vendor, architecture, isFallbackAdapter } });
  }
  return adapter;
};

const run = ort.InferenceSession.prototype.run;
ort.InferenceSession.prototype.run = async function (feeds, ...args) {
  const before = dispatches;
  const out = await run.call(this, feeds, ...args);
  const [batch, width] = feeds.ids.dims;
  self.postMessage({
    trace: {
      batch,
      width,
      gpuCalls: dispatches - before,
      values: Array.from(out.scores.data),
      ids: Array.from(feeds.ids.data),
    },
  });
  return out;
};
await import("../../src/search/smollm/worker.ts");
self.postMessage({ ready: true });

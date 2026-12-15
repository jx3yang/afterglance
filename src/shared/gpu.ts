type Adapter = {
  info?: { vendor: string; architecture: string; isFallbackAdapter: boolean };
};

// Let the browser select the GPU. Windows ignores powerPreference and
// Chromium emits a console warning whenever that hint is supplied.
export async function hardwareAdapter() {
  const gpu = (
    navigator as Navigator & {
      gpu?: { requestAdapter(): Promise<Adapter | null> };
    }
  ).gpu;
  try {
    const adapter = await gpu?.requestAdapter();
    return adapter?.info && !adapter.info.isFallbackAdapter
      ? adapter
      : undefined;
  } catch {
    return undefined;
  }
}

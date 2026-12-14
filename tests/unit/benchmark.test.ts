import { expect, it } from "vitest";
import { summarize, render } from "../bench/report.mjs";

it("pairs by round in either order rather than subtracting independent medians", () => {
  const report = {
    config: { scenarios: ["memory"] },
    samples: [
      [1, "off", 50],
      [1, "on", 55],
      [2, "on", 35],
      [2, "off", 10],
      [3, "off", 30],
      [3, "on", 32],
    ].map(([run, mode, mb]) => ({
      run,
      mode,
      name: "memory",
      metrics: { pss: mb },
    })),
  };
  expect(summarize(report).memory.pss).toMatchObject({
    off: 30,
    on: 35,
    pairedDelta: 5,
    pairs: 3,
  });
  report.samples[0].metrics.pss = 80;
  expect(summarize(report).memory.pss.pairedDelta).toBe(2);
});
it("shows missing observations as unavailable and escapes failures in incomplete reports", () => {
  const report = {
    config: { scenarios: ["activity"] },
    samples: [{ run: 1, name: "activity", mode: "off", metrics: { fps: 60 } }],
  };
  const summary = summarize(report);
  expect(summary.activity.fps).toMatchObject({
    on: null,
    pairedDelta: null,
    pairs: 0,
  });
  const page = render({ ...report, summary, error: "<bad>" });
  expect(page).toContain("Incomplete run");
  expect(page).toContain("&lt;bad&gt;");
  expect(page).not.toContain("<bad>");
});

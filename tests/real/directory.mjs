// A run name selects only local experiment artifacts, never a browser profile.
const name = process.env.AFTERGLANCE_RUN || "live";
if (!/^[a-zA-Z0-9_-]+$/.test(name)) throw Error("Invalid experiment name");
export const dir = "artifacts/teacher/" + name + "/";

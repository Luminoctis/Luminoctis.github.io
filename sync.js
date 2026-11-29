// Integration point with the shared core (copied to core/ by dev/build-app.ps1 from the mod's home/).
// Without core/drive-*.mjs the app works offline only; with them every call here pushes/pulls through Google Drive.
import { localAdapter, getMeta, setMeta } from "./db.js";

// → { ok: true, changed } | { ok: false, reason: "unavailable" | "auth" | "error", error? }
export async function runSync(getToken) {
  let sync, api;
  try { [sync, api] = await Promise.all([import("./core/drive-sync.mjs"), import("./core/drive-api.mjs")]); }
  catch { return { ok: false, reason: "unavailable" }; }
  try {
    const state = (await getMeta("sync")) ?? { files: {} };
    const remote = sync.driveNotesAdapter(api.createDrive({ getToken }));
    const res = await sync.syncNotes({ local: localAdapter, remote, state });
    await setMeta("sync", res.state);
    const changed = res.pulled.length + res.removedLocal.length > 0;
    if (res.errors.length) return { ok: false, reason: res.errors.some(x => x.error?.status == 401 || x.error?.message == "auth") ? "auth" : "error", changed, error: res.errors[0].error };
    return { ok: true, changed };
  } catch (e) {
    return { ok: false, reason: e?.message == "auth" || e?.status == 401 ? "auth" : "error", error: e };
  }
}

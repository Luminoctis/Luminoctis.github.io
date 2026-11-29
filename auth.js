// Google sign-in without libraries: OAuth implicit flow (response_type=token), scope drive.file.
export const CLIENT_ID = "886157348485-vgdru7rdgi7pe4v28bgbubv36vbucv29.apps.googleusercontent.com";
const KEY = "lumi-auth", STATE = "lumi-auth-state";
const redirect = () => location.origin + "/";
const rand = () => crypto.getRandomValues(new Uint32Array(4)).join("-");
const read = () => { try { return JSON.parse(localStorage.getItem(KEY)); } catch { return null; } };

// signed in = a token record exists (its exp may be in the past: a silent renewal is tried at the next sync); null after sign-out
export const signedIn = () => !!read()?.token;

function authUrl(state, prompt) {
  const p = new URLSearchParams({ client_id: CLIENT_ID, redirect_uri: redirect(), response_type: "token", scope: "https://www.googleapis.com/auth/drive.file", include_granted_scopes: "true", state });
  if (prompt) p.set("prompt", prompt);
  return "https://accounts.google.com/o/oauth2/v2/auth?" + p;
}
export function login() {
  const s = rand();
  localStorage.setItem(STATE, s);
  location.href = authUrl(s);
}
// "#access_token=…&expires_in=…&state=…" → saved token; false on error or state mismatch
function accept(hash, state) {
  const p = new URLSearchParams(hash.replace(/^#/, ""));
  if (!p.get("access_token") || !state || p.get("state") != state) return false;
  localStorage.setItem(KEY, JSON.stringify({ token: p.get("access_token"), exp: Date.now() + (Number(p.get("expires_in")) || 3600) * 1000 }));
  return true;
}
// at start: the page came back from Google (top level) → true if a token was taken
export function takeRedirect() {
  if (!/[#&](access_token|error)=/.test(location.hash)) return false;
  const ok = accept(location.hash, localStorage.getItem(STATE));
  localStorage.removeItem(STATE);
  history.replaceState(null, "", location.pathname + location.search);
  return ok;
}
// inside the hidden iframe of a silent renewal: hand the hash to the parent page
export const isSilentFrame = () => window.parent !== window && /[#&](access_token|error)=/.test(location.hash);
export const answerParent = () => parent.postMessage({ lumiAuth: location.hash }, location.origin);

function silent() {
  return new Promise((res, rej) => {
    const s = rand(), f = document.createElement("iframe");
    const done = ok => { clearTimeout(t); removeEventListener("message", on); f.remove(); ok ? res() : rej(new Error("auth")); };
    const on = e => { if (e.origin == location.origin && e.data?.lumiAuth != null) done(accept(e.data.lumiAuth, s)); };
    const t = setTimeout(() => done(false), 15000);
    addEventListener("message", on);
    f.hidden = true; f.src = authUrl(s, "none");
    document.body.append(f);
  });
}
// valid access token (force: after a 401, renew anyway) for the Drive API; throws Error("auth") when the user has to sign in again
export async function getToken(force) {
  let a = read();
  if (!a?.token) throw new Error("auth");
  if (force || a.exp - Date.now() < 60000) { await silent(); a = read(); }
  return a.token;
}
export async function logout() {
  const a = read();
  localStorage.removeItem(KEY);
  if (a?.token) fetch("https://oauth2.googleapis.com/revoke", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: "token=" + encodeURIComponent(a.token) }).catch(() => {});
}

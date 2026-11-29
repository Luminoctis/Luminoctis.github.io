// Google sign-in without libraries: OAuth implicit flow (response_type=token), scope drive.file.
// Renewal is a top-level redirect with prompt=none: Firefox (Total Cookie Protection) and Safari give a hidden Google iframe
// no Google cookies, so an iframe renewal always failed there and the session ended after an hour.
export const CLIENT_ID = "886157348485-vgdru7rdgi7pe4v28bgbubv36vbucv29.apps.googleusercontent.com";
const KEY = "lumi-auth", STATE = "lumi-auth-state", BACK = "lumi-auth-back", HINT = "lumi-auth-hint", TRY = "lumi-auth-try", FAIL = "lumi-auth-failed";
const redirect = () => location.origin + "/";
const rand = () => crypto.getRandomValues(new Uint32Array(4)).join("-");
const ls = (k, v) => { try { return v === undefined ? localStorage.getItem(k) : v === null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch { return null; } };
const read = () => { try { return JSON.parse(ls(KEY)); } catch { return null; } };

// signed in = a token record exists (its exp may be in the past: it is renewed by a redirect); null after sign-out
export const signedIn = () => !!read()?.token;
export const expired = () => { const a = read(); return !!a?.token && a.exp - Date.now() < 60000; };
// a silent renewal may run unless the last one came back with an error (then only the "Sign in again" button, no redirect loop)
// or one was tried in the last 2 minutes and the page never came back
export const canRenew = () => !ls(FAIL) && Date.now() - Number(ls(TRY) || 0) > 120000;

function authUrl(state, silent) {
  const p = new URLSearchParams({ client_id: CLIENT_ID, redirect_uri: redirect(), response_type: "token", scope: "https://www.googleapis.com/auth/drive.file", include_granted_scopes: "true", state });
  if (silent) { p.set("prompt", "none"); if (ls(HINT)) p.set("login_hint", ls(HINT)); }
  return "https://accounts.google.com/o/oauth2/v2/auth?" + p;
}
// silent: no Google screens (the user is already signed in there); the app comes back to the same screen
export function login(silent = false) {
  const s = rand();
  ls(STATE, s); ls(BACK, location.hash);
  if (silent === true) ls(TRY, String(Date.now())); // a click passes an Event here: that is a normal sign-in
  location.href = authUrl(s, silent === true);
}
// "#access_token=…&expires_in=…&state=…" → saved token; false on error or state mismatch
function accept(hash, state) {
  const p = new URLSearchParams(hash.replace(/^#/, ""));
  if (!p.get("access_token") || !state || p.get("state") != state) return false;
  ls(KEY, JSON.stringify({ token: p.get("access_token"), exp: Date.now() + (Number(p.get("expires_in")) || 3600) * 1000 }));
  ls(TRY, null); ls(FAIL, null);
  // the account's address as login_hint makes the silent renewal pick the right account when the phone has several (stays on this phone)
  if (!ls(HINT)) fetch("https://www.googleapis.com/drive/v3/about?fields=user(emailAddress)", { headers: { authorization: "Bearer " + p.get("access_token") } })
    .then(r => r.ok ? r.json() : null).then(j => j?.user?.emailAddress && ls(HINT, j.user.emailAddress)).catch(() => {});
  return true;
}
// at start: the page came back from Google → true if a token was taken; the screen it left from is restored
export function takeRedirect() {
  if (!/[#&](access_token|error)=/.test(location.hash)) return false;
  const ok = accept(location.hash, ls(STATE));
  if (!ok && ls(TRY)) ls(FAIL, "1");
  const back = ls(BACK) || "";
  ls(STATE, null); ls(BACK, null);
  history.replaceState(null, "", location.pathname + location.search + back);
  return ok;
}
// valid access token for the Drive API; throws Error("auth") when it has to be renewed (the app then redirects or asks to sign in)
export async function getToken(force) {
  const a = read();
  if (!a?.token || force || expired()) throw new Error("auth");
  return a.token;
}
export async function logout() {
  const a = read();
  ls(KEY, null); ls(HINT, null); ls(TRY, null); ls(FAIL, null);
  if (a?.token) fetch("https://oauth2.googleapis.com/revoke", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: "token=" + encodeURIComponent(a.token) }).catch(() => {});
}

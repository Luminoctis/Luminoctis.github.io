// LumiNotes on the phone: rows and sheets from boards.json, list sheets and document sheets, stored in IndexedDB.
import { parse, serialize, normalizeLayout, inline, docBlocks, docToggle, cleanName, COLORS } from "./core/notes-core.mjs";
import { STRINGS } from "./l10n.js";
import * as db from "./db.js";
import * as auth from "./auth.js";
import { runSync } from "./sync.js";

// высота оболочки = видимая часть экрана (над клавиатурой); после скрытия клавиатуры Firefox на Android не всегда пересчитывает dvh, поэтому меряем сами
const vv = window.visualViewport, root = document.documentElement;
const fit = () => { root.style.setProperty("--app-h", `${vv ? vv.height : innerHeight}px`); root.style.setProperty("--app-top", `${vv ? vv.offsetTop : 0}px`); };
vv?.addEventListener("resize", fit); vv?.addEventListener("scroll", fit); addEventListener("resize", fit);
addEventListener("focusout", () => setTimeout(fit, 350)); // клавиатура убирается позже, чем теряется фокус
fit();

// ---------- language: ?lang= (for tests) or the phone's language; Russian keys are the ru text itself ----------
const lang = (() => {
  for (const l of [new URLSearchParams(location.search).get("lang"), ...navigator.languages]) {
    const c = l?.toLowerCase().split("-")[0];
    if (c == "ru" || STRINGS[c]) return c;
  }
  return "en";
})();
const t = (k, ...a) => (STRINGS[lang]?.[k] ?? k).replace(/\{(\d+)\}/g, (_, i) => a[i]);
document.documentElement.lang = lang;
document.documentElement.dir = lang == "ar" ? "rtl" : "ltr";

// ---------- tiny DOM helper ----------
const h = (tag, props = {}, ...kids) => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k.startsWith("on")) e.addEventListener(k.slice(2), v);
    else if (k == "class") e.className = v;
    else if (v === true) e.setAttribute(k, "");
    else if (v !== false && v != null) e.setAttribute(k, v);
  }
  e.append(...kids.flat(9).filter(x => x != null && x !== false));
  return e;
};
const tok = k => k.t == "text" ? k.s : k.t == "code" ? h("code", {}, k.s)
  : k.t == "a" ? h("a", { href: k.href, target: "_blank", rel: "noopener noreferrer" }, ...k.c.map(tok))
  : h({ b: "strong", i: "em", s: "del" }[k.t], {}, ...k.c.map(tok));
const inl = s => inline(s).map(tok);

// ---------- data ----------
let files = new Map(), layout, cur = null, strip = h("div", { class: "strip" }), newKind = false; // newKind: composer adds a task
const sheetNames = () => [...files.keys()].filter(n => n.endsWith(".md")).map(n => n.slice(0, -3));
const text = n => files.get(n)?.text ?? "";
async function load() {
  files = new Map((await db.allFiles()).map(f => [f.name, f]));
  let raw = null;
  try { raw = JSON.parse(text("boards.json") || "null"); } catch { /* broken layout: rebuilt from the files */ }
  layout = normalizeLayout(raw, sheetNames());
}
const put = async (name, body) => { files.set(name, { name, text: body, mtime: Date.now() }); await db.putFile(name, body); };
const putLayout = () => put("boards.json", JSON.stringify(layout, null, 1));

let timer, pending;
const queue = fn => { pending = fn; clearTimeout(timer); timer = setTimeout(flush, 300); };
async function flush() {
  clearTimeout(timer);
  const f = pending; pending = null;
  if (f) { await f(); schedSync(); }
}
addEventListener("pagehide", flush);
document.addEventListener("visibilitychange", () => document.hidden ? flush() : doSync()); // back to the app: sync (and renew the sign-in if it ran out)

// ---------- sync ----------
let syncing = false, status = "", syncTimer;
const schedSync = () => { clearTimeout(syncTimer); syncTimer = setTimeout(doSync, 3000); };
function paintStrip() {
  const warn = status == "auth" || status == "error";
  strip.className = "strip" + (warn ? " warn" : "");
  strip.replaceChildren();
  if (!navigator.onLine) strip.append(t("Нет сети — показаны сохранённые заметки"));
  else if (status == "busy") strip.append(t("Синхронизируется…"));
  else if (status == "auth") strip.append(t("Сеанс Google истёк. Войдите снова, чтобы продолжить синхронизацию."), h("button", { class: "b main", onclick: auth.login }, t("Войти снова")));
  else if (status == "error") strip.append(t("Не удалось синхронизировать"));
}
// the Google token lives an hour: renew it by a quick redirect through Google (no screens when the user is signed in there),
// but not while something is being typed or a dialog is open — the next sync tries again
async function renew() {
  if (!auth.canRenew()) { status = "auth"; return paintStrip(); }
  if (document.hidden || cur?.edit || document.querySelector("dialog") || document.activeElement?.matches("input, textarea")) return;
  await flush();
  auth.login(true);
}
async function doSync() {
  if (syncing || !auth.signedIn() || !navigator.onLine) return;
  if (auth.expired()) return renew();
  syncing = true; status = "busy"; paintStrip();
  await flush();
  const r = await runSync(auth.getToken);
  syncing = false;
  status = r.ok ? "ok" : r.reason == "unavailable" ? "" : r.reason;
  if (status == "auth") { status = ""; renew(); } // a 401 mid-sync
  paintStrip();
  if (r.changed) { const was = cur; await load(); if (!pending && !was?.edit) repaintSearch && location.hash == "#/search" ? repaintSearch() : open(); }
}
addEventListener("online", () => { paintStrip(); doSync(); });
addEventListener("offline", paintStrip);

// ---------- screens ----------
const app = document.getElementById("app");
const show = (...nodes) => { app.replaceChildren(...nodes); };
const bar = (title, { back, acts = [] } = {}) => h("header", { class: "bar" },
  back && h("button", { class: "ib flip", "aria-label": t("Назад"), onclick: () => { location.hash = "#/"; } }, "‹"),
  h("h1", {}, !back && h("img", { src: "icons/icon-192.png", alt: "" }), title), ...acts);
const ib = (glyph, label, fn, cls = "") => h("button", { class: "ib " + cls, "aria-label": label, onclick: fn }, glyph);
const openTasks = items => items.reduce((n, i) => n + (i.check === false) + openTasks(i.children ?? []), 0);

function loginScreen() {
  show(h("div", { class: "login" },
    h("img", { src: "icons/icon-192.png", alt: "" }), h("h1", {}, "Luminoctis"),
    h("p", { class: "lead" }, t("LumiNotes — заметки мода Luminoctis для браузера Zen — на телефоне. Списки, задачи и документы синхронизируются с компьютером через ваш Google Диск.")),
    h("p", {}, t("Заметки хранятся в вашем Google Диске, в папке Luminoctis. Приложение видит только свои файлы.")),
    h("button", { class: "b main", id: "login", onclick: auth.login }, t("Войти через Google")),
    h("nav", { class: "links" }, h("a", { href: "privacy.html" }, t("Политика конфиденциальности")), h("a", { href: "https://github.com/Luminoctis/Luminoctis", target: "_blank", rel: "noopener" }, t("О моде Luminoctis")))));
}

const ZEN_ICON = "chrome://browser/skin/zen-icons/selectable/"; // Zen's built-in set, copied to icons/zen/
function sheetIcon(icon, fb) {
  if (!icon) return fb;
  if (!icon.includes("://")) return icon; // emoji
  const m = icon.startsWith(ZEN_ICON) && icon.slice(ZEN_ICON.length).match(/^([\w-]+)\.svg$/);
  if (!m) return fb;
  const url = `icons/zen/${m[1]}.svg`, i = h("i", { class: "zi", style: `--z:url(${url})` });
  const probe = new Image(); probe.onerror = () => i.replaceWith(fb); probe.src = url; // unknown name: no icon
  return i;
}

const store = (k, v) => { try { return v === undefined ? localStorage.getItem(k) : localStorage.setItem(k, v); } catch { return null; } };
const view = () => store("lumi-view") == "kanban" ? "kanban" : "tiles";
const openSheet = name => { location.hash = "#/s/" + encodeURIComponent(name); };
const allSheets = () => layout.rows.flatMap(r => r.sheets.map(s => [s, r]));
const colorOf = (s, r) => COLORS[s.color] ?? COLORS[r.color];

// tap = open; long press (450 ms, finger moved > 10 px or scroll cancels it) or the context menu = long()
function press(el, tap, long) {
  let tm, x, y, fired = false;
  const stop = () => clearTimeout(tm);
  const fire = () => { stop(); fired = true; navigator.vibrate?.(10); long(); };
  el.addEventListener("pointerdown", e => { fired = false; x = e.clientX; y = e.clientY; stop(); tm = setTimeout(fire, 450); });
  el.addEventListener("pointermove", e => { if (Math.hypot(e.clientX - x, e.clientY - y) > 10) stop(); });
  for (const n of ["pointerup", "pointercancel", "pointerleave"]) el.addEventListener(n, stop);
  el.addEventListener("contextmenu", e => { e.preventDefault(); if (!fired) fire(); });
  el.addEventListener("click", e => { if (fired) { fired = false; return; } tap(e); });
  return el;
}

const kbPos = { y: 0, x: {} }; // kanban scroll: page down, each row sideways (by row index); kept over redraws (sync, back from a sheet)
function column(s, r) { // a sheet with its whole content; checkboxes work in place
  const doc = s.mode == "doc", file = s.name + ".md", body = h("div", { class: "col-b" });
  const paint = () => {
    if (doc) return body.replaceChildren(h("article", { class: "doc" }, docNodes(text(file), line => { put(file, docToggle(text(file), line)).then(schedSync); paint(); })));
    const items = parse(text(file)), ul = h("ul", { class: "items" });
    const walk = (list, d) => list.forEach(it => {
      ul.append(liOf(it, d, cbOf(it, () => { it.check = !it.check; put(file, serialize(items)).then(schedSync); paint(); }), h("div", { class: "body" }, h("div", { class: "tx" }, ...inl(it.text), chipsOf(it)))));
      walk(it.children ?? [], d + 1);
    });
    walk(items, 0);
    body.replaceChildren(ul);
  };
  paint();
  // tap anywhere in the column (not a checkbox or a link) opens the sheet; "+" at the bottom opens it ready to add
  press(body, e => { if (!e.target.closest(".cb, a")) openSheet(s.name); }, () => sheetMenuDialog(s.name, true));
  const add = h("button", { class: "col-add", type: "button", onclick: () => { addOnOpen = true; openSheet(s.name); } }, "+ " + t("Новый пункт"));
  const head = press(h("button", { class: "col-h", type: "button" }, h("span", { class: "ic" }, sheetIcon(s.icon, doc ? "📄" : "☑")),
    h("span", { class: "col-t" }, h("b", {}, s.name))), () => openSheet(s.name), () => sheetMenuDialog(s.name, true));
  return h("section", { class: "col", style: colorOf(s, r) && `--c:${colorOf(s, r)}` }, head, body, add);
}
let addOnOpen = false; // set by a kanban column's "+": the sheet opens with the add field focused

function homeScreen() {
  cur = null; repaintSearch = null;
  const kb = view() == "kanban", sheets = allSheets();
  const card = (s, r) => {
    const doc = s.mode == "doc", n = doc ? 0 : openTasks(parse(text(s.name + ".md")));
    return press(h("button", { class: "card", type: "button", style: colorOf(s, r) && `--c:${colorOf(s, r)}` },
      h("span", { class: "ic" }, sheetIcon(s.icon, doc ? "📄" : "☑")),
      h("span", { class: "nm" }, s.name),
      h("span", { class: "sub" }, doc ? t("Документ") : n ? t("Задач: {0}", n) : "")), () => openSheet(s.name), () => sheetMenuDialog(s.name, true));
  };
  const main = !sheets.length ? h("main", {}, h("div", { class: "hint" }, h("b", {}, t("Листов пока нет")), t("Создайте первый лист кнопкой «+».")))
    : kb ? kanban()
    : h("main", {}, layout.rows.filter(r => r.sheets.length).map(r =>
      h("section", { class: "row", style: COLORS[r.color] && `--c:${COLORS[r.color]}` },
        r.name && h("h2", {}, h("i", { class: "rdot" }), r.name),
        h("div", { class: "cards" }, r.sheets.map(s => card(s, r))))));
  show(bar("Luminoctis", { acts: [ib(h("i", { class: "zi", style: "--z:url(icons/search.svg)" }), t("Поиск"), () => { location.hash = "#/search"; }, "search"),
    ib(kb ? "▦" : "▥", kb ? t("Плитки") : t("Канбан"), () => { store("lumi-view", kb ? "tiles" : "kanban"); homeScreen(); paintStrip(); }, "view"),
    ib("+", t("Новый лист"), newSheetDialog), ib("⋯", t("Меню"), menuDialog)] }), strip, main);
  if (kb) { main.scrollTop = kbPos.y; main.querySelectorAll(".kb-row").forEach(e => { e.scrollLeft = kbPos.x[e.dataset.i] ?? 0; }); }
}
// rows go down the page like on the computer; each row scrolls sideways, one column per swipe
function kanban() {
  const rows = layout.rows.map((r, i) => [r, i]).filter(([r]) => r.sheets.length);
  return h("main", { class: "kb" + (rows.length == 1 ? " one" : ""), onscroll: e => { if (e.target.classList.contains("kb")) kbPos.y = e.target.scrollTop; } }, rows.map(([r, i]) =>
    h("section", { class: "row", style: COLORS[r.color] && `--c:${COLORS[r.color]}` },
      r.name && h("h2", {}, h("i", { class: "rdot" }), r.name),
      h("div", { class: "kb-row", "data-i": i, onscroll: e => { kbPos.x[i] = e.target.scrollLeft; } }, r.sheets.map(s => column(s, r))))));
}

// ---------- search: sheet names and item/document text, case-insensitive, no index ----------
let repaintSearch = null, query = "";
function searchScreen() {
  cur = null;
  const out = h("main", { class: "found" });
  const inp = h("input", { type: "search", class: "q", placeholder: t("Поиск"), "aria-label": t("Поиск"), autocomplete: "off", enterkeyhint: "search", oninput: () => { query = inp.value; paint(); } });
  inp.value = query;
  const linesOf = s => {
    const body = text(s.name + ".md");
    if (s.mode == "doc") return body.split("\n").map(l => l.replace(/^\s*(?:[-*+]|\d+[.)]|#{1,6})\s+(?:\[[ xX]\]\s+)?/, "").trim());
    const o = [], walk = l => l.forEach(i => { o.push(i.text); walk(i.children ?? []); });
    walk(parse(body)); return o;
  };
  // shortcut: lower-casing can change a string's length (rare letters), then the highlight is off by a char; fine for notes
  const hl = (str, q) => { const i = str.toLowerCase().indexOf(q); return i < 0 ? str : [str.slice(0, i), h("mark", {}, str.slice(i, i + q.length)), str.slice(i + q.length)]; };
  const paint = () => {
    const q = query.trim().toLowerCase(), hits = [];
    if (q) for (const [s] of allSheets()) {
      const lines = linesOf(s).filter(l => l.toLowerCase().includes(q)).slice(0, 3);
      if (lines.length || s.name.toLowerCase().includes(q))
        hits.push(h("button", { class: "hit", type: "button", onclick: () => openSheet(s.name) }, h("b", {}, hl(s.name, q)), lines.map(l => h("span", { class: "ln" }, hl(l, q)))));
    }
    out.replaceChildren(...(hits.length ? hits : q ? [h("div", { class: "hint" }, t("Ничего не найдено"))] : []));
  };
  repaintSearch = paint;
  show(h("header", { class: "bar" }, ib("‹", t("Назад"), () => { location.hash = "#/"; }, "flip"), inp), strip, out);
  paint(); inp.focus();
}

// --- list sheet ---
const listAt = p => p.slice(0, -1).reduce((l, i) => l[i].children, cur.items);
const commit = () => queue(() => put(cur.name + ".md", serialize(cur.items)));
const today = () => new Date().toISOString().slice(0, 10);
const chipsOf = it => [it.start && h("span", { class: "chip" }, "🛫 " + it.start), it.due && h("span", { class: "chip" + (it.due < today() && it.check === false ? " late" : "") }, "📅 " + it.due)];
const cbOf = (it, fn) => it.check != null ? h("button", { class: "cb", role: "checkbox", "aria-checked": String(it.check), onclick: fn }, h("i")) : it.heading ? null : h("span", { class: "dot" });
const liOf = (it, d, cb, body) => h("li", { class: "it" + (it.heading ? " hd h" + it.heading : "") + (it.check ? " done" : ""), style: `--d:${d}` }, h("div", { class: "line" }, cb, body));

function itemRow(it, p, d) {
  const key = p.join("."), ed = cur.edit === key, idx = p.at(-1), list = listAt(p);
  const set = (fn) => { fn(); commit(); render(); };
  const mkChips = () => chipsOf(it);
  const chips = mkChips();
  let body;
  if (ed) {
    const ta = h("textarea", { class: "ta", rows: 1, "aria-label": t("Правка"), oninput: () => { it.text = ta.value; size(ta); commit(); } });
    ta.value = it.text;
    const prev = list[idx - 1], isH = !!it.heading;
    const b = (label, fn, cls = "") => h("button", { class: "b " + cls, type: "button", onpointerdown: e => e.preventDefault(), onclick: fn }, label);
    const chipBox = h("div", { class: "chips" }, chips);
    const dateRow = (key, icon, label) => { // native date field; empty = no date (serialize drops it)
      const inp = h("input", { type: "date", class: "date", "aria-label": label, value: it[key] ?? "", oninput: () => { inp.value ? it[key] = inp.value : delete it[key]; chipBox.replaceChildren(...mkChips()); commit(); } });
      return h("div", { class: "drow" }, h("span", {}, icon + " " + label), inp,
        h("button", { class: "b clr", type: "button", "aria-label": t("Очистить дату"), onpointerdown: e => e.preventDefault(), onclick: () => { inp.value = ""; inp.dispatchEvent(new Event("input")); } }, "✕"));
    };
    body = h("div", { class: "body" }, ta, chipBox, !isH && h("div", { class: "dates" }, dateRow("start", "🛫", t("Начало")), dateRow("due", "📅", t("Срок"))), h("div", { class: "tools" },
      !isH && prev && !prev.heading && b(t("Вложить"), () => set(() => { list.splice(idx, 1); prev.children.push(it); cur.edit = [...p.slice(0, -1), idx - 1, prev.children.length - 1].join("."); }), "indent"),
      !isH && p.length > 1 && b(t("Вынести"), () => set(() => { list.splice(idx, 1); const pp = p.slice(0, -1); listAt(pp).splice(pp.at(-1) + 1, 0, it); cur.edit = [...pp.slice(0, -1), pp.at(-1) + 1].join("."); }), "outdent"),
      !isH && b(it.check == null ? t("Задача") : t("Заметка"), () => set(() => { it.check = it.check == null ? false : null; }), "kind"),
      b(t("Удалить"), () => set(() => { list.splice(idx, 1); cur.edit = null; }), "danger del"),
      b(t("Готово"), () => set(() => { if (!it.text.trim()) list.splice(idx, 1); cur.edit = null; }), "main done-btn")));
    queueMicrotask(() => { size(ta); ta.focus(); });
  } else {
    body = h("div", { class: "body" }, h("div", { class: "tx", tabindex: 0, onclick: e => { if (!e.target.closest("a")) { cur.edit = key; render(); } } }, ...inl(it.text), chips));
  }
  return liOf(it, d, cbOf(it, () => set(() => { it.check = !it.check; })), body);
}
const size = ta => { ta.style.height = "auto"; ta.style.height = ta.scrollHeight + 4 + "px"; };

function listScreen() {
  const ul = h("ul", { class: "items" });
  const walk = (list, base, d) => list.forEach((it, i) => { const p = [...base, i]; ul.append(itemRow(it, p, d)); walk(it.children ?? [], p, d + 1); });
  walk(cur.items, [], 0);
  const form = composer((v, hd) => {
    cur.items.push(hd ? { text: hd[2], check: null, heading: hd[1].length, children: [] } : { text: v, check: newKind ? false : null, children: [] });
    cur.edit = null; commit();
  });
  return [h("main", {}, cur.items.length ? ul : h("div", { class: "hint" }, t("Лист пуст. Добавьте первый пункт внизу."))), form];
}
// the add bar under a sheet: "•/☐" picks note or task, "# text" makes a heading; add(text, headingMatch) changes the sheet
function composer(add) {
  const inp = h("input", { type: "text", placeholder: t("Новый пункт"), "aria-label": t("Новый пункт"), enterkeyhint: "done", autocomplete: "off" });
  const kind = h("button", { type: "button", class: "kind", "aria-label": newKind ? t("Задача") : t("Заметка"), onclick: () => { newKind = !newKind; kind.textContent = newKind ? "☐" : "•"; kind.setAttribute("aria-label", newKind ? t("Задача") : t("Заметка")); } }, newKind ? "☐" : "•");
  const form = h("form", { class: "comp", onsubmit: e => {
    e.preventDefault();
    const v = inp.value.trim();
    if (!v) return;
    add(v, /^(#{1,6})\s+(\S.*)$/.exec(v)); render();
    const f = document.querySelector(".comp input"); f.focus(); f.scrollIntoView({ block: "end" });
  } }, kind, inp, h("button", { class: "add", "aria-label": t("Добавить") }, "+"));
  return form;
}

// --- document sheet ---
function docNodes(body, toggle) { // read-only blocks; a checkbox calls toggle(line)
  const cb = b => h("button", { class: "cb", role: "checkbox", "aria-checked": String(b.check), onclick: () => toggle(b.line) }, h("i"));
  const lines = s => s.split("\n").flatMap((l, i) => i ? [h("br"), ...inl(l)] : inl(l));
  return docBlocks(body).map(b => b.k == "h" ? h("h" + b.n, {}, ...inl(b.text))
    : b.k == "p" ? h("p", {}, ...lines(b.text))
    : h("div", { class: "dli" + (b.check ? " done" : ""), style: `--d:${b.depth}` }, b.check != null ? cb(b) : h("span", { class: "dot" }), h("div", { class: "tx" }, ...lines(b.text))));
}
function docScreen() {
  if (cur.edit) {
    const ta = h("textarea", { class: "doc-ta", "aria-label": t("Правка"), oninput: () => { cur.text = ta.value; queue(() => put(cur.name + ".md", cur.text)); } });
    ta.value = cur.text;
    return [h("main", {}, ta)];
  }
  const blocks = docNodes(cur.text, line => { cur.text = docToggle(cur.text, line); queue(() => put(cur.name + ".md", cur.text)); render(); });
  // a document gets a markdown line at its end: "- text", "- [ ] text" or the "# heading" as typed
  const form = composer((v, hd) => {
    cur.text = cur.text.replace(/\s+$/, "") + (cur.text.trim() ? "\n" : "") + (hd ? v : (newKind ? "- [ ] " : "- ") + v);
    queue(() => put(cur.name + ".md", cur.text));
  });
  return [h("main", {}, blocks.length ? h("article", { class: "doc" }, blocks) : h("div", { class: "hint" }, t("Лист пуст. Добавьте первый пункт внизу."))), form];
}

function sheetScreen() {
  const doc = cur.mode == "doc";
  const acts = [...(doc ? [h("button", { class: "ib txt", onclick: () => { cur.edit = !cur.edit; if (!cur.edit) flush(); render(); } }, cur.edit ? t("Готово") : t("Правка"))] : []),
    ib("⋯", t("Меню"), () => sheetMenuDialog(), "sheet-menu")];
  show(bar(cur.name, { back: true, acts }), strip, ...(doc ? docScreen() : listScreen()));
}
function render() { const y = scrollY; cur ? sheetScreen() : route(); scrollTo(0, y); }

// ---------- dialogs ----------
function dialog(...kids) {
  const d = h("dialog", {}, ...kids);
  d.addEventListener("close", () => d.remove());
  document.body.append(d);
  d.showModal();
  return d;
}
function newSheetDialog() {
  const inp = h("input", { type: "text", name: "name", placeholder: t("Название"), "aria-label": t("Название"), autocomplete: "off", required: true }), err = h("div", { class: "err" });
  const seg = (v, label, on) => h("label", {}, h("input", { type: "radio", name: "mode", value: v, checked: on }), label);
  const d = dialog(h("h3", {}, t("Новый лист")), h("form", { method: "dialog", onsubmit: async e => {
    e.preventDefault();
    const name = cleanName(inp.value), doc = e.target.mode.value == "doc";
    if (!name) return;
    if (sheetNames().some(n => n.toLowerCase() == name.toLowerCase())) { err.textContent = t("Лист с таким именем уже есть"); return; }
    await put(name + ".md", "");
    layout.rows.at(-1).sheets.push({ name, color: null, width: null, height: null, ...(doc && { mode: "doc" }) });
    await putLayout(); schedSync();
    d.close();
    location.hash = "#/s/" + encodeURIComponent(name);
  } }, inp, h("div", { class: "seg" }, seg("list", t("Список"), true), seg("doc", t("Документ"), false)), err,
  h("div", { class: "acts" }, h("button", { class: "b", type: "button", onclick: () => d.close() }, t("Отмена")), h("button", { class: "b main" }, t("Создать")))));
  inp.focus();
}
// ---- one menu for a sheet (long press on the home screen, "⋯" in a sheet); a rename is "delete old + create new" for Drive sync ----
function sheetMenuDialog(name = cur.name, withOpen = false) {
  const last = sheetNames().length <= 1;
  const row = layout.rows.find(r => r.sheets.some(s => s.name == name)).sheets, meta = row.find(s => s.name == name), i = row.indexOf(meta);
  const save = async () => { await putLayout(); schedSync(); render(); };
  const mv = dir => async () => { d.close(); [row[i], row[i + dir]] = [row[i + dir], row[i]]; await save(); };
  const setColor = k => async () => { d.close(); meta.color = k; await save(); };
  const rtl = lang == "ar" ? -1 : 1; // in RTL the row runs right to left
  const d = dialog(h("h3", {}, name), h("div", { class: "menu" },
    withOpen && h("button", { class: "b", id: "open", onclick: () => { d.close(); openSheet(name); } }, t("Открыть")),
    h("button", { class: "b", id: "rename", onclick: () => { d.close(); renameDialog(name); } }, t("Переименовать")),
    h("div", { class: "colors", role: "group", "aria-label": t("Цвет") },
      Object.entries(COLORS).map(([k, v], n) => h("button", { class: "cdot" + (meta.color == k ? " on" : ""), type: "button", "data-color": k, "aria-label": t("Цвет {0}", n + 1), style: `--c:${v}`, onclick: setColor(k) })),
      h("button", { class: "b none" + (meta.color ? "" : " on"), type: "button", id: "nocolor", onclick: setColor(null) }, t("Без цвета"))),
    h("div", { class: "pair" },
      h("button", { class: "b", id: "move-left", disabled: !row[i - rtl], onclick: mv(-rtl) }, t("Переместить влево")),
      h("button", { class: "b", id: "move-right", disabled: !row[i + rtl], onclick: mv(rtl) }, t("Переместить вправо"))),
    h("button", { class: "b danger", id: "delete", disabled: last, onclick: () => { d.close(); deleteDialog(name); } }, t("Удалить")),
    last && h("p", {}, t("Последний лист удалить нельзя")),
    h("div", { class: "acts" }, h("button", { class: "b", onclick: () => d.close() }, t("Отмена")))));
}
function renameDialog(from) {
  const inp = h("input", { type: "text", name: "name", value: from, "aria-label": t("Название"), autocomplete: "off", required: true }), err = h("div", { class: "err" });
  const d = dialog(h("h3", {}, t("Переименовать")), h("form", { method: "dialog", onsubmit: async e => {
    e.preventDefault();
    const to = cleanName(inp.value);
    if (!to || to == from) return d.close();
    if (sheetNames().some(n => n != from && n.toLowerCase() == to.toLowerCase())) { err.textContent = t("Лист с таким именем уже есть"); return; }
    d.close();
    await renameSheet(from, to);
    if (cur) location.replace("#/s/" + encodeURIComponent(to)); else render();
  } }, inp, err, h("div", { class: "acts" }, h("button", { class: "b", type: "button", onclick: () => d.close() }, t("Отмена")), h("button", { class: "b main" }, t("Сохранить")))));
  inp.select();
}
function deleteDialog(name) {
  const d = dialog(h("h3", {}, t("Удалить лист «{0}»?", name)), h("p", { class: "note" }, t("Лист будет удалён и из Google Диска.")),
    h("div", { class: "acts" }, h("button", { class: "b", onclick: () => d.close() }, t("Отмена")),
      h("button", { class: "b main danger-fill", id: "delete-yes", onclick: async () => { d.close(); await deleteSheet(name); if (cur) location.hash = "#/"; else render(); } }, t("Удалить"))));
}
async function renameSheet(from, to) {
  await flush(); // pending edits go to the old file first
  const body = text(from + ".md");
  await put(to + ".md", body);
  files.delete(from + ".md"); await db.delFile(from + ".md");
  for (const r of layout.rows) for (const s of r.sheets) if (s.name == from) s.name = to;
  await putLayout(); schedSync();
}
async function deleteSheet(name) {
  if (sheetNames().length <= 1) return; // the last sheet stays
  await flush(); pending = null;
  files.delete(name + ".md"); await db.delFile(name + ".md");
  for (const r of layout.rows) r.sheets = r.sheets.filter(s => s.name != name);
  layout.rows = layout.rows.filter(r => r.sheets.length);
  await putLayout(); schedSync();
}
function themeDialog() {
  const T = window.lumiTheme, list = [["system", t("Как в системе"), ["#16161e", "#7aa2f7", "#f4f5fa", "#3d6bd6"]], ...Object.entries(T.THEMES).map(([id, th]) => [id, th.name, [th.c[0], th.c[2], th.c[7], th.c[4], th.c[14]]])];
  const btns = list.map(([id, name, cols]) => h("button", { class: "b opt", type: "button", "data-theme": id, onclick: () => { T.set(id); mark(); } },
    h("span", { class: "sw" }, cols.map(c => h("i", { style: `background:${c}` }))), h("span", { class: "nm" }, name), h("span", { class: "tick" }, "✓")));
  const mark = () => btns.forEach(b => { const on = b.dataset.theme == T.get(); b.classList.toggle("on", on); b.setAttribute("aria-pressed", String(on)); });
  mark();
  const d = dialog(h("h3", {}, t("Тема")), h("div", { class: "menu themes" }, btns), h("div", { class: "acts" }, h("button", { class: "b main", id: "theme-done", onclick: () => d.close() }, t("Готово"))));
}
function menuDialog() {
  const d = dialog(h("h3", {}, t("Меню")), h("div", { class: "menu" },
    auth.signedIn()
      ? [h("button", { class: "b", id: "sync-now", onclick: () => { d.close(); doSync(); } }, t("Синхронизировать")),
         h("button", { class: "b danger", id: "logout", onclick: async () => { await auth.logout(); d.close(); boot(); } }, t("Выйти из Google"))]
      : h("button", { class: "b main", onclick: auth.login }, t("Войти через Google")),
    h("button", { class: "b", id: "theme", onclick: () => { d.close(); themeDialog(); } }, t("Тема")),
    h("p", {}, t("Заметки остаются на этом телефоне и в вашем Google Диске.")),
    h("div", { class: "acts" }, h("button", { class: "b", onclick: () => d.close() }, t("Отмена")))));
}

// ---------- routing ----------
function route() { // home, search or login
  if (!auth.signedIn() && !files.size) loginScreen(); else if (location.hash == "#/search") searchScreen(); else homeScreen();
  paintStrip();
}
function open() {
  const m = /^#\/s\/(.+)$/.exec(location.hash);
  const name = m && decodeURIComponent(m[1]), meta = name && layout.rows.flatMap(r => r.sheets).find(s => s.name == name);
  flush();
  if (!meta) { cur = null; if (m) location.hash = "#/"; return route(); }
  const body = text(name + ".md");
  const add = addOnOpen; addOnOpen = false;
  cur = { name, mode: meta.mode, edit: meta.mode == "doc" ? false : null, ...(meta.mode == "doc" ? { text: body } : { items: parse(body) }) };
  sheetScreen(); paintStrip();
  if (add) document.querySelector(".comp input")?.focus();
}

async function boot() {
  if (auth.takeRedirect()) status = "";
  await load();
  open();
}

{
  addEventListener("hashchange", open);
  await boot();
  doSync();
  setInterval(doSync, 5 * 60000);
  if ("serviceWorker" in navigator) {
    const had = !!navigator.serviceWorker.controller;
    navigator.serviceWorker.register("sw.js").catch(() => {});
    navigator.serviceWorker.addEventListener("controllerchange", () => had && !cur?.edit && location.reload());
  }
}

import {
  SHIFT_LABEL, AFPS, dayNum, dayStr, weekday, todayStr, daysInMonth, makeContext, shiftOf, plannedShift,
  isHoliday, periodSummary, periodRange, shiftPeriod, periodLabel, PERIODS, fmtDay, monthName, dowShort, clp,
  monthlyDeductions, grossByDay, scheduleGaps, ruleIssues, breaksRest, heldShift, reorgImpact,
  parseWeek, spanHours, fmtHours, weekOf, hoursOf, weekSummary, payBasis, plannedHours, hourValue,
} from "./calc.js";
import { startTour, tourActive } from "./tour.js";
import { initTooltips, hideTooltip } from "./tooltip.js";
import { COMUNAS_SII } from "./comunas-sii.js";

// ---------- Utilidades ----------
const app = document.getElementById("app");
const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

class ApiError extends Error { constructor(status, msg, payload = {}) { super(msg); this.status = status; this.payload = payload; } }

async function api(method, path, data) {
  const res = await fetch(path, {
    method,
    headers: data ? { "content-type": "application/json" } : {},
    body: data ? JSON.stringify(data) : undefined,
    credentials: "same-origin",
  });
  let payload = {};
  try { payload = await res.json(); } catch { /* sin cuerpo */ }
  if (!res.ok) {
    if (res.status === 401 && state.data) { state.data = null; render(); }
    throw new ApiError(res.status, payload.error || "No se pudo completar la acción. Revisa tu conexión.", payload);
  }
  return payload;
}

let toastTimer;
function toast(msg, isError = false) {
  const t = document.getElementById("toast");
  t.textContent = msg;
  t.className = isError ? "err" : "";
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (t.hidden = true), 3200);
}

function formData(form) {
  const out = {};
  for (const el of form.elements) {
    if (!el.name) continue;
    if (el.type === "checkbox") out[el.name] = el.checked;
    else if (el.type === "radio") { if (el.checked) out[el.name] = el.value; }
    else out[el.name] = el.value;
  }
  return out;
}

async function submitting(form, fn) {
  const btn = form.querySelector('[type="submit"]');
  const err = form.querySelector(".error");
  if (err) err.textContent = "";
  if (btn) btn.disabled = true;
  try { await fn(); }
  catch (e) { if (err) err.textContent = e.message; else toast(e.message, true); }
  finally { if (btn) btn.disabled = false; }
}

// ---------- Estado ----------
const TODAY = () => dayNum(todayStr());
const state = {
  data: null,
  view: "resumen",
  personId: null,
  period: { type: "mes", anchor: TODAY() },
  cal: { mode: "mio", anchor: TODAY(), scroll: null, toToday: false },
  payFilter: "",
  ajTab: "cuenta",
  installPrompt: null,
};

window.addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); state.installPrompt = e; });

async function loadData() {
  state.data = await api("GET", "/api/bootstrap");
  const d = state.data;
  d.ctx = makeContext(d.settings, d.overrides, d.team);
  d.byId = new Map(d.team.map((u) => [u.id, u]));
  d.byId.set(d.me.id, { ...d.byId.get(d.me.id), ...d.me });
  if (!state.personId || !d.byId.has(state.personId)) {
    // Un admin que no hace turnos parte viendo al primer integrante de la rotación
    const first = d.me.role === "admin" && !d.me.in_rotation && d.team.find((u) => u.active && u.in_rotation);
    state.personId = first ? first.id : d.me.id;
  }
}

const isAdmin = () => state.data?.me.role === "admin";
const initials = (name) => String(name || "").trim().split(/\s+/).slice(0, 2).map((w) => w[0] || "").join("").toUpperCase() || "?";
const person = () => (isAdmin() ? state.data.byId.get(state.personId) : state.data.byId.get(state.data.me.id));
const paymentsOf = (uid) => state.data.payments.filter((p) => p.user_id === uid);

function balanceToday(u) {
  const start = u.start_date ? dayNum(u.start_date) : TODAY();
  const earned = start <= TODAY() ? periodSummary(u, start, TODAY(), state.data.ctx).net : 0;
  const paid = paymentsOf(u.id).filter((p) => dayNum(p.pay_date) <= TODAY()).reduce((a, p) => a + p.amount, 0);
  return { earned, paid, pending: earned - paid };
}

// ---------- Íconos ----------
const ICON = {
  resumen: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 3v18h18"/><path d="M7 15l4-4 3 3 5-6"/></svg>',
  calendario: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="17" rx="2"/><path d="M3 9h18M8 2v4M16 2v4"/></svg>',
  pagos: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="6" width="20" height="13" rx="2"/><circle cx="12" cy="12.5" r="2.5"/><path d="M6 10v5M18 10v5"/></svg>',
  equipo: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="9" cy="8" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0"/><path d="M16 4.5a3.5 3.5 0 0 1 0 7M18.5 20a6.5 6.5 0 0 0-3-5.5"/></svg>',
  ajustes: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12M20 18h0"/><circle cx="16" cy="6" r="2"/><circle cx="10" cy="12" r="2"/><circle cx="18" cy="18" r="2"/></svg>',
  prev: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M15 18l-6-6 6-6"/></svg>',
  next: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 18l6-6-6-6"/></svg>',
  up: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 15l-6-6-6 6"/></svg>',
  down: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 9l6 6 6-6"/></svg>',
  edit: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/></svg>',
  help: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M9.1 9a3 3 0 0 1 5.8 1c0 2-3 2.7-3 4.5"/><circle cx="12" cy="18.2" r=".6" fill="currentColor"/></svg>',
  close: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M18 6L6 18M6 6l12 12"/></svg>',
};

// ---------- Render raíz ----------
async function boot() {
  try {
    try { await loadData(); } catch (e) { if (!(e instanceof ApiError && e.status === 401)) throw e; }
  } catch (e) {
    app.innerHTML = `<div class="auth"><div class="auth-card"><h2>No se pudo conectar</h2><p class="muted">${esc(e.message)}</p><button class="btn primary" onclick="location.reload()">Reintentar</button></div></div>`;
    return;
  }
  const h = location.hash.slice(1);
  if (h) state.view = h;
  render();
}

window.addEventListener("hashchange", () => {
  // Hay una versión nueva publicada: cambiar de sección es buen momento para cargarla.
  if (updateReady && !document.querySelector("dialog[open]")) { location.reload(); return; }
  const h = location.hash.slice(1) || "resumen";
  if (h !== state.view) { state.view = h; followToday(); render(); }
});

// Si la app quedó abierta de un día para otro, la marca de «hoy» y el mes a la vista avanzan solos.
let lastToday = TODAY();
function followToday() {
  const now = TODAY();
  if (now === lastToday) return false;
  if (dayStr(state.cal.anchor).slice(0, 7) === dayStr(lastToday).slice(0, 7)) state.cal.anchor = now;
  state.cal.toToday = true;
  lastToday = now;
  return true;
}
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState !== "visible" || document.querySelector("dialog[open]") || tourActive()) return;
  if (followToday() && state.data && state.view === "calendario") render();
});

function render() {
  if (!state.data) return state.view === "nuevo-equipo" ? renderSignup() : renderLogin();
  if (state.data.me.must_change_pw) return renderForcedPassword();
  renderShell();
}

const BRAND = (sub) => `
  <div class="brand"><img src="/icons/simbolo.png" alt="Nevalia">
    <div><div class="brand-name">Nevalia Turnos</div>
    <div class="brand-sub">${esc(sub)}</div></div></div>`;

// ---------- Ingreso ----------
function renderLogin() {
  app.innerHTML = `
  <div class="auth"><form class="auth-card form" id="login" autocomplete="on">
    ${BRAND("Calendario de 4to turno y pagos")}
    <h1>Ingresar</h1>
    <label class="field"><span>Usuario</span><input type="text" id="login-user" name="username" autocomplete="username" autocapitalize="none" required></label>
    <label class="field"><span>Contraseña</span><input type="password" id="login-pass" name="password" autocomplete="current-password" required></label>
    <p class="error" role="alert"></p>
    <button class="btn primary block" type="submit">Ingresar</button>
    <p class="muted small">¿Olvidaste tu contraseña? Pídele a un administrador de tu equipo que la restablezca.</p>
    <div class="auth-alt">¿Aún no tienes cuenta? <a href="#nuevo-equipo">Crear una cuenta</a></div>
  </form></div>`;
  const f = $("#login");
  f.addEventListener("submit", (e) => {
    e.preventDefault();
    submitting(f, async () => { await api("POST", "/api/login", formData(f)); await loadData(); state.view = "resumen"; location.hash = "resumen"; render(); });
  });
  $("#login-user").focus();
}

function renderSignup() {
  app.innerHTML = `
  <div class="auth"><form class="auth-card form" id="setup">
    ${BRAND("Calendario de turnos y pagos")}
    <h1>Crea tu cuenta</h1>
    <div class="field"><span>¿Cómo la vas a usar?</span>
      <div class="choice" role="radiogroup" aria-label="Cómo la vas a usar">
        <label><input type="radio" name="kind" value="personal" checked><b>Sólo para mí</b><span>Llevo mis turnos, lo que gano y lo que me pagan</span></label>
        <label><input type="radio" name="kind" value="equipo"><b>Para un equipo</b><span>Organizo los turnos y pagos de varias personas</span></label>
      </div></div>
    <p class="muted small" data-kind="equipo" hidden>Quedarás como administrador: agregas a los integrantes, defines los valores y registras los pagos. Después puedes nombrar a otros administradores.</p>
    <label class="field" data-kind="equipo" hidden><span>Nombre del equipo</span><input type="text" id="setup-team" name="team_name" placeholder="Ej: Urgencias Clínica Norte"></label>
    <label class="field"><span>Tu nombre</span><input type="text" id="setup-name" name="name" required></label>
    <label class="field"><span>Usuario</span><input type="text" id="setup-user" name="username" autocapitalize="none" required pattern="[a-zA-Z0-9._-]{3,40}"><small>Letras, números, punto o guion. Ej: jperez</small></label>
    <label class="field"><span>Contraseña</span><input type="password" id="setup-pass" name="password" autocomplete="new-password" minlength="8" required><small>Mínimo 8 caracteres.</small></label>
    <div class="field" data-kind="personal"><span>¿Cómo trabajas?</span>
      <div class="choice" role="radiogroup" aria-label="Cómo trabajas">
        <label><input type="radio" name="work" value="turnos" checked><b>Turnos rotativos</b><span>4to turno: día, noche y libres</span></label>
        <label><input type="radio" name="work" value="oficina"><b>Horario de oficina</b><span>Los mismos días y horas cada semana</span></label>
      </div><small>Lo puedes cambiar después en Ajustes.</small></div>
    <label class="check" data-kind="equipo" hidden><input type="checkbox" id="setup-rot" name="in_rotation"> Yo también hago turnos</label>
    <p class="error" role="alert"></p>
    <button class="btn primary block" type="submit" id="setup-go">Crear cuenta y entrar</button>
    <div class="auth-alt">¿Ya tienes cuenta? <a href="#">Ingresar</a></div>
  </form></div>`;
  const f = $("#setup");
  const sync = () => {
    const kind = formData(f).kind;
    $$("[data-kind]", f).forEach((el) => (el.hidden = el.dataset.kind !== kind));
    $("#setup-team").required = kind === "equipo";
    $("#setup-go").textContent = kind === "equipo" ? "Crear equipo y entrar" : "Crear cuenta y entrar";
  };
  $$('[name="kind"]', f).forEach((r) => (r.onchange = sync));
  sync();
  f.addEventListener("submit", (e) => {
    e.preventDefault();
    submitting(f, async () => {
      const data = formData(f);
      await api("POST", "/api/signup", data);
      await loadData();
      state.view = data.kind === "equipo" ? "equipo" : "resumen";
      location.hash = state.view; render();
    });
  });
  $("#setup-name").focus();
}

function renderForcedPassword() {
  app.innerHTML = `
  <div class="auth"><form class="auth-card form" id="force-pw">
    ${BRAND("Hola, " + state.data.me.name)}
    <h1>Crea tu contraseña</h1>
    <p class="muted small">Estás usando una contraseña temporal. Elige una nueva para continuar.</p>
    <label class="field"><span>Contraseña temporal</span><input type="password" id="fp-cur" name="current" autocomplete="current-password" required></label>
    <label class="field"><span>Nueva contraseña</span><input type="password" id="fp-new" name="next" autocomplete="new-password" minlength="8" required><small>Mínimo 8 caracteres.</small></label>
    <p class="error" role="alert"></p>
    <button class="btn primary block" type="submit">Guardar y continuar</button>
    <button class="btn ghost block" type="button" id="fp-out">Salir</button>
  </form></div>`;
  const f = $("#force-pw");
  f.addEventListener("submit", (e) => {
    e.preventDefault();
    submitting(f, async () => { await api("POST", "/api/me/password", formData(f)); await loadData(); toast("Contraseña actualizada"); render(); });
  });
  $("#fp-out").onclick = logout;
}

async function logout() {
  try { await api("POST", "/api/logout"); } catch { /* igual salimos */ }
  state.data = null; render();
}

// ---------- Shell ----------
function renderShell() {
  hideTooltip();
  // Posición del calendario del equipo si ya estaba a la vista (ver placeTeamGrid)
  const grid = $(".team-grid")?.parentElement;
  state.cal.scroll = grid && !state.cal.toToday ? grid.scrollLeft : null;
  state.cal.toToday = false;
  const admin = isAdmin();
  const solo = personal();
  const tabs = [["resumen", "Resumen"], ["calendario", "Calendario"], ["pagos", "Pagos"]];
  if (admin && !solo) tabs.push(["equipo", "Equipo"]);
  tabs.push(["ajustes", "Ajustes"]);
  if (!tabs.some(([k]) => k === state.view)) state.view = "resumen";

  app.innerHTML = `
  <div class="shell">
    <header class="topbar">
      <a class="brand" href="#resumen" style="text-decoration:none;color:inherit"><img src="/icons/simbolo.png" alt="">
        <div><div class="brand-name">Nevalia Turnos</div><div class="brand-sub">${solo ? "Uso personal" : esc(state.data.settings.team_name)}</div></div></a>
      <div class="who">
        <div class="who-text"><b>${esc(state.data.me.name)}</b><span>${solo ? "Uso personal" : admin ? "Administrador" : "Integrante"}</span></div>
        <button type="button" class="help-btn" id="help" aria-label="Ver el tutorial" data-tip="Ver tutorial">${ICON.help}</button>
        <span class="avatar" aria-hidden="true">${esc(initials(state.data.me.name))}</span>
        <button class="btn sm ghost" id="logout">Salir</button></div>
    </header>
    <nav class="nav" aria-label="Secciones">
      ${tabs.map(([k, label]) => `<a href="#${k}" ${k === state.view ? 'aria-current="page"' : ""}>${ICON[k]}<span>${label}</span></a>`).join("")}
      <div class="nav-foot">Una herramienta de Nevalia</div>
    </nav>
    <main class="content" id="view"></main>
  </div>`;
  $("#logout").onclick = logout;
  $("#help").onclick = () => runTour();
  const view = $("#view");
  ({ resumen: viewResumen, calendario: viewCalendario, pagos: viewPagos, equipo: viewEquipo, ajustes: viewAjustes })[state.view](view);
  if (!tourActive() && !tourSeen()) setTimeout(() => { if (state.data && !tourActive() && !tourSeen()) runTour(); }, 400);
}

// ---------- Tutorial ----------
// Se guarda en la cuenta: aparece solo una vez por persona, en cualquier dispositivo. Después, sólo si la persona lo pide.
function tourSeen() { return !!Number(state.data?.me.tour_seen); }
function markTourSeen() {
  if (!state.data || tourSeen()) return;
  state.data.me.tour_seen = 1;
  api("POST", "/api/me/tour").catch(() => { if (state.data) state.data.me.tour_seen = 0; });
}

function tourSteps() {
  const admin = isAdmin();
  const off = office();
  const me = state.data.me;
  const name = me.name.split(" ")[0];
  const S = (view, target, title, text, extra = {}) => ({ view, target, title, text, ...extra });
  if (personal()) return [
    S(null, null, `Hola, ${name}. Te damos la bienvenida a Nevalia Turnos`,
      "En un minuto te mostramos cómo llevar tus turnos, cuánto ganas y lo que te pagan. Puedes omitirlo cuando quieras y volver a verlo con el botón de ayuda."),
    S("ajustes", "#my-rates", "Primero, lo que ganas",
      off ? "Ingresa tu valor por hora o tu sueldo mensual. Con eso la app calcula cuánto ganas cada mes y cuánto te deben."
          : "Ingresa cuánto te pagan por turno de día y de noche. Con eso la app calcula cuánto ganas cada mes y cuánto te deben.",
      { prepare: () => { state.ajTab = "cuenta"; } }),
    S("ajustes", ".subtabs", "Tu calendario y tus descuentos",
      off ? "En Calendario defines tus días y horas de trabajo. En Remuneraciones, la retención y los recargos; en Feriados, los días libres."
          : "En Calendario defines tu secuencia de turnos (por ejemplo, día, noche y dos libres) y desde qué día parte. En Remuneraciones, la retención y los recargos.",
      { prepare: () => { state.ajTab = "cuenta"; } }),
    S("resumen", ".nav", "Las secciones de la app",
      "Desde esta barra te mueves entre Resumen, Calendario, Pagos y Ajustes. En el teléfono está abajo; en el computador, a la izquierda.", { fixed: true }),
    S("resumen", ".stats", "Tus números",
      "Bruto ganado, líquido estimado después de descuentos, lo que te pagaron en el período y lo que te deben a hoy."),
    S("calendario", ".month", "Tu calendario",
      off ? "Cada día muestra tus horas. Toca un día para cambiarlo: horas distintas, un día libre, vacaciones o un permiso."
          : "D es turno de día, N de noche y L libre. Toca un día para cambiarlo: un reemplazo, un cambio con un compañero o un permiso."),
    S("calendario", "#absence", "Vacaciones y licencias",
      "Registra de una vez varios días de vacaciones, permisos o licencias médicas."),
    S("pagos", "#pay-new", "Lo que te pagan",
      "Anota cada pago que recibes. La app compara con lo que ganaste y te muestra cuánto te deben."),
    S(null, "#help", "Listo, ya conoces lo principal",
      "Cuando quieras repasar, toca este botón o ve a Ajustes → Mi cuenta → Ver tutorial.", { fixed: true }),
  ];
  const steps = [
    S(null, null, `Hola, ${name}. Te damos la bienvenida a Nevalia Turnos`,
      admin ? "En un minuto te mostramos lo principal: el calendario, cuánto gana cada persona, cómo registrar pagos y cómo armar tu equipo. Puedes omitirlo cuando quieras y volver a verlo con el botón de ayuda."
            : "En un minuto te mostramos lo principal: tu calendario, cuánto ganas y lo que te han pagado. Puedes omitirlo cuando quieras y volver a verlo con el botón de ayuda."),
    S("resumen", ".nav", "Las secciones de la app",
      "Desde esta barra te mueves entre Resumen, Calendario, Pagos" + (admin ? ", Equipo" : "") + " y Ajustes. En el teléfono está abajo; en el computador, a la izquierda.", { fixed: true }),
    S("resumen", ".period-bar", "Elige el período",
      "Revisa un mes, una quincena o una semana. Con las flechas avanzas o retrocedes, y con «Hoy» vuelves al período actual."),
    S("resumen", ".stats", admin ? "Los números de cada persona" : "Tus números",
      (off ? (admin ? "Bruto según horas o sueldo, " : "Bruto según tus horas o tu sueldo, ") : (admin ? "Bruto según los turnos hechos, " : "Bruto según tus turnos, ")) + "líquido estimado después de descuentos, lo pagado en el período y lo que queda por pagar a hoy."
      + (admin ? " Con «Ver a» eliges de qué integrante ver el resumen." : "")),
    S("calendario", ".month", admin ? "El calendario de cada persona" : "Tu calendario",
      off ? "Cada día muestra las horas que te tocan según el horario semanal. Un punto naranjo marca un día con cambios: horas distintas, vacaciones o permisos."
          : "D es turno de día, N de noche y L libre. Un punto naranjo marca un cambio de turno; los feriados aparecen en rojo.",
      { prepare: () => { state.cal.mode = "mio"; } }),
    S("calendario", ".team-grid", "Todo el equipo, día a día",
      admin ? (off ? "Toca una casilla para cambiar las horas de alguien ese día, marcar un día libre o un permiso sin goce."
                   : "Toca una casilla para cambiar el turno de alguien ese día: reemplazos, cambios entre compañeros o permisos.")
            : (off ? "Mira quién trabaja cada día y en qué horario." : "Mira quién está de turno cada día del mes."),
      { prepare: () => { state.cal.mode = "equipo"; } }),
  ];
  if (admin) steps.push(S("calendario", "#absence", "Ausencias de varios días",
    "Registra vacaciones, permisos o licencias médicas de una vez, indicando desde y hasta qué fecha.",
    { prepare: () => { state.cal.mode = "equipo"; } }));
  steps.push(S("calendario", "#print-team", "Calendario en PDF",
    "Descarga el calendario del mes para imprimirlo o compartirlo por WhatsApp o correo.",
    { prepare: () => { state.cal.mode = "equipo"; } }));
  steps.push(admin
    ? S("pagos", "#pay-new", "Registra los pagos",
        "Anota cada pago con su monto líquido y fecha. La app lleva el saldo de cada persona: cuánto ganó y cuánto falta por pagarle.")
    : S("pagos", ".stats", "Tus pagos",
        "Aquí ves los pagos que te han registrado, lo que has ganado a la fecha y cuánto queda por pagarte."));
  if (admin) {
    steps.push(S("equipo", "#add-member", "Arma tu equipo",
      "Crea la cuenta de cada integrante con una contraseña temporal y su forma de pago. Puedes nombrar a varios administradores."));
    steps.push(S("equipo", "#view > .panel", off ? "El horario del equipo" : "Las reglas del calendario",
      off ? "Resumen del horario semanal y las horas de cada persona. Cada integrante puede tener un horario propio."
          : "Cómo se reparten los turnos entre las personas de la rotación. Las reglas se cambian en Ajustes.",
      { mobileTarget: "#view > .panel .panel-head" }));
    steps.push(S("ajustes", ".subtabs", "Ajustes del equipo",
      "Configura el tipo de calendario (turnos rotativos u horario de oficina), las remuneraciones, los feriados y tu propia cuenta.",
      { prepare: () => { state.ajTab = "cuenta"; } }));
  } else {
    steps.push(S("ajustes", "#me-pay", "Tu forma de pago",
      "Indica si emites boleta de honorarios o tienes contrato, con tu AFP y salud, para que el líquido estimado sea exacto."));
  }
  steps.push(S(null, "#help", "Listo, ya conoces lo principal",
    "Cuando quieras repasar, toca este botón y el tutorial parte de nuevo.", { fixed: true }));
  return steps;
}

function runTour() {
  const startView = state.view;
  const startCal = state.cal.mode;
  const startTab = state.ajTab;
  startTour(tourSteps(), {
    go: (step) => {
      if (step.prepare) step.prepare();
      if (step.view) {
        state.view = step.view;
        if (location.hash.slice(1) !== step.view) history.replaceState(null, "", "#" + step.view);
        renderShell();
      }
    },
    onEnd: () => {
      markTourSeen();
      state.cal.mode = startCal; state.ajTab = startTab;
      state.view = startView;
      if (location.hash.slice(1) !== startView) history.replaceState(null, "", "#" + startView);
      renderShell();
      window.scrollTo(0, 0);
    },
  });
}

function personPicker(id) {
  if (!isAdmin() || personal()) return "";
  const opts = state.data.team.filter((u) => u.active || u.id === state.personId)
    .map((u) => `<option value="${u.id}" ${u.id === state.personId ? "selected" : ""}>${esc(u.name)}${u.id === state.data.me.id ? " (yo)" : ""}</option>`).join("");
  return `<label class="field" style="max-width:260px"><span>Ver a</span><select id="${id}">${opts}</select></label>`;
}

function bindPersonPicker(root, id) {
  const sel = $("#" + id, root);
  if (sel) sel.onchange = () => { state.personId = Number(sel.value); renderShell(); };
}

function periodBar() {
  const { type, anchor } = state.period;
  const [from, to] = periodRange(type, anchor);
  return `
  <div class="period-bar">
    <div class="seg" role="group" aria-label="Período">
      ${PERIODS.map(([k, l]) => `<button type="button" data-ptype="${k}" aria-pressed="${k === type}">${l}</button>`).join("")}
    </div>
    <div class="period-nav">
      <button class="btn icon" data-pnav="-1" aria-label="Período anterior">${ICON.prev}</button>
      <span class="label">${esc(periodLabel(type, from, to))}</span>
      <button class="btn icon" data-pnav="1" aria-label="Período siguiente">${ICON.next}</button>
      <button class="btn sm ghost" data-pnav="0">Hoy</button>
    </div>
  </div>`;
}

function bindPeriodBar(root) {
  $$("[data-ptype]", root).forEach((b) => (b.onclick = () => { state.period.type = b.dataset.ptype; renderShell(); }));
  $$("[data-pnav]", root).forEach((b) => (b.onclick = () => {
    const d = Number(b.dataset.pnav);
    state.period.anchor = d === 0 ? TODAY() : shiftPeriod(state.period.type, state.period.anchor, d);
    renderShell();
  }));
}

// ---------- Horario semanal (oficina) ----------
const office = () => state.data.ctx.mode === "semanal";
// Uso personal: una sola persona lleva sus turnos y pagos; se esconde todo lo del equipo.
const personal = () => state.data?.settings.team_kind === "personal";

function rateLabel(u) {
  const b = payBasis(u, state.data.ctx);
  if (b === "hora") return `${clp(u.rate_hour)} por hora`;
  if (b === "mensual") return `Sueldo ${clp(u.salary)} mensual`;
  return `Turno día ${clp(u.rate_day)} · noche ${clp(u.rate_night)}`;
}
function hasRate(u) {
  const b = payBasis(u, state.data.ctx);
  return b === "hora" ? !!Number(u.rate_hour) : b === "mensual" ? !!Number(u.salary) : !!(Number(u.rate_day) || Number(u.rate_night));
}
// Lo trabajado en pocas palabras: "11 día · 9 noche" o "20 días · 160 h"
const workLabel = (g) => office()
  ? `${g.countWork} día${g.countWork === 1 ? "" : "s"} · ${fmtHours(g.hours)} h`
  : `${g.countD} día · ${g.countN} noche`;
// Lo que va en una celda del calendario: D, N, L o las horas de ese día
function cellText(u, n, shift) {
  const ctx = state.data.ctx;
  if (shift === "T") return fmtHours(hoursOf(u, n, ctx));
  if (shift === "L" && ctx.mode === "semanal" && Number(ctx.overrides.get(`${u.id}|${dayStr(n)}`)?.unpaid)) return "SG";
  if (shift === "L" && ctx.mode !== "semanal") {
    const o = ctx.overrides.get(`${u.id}|${dayStr(n)}`);
    if (o && Number(o.hold) && Number(o.hours) > 0) return `${fmtHours(Number(o.hours))}h`;
  }
  return shift || "";
}
const legendHTML = () => office()
  ? '<span><i class="chip T">8</i>Horas de trabajo</span><span><i class="chip L">L</i>Libre</span><span><i class="chip L">SG</i>Sin goce</span>'
  : '<span><i class="chip D">D</i>Día</span><span><i class="chip N">N</i>Noche</span><span><i class="chip L">L</i>Libre</span>';

const DAY_NAMES = ["Lunes", "Martes", "Miércoles", "Jueves", "Viernes", "Sábado", "Domingo"];
function weekEditor(week) {
  return `<div class="week-ed">${DAY_NAMES.map((d, i) => {
    const on = !!week[i];
    const [a, b] = (week[i] || "09:00-18:00").split("-");
    return `<div class="wk-row ${on ? "" : "off"}">
      <label class="switch"><input type="checkbox" data-on ${on ? "checked" : ""}><span>${d}</span></label>
      <div class="wk-times"><input type="time" data-a value="${a}" aria-label="${d}: entrada"><span class="muted">a</span><input type="time" data-b value="${b}" aria-label="${d}: salida"></div>
      <span class="wk-h"></span></div>`;
  }).join("")}<div class="wk-total"></div></div>`;
}
const readWeek = (box) => $$(".wk-row", box).map((r) => ($("[data-on]", r).checked ? `${$("[data-a]", r).value}-${$("[data-b]", r).value}` : ""));
function bindWeekEditor(box, breakMin, onChange) {
  const upd = () => {
    let total = 0;
    $$(".wk-row", box).forEach((r) => {
      const on = $("[data-on]", r).checked;
      r.classList.toggle("off", !on);
      $$('input[type="time"]', r).forEach((x) => (x.disabled = !on));
      const h = on ? spanHours(`${$("[data-a]", r).value}-${$("[data-b]", r).value}`, breakMin()) : 0;
      total += h;
      $(".wk-h", r).textContent = on ? `${fmtHours(h)} h` : "Libre";
    });
    $(".wk-total", box).textContent = `${fmtHours(total)} horas a la semana`;
    onChange?.(readWeek(box));
  };
  box.addEventListener("input", upd);
  box.addEventListener("change", upd);
  upd();
  return upd;
}

function hoursLabel() {
  const s = state.data.settings;
  if (office()) {
    const ctx = state.data.ctx;
    return weekSummary(ctx.week) + (ctx.breakMin ? ` · colación ${ctx.breakMin} min` : "");
  }
  const [h, m] = String(s.day_start || "08:00").split(":").map(Number);
  const len = Number(s.shift_hours) || 12;
  const fmt = (x) => `${String(((x % 24) + 24) % 24).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
  return `Día ${fmt(h)}–${fmt(h + len)} · Noche ${fmt(h + len)}–${fmt(h + 2 * len)}`;
}

const payTypeLabel = (u) => u.pay_type === "contrato" ? `Contrato (${u.contract_kind === "indefinido" ? "indefinido" : "plazo fijo"})` : "Boleta de honorarios";

// ---------- Resumen ----------
function viewResumen(root) {
  const u = person();
  const ctx = state.data.ctx;
  const [from, to] = periodRange(state.period.type, state.period.anchor);
  const s = periodSummary(u, from, to, ctx);
  const paidInPeriod = paymentsOf(u.id).filter((p) => { const n = dayNum(p.pay_date); return n >= from && n <= to; }).reduce((a, p) => a + p.amount, 0);
  const bal = balanceToday(u);
  const isMe = u.id === state.data.me.id;
  const noRates = !hasRate(u);
  const basis = payBasis(u, ctx);

  const dedLines = u.pay_type === "contrato"
    ? [["AFP " + esc(u.afp_name) + ` (${u.afp_pct}%)`, s.deductions.afp], [`Salud (${u.health_pct}%)`, s.deductions.salud],
       ["Seguro de cesantía (0,6%)", s.deductions.cesantia], ["Impuesto único", s.deductions.impuesto]]
    : [[`Retención honorarios (${state.data.settings.retencion_pct}%)`, s.deductions.retencion]];

  const t0 = TODAY();
  const upcoming = Array.from({ length: 14 }, (_, i) => t0 + i).map((n) => {
    const { shift, override } = shiftOf(u, n, ctx);
    return `<div class="u ${n === t0 ? "today" : ""}"><span>${n === t0 ? "Hoy" : esc(dowShort(weekday(n)))}</span><b>${esc(fmtDay(n))}</b>
      <span class="chip ${shift || "none"}" data-tip="${shift ? SHIFT_LABEL[shift] : "Sin turno"}${override ? " (cambio)" : ""}${override?.note ? " · " + esc(override.note) : ""}">${cellText(u, n, shift) || "·"}${shift === "T" ? " h" : ""}</span>${isHoliday(n, ctx) ? '<span class="tag warn">Feriado</span>' : ""}</div>`;
  }).join("");

  root.innerHTML = `
    <div class="page-head">
      <div><h1>${isMe ? "Mi resumen" : esc(u.name)}</h1><p>${esc(payTypeLabel(u))} · ${esc(rateLabel(u))}</p></div>
      ${personPicker("res-person")}
    </div>
    ${noRates ? `<div class="notice warn">${personal() ? `Aún no ingresas ${office() ? "tu valor por hora o tu sueldo" : "el valor de tus turnos"}. Hazlo en <a href="#ajustes">Ajustes → Mi cuenta</a> para ver cuánto ganas.` : isAdmin() ? `Esta persona aún no tiene ${office() ? "valor por hora ni sueldo" : "valor de turno"}. Asígnalo en Equipo.` : `Aún no tienes ${office() ? "valor por hora ni sueldo" : "valor de turno"} asignado. Pídeselo a un administrador.`}</div>` : ""}
    ${periodBar()}
    <div class="stats">
      <div class="stat"><span class="label">Bruto del período</span><span class="value">${clp(s.gross)}</span><span class="hint">${workLabel(s)}${s.countHoliday ? ` · ${s.countHoliday} feriado` : ""}</span></div>
      <div class="stat primary"><span class="label">Líquido estimado</span><span class="value">${clp(s.net)}</span><span class="hint">${u.pay_type === "contrato" ? "Después de cotizaciones e impuesto" : "Después de la retención"}</span></div>
      <div class="stat"><span class="label">Pagado en el período</span><span class="value">${clp(paidInPeriod)}</span><span class="hint">${esc(periodLabel(state.period.type, from, to))}</span></div>
      <div class="stat ${bal.pending > 0 ? "owed" : "settled"}"><span class="label">${bal.pending >= 0 ? (personal() ? "Te deben a hoy" : "Por pagar a hoy") : (personal() ? "Te pagaron de más" : "Pagado de más")}</span><span class="value">${clp(Math.abs(bal.pending))}</span><span class="hint">Ganado ${clp(bal.earned)} · pagado ${clp(bal.paid)}</span></div>
    </div>
    <section class="panel">
      <div class="panel-head"><h2>Detalle del período</h2><div class="row">
        ${isMe && u.pay_type !== "contrato" && s.gross > 0 ? `<button class="btn sm" id="res-boleta">Emitir boleta</button>` : ""}
        ${isAdmin() ? `<button class="btn sm primary" id="res-pay">Registrar pago</button>` : ""}</div></div>
      <div class="lines">
        ${basis === "hora" ? `<div><span>${fmtHours(s.hours - s.extraHours)} horas × ${clp(u.rate_hour)} (${s.countWork} días)</span><span>${clp(s.gross - s.extraAmount)}</span></div>
          ${s.extraHours ? `<div><span>Horas extra: ${fmtHours(s.extraHours)} h con recargo de ${esc(ctx.overtimePct)} %</span><span>${clp(s.extraAmount)}</span></div>` : ""}`
          : basis === "mensual" ? `<div><span>Sueldo de ${clp(u.salary)}, proporcional a los días del período (${s.countWork} días trabajados, ${fmtHours(s.hours)} h)</span><span>${clp(s.gross - s.extraAmount + s.unpaidAmount)}</span></div>
          ${s.unpaidDays ? `<div><span>Permiso sin goce: ${s.unpaidDays} día(s)</span><span class="neg">−${clp(s.unpaidAmount)}</span></div>` : ""}
          ${s.extraHours ? `<div><span>Horas extra: ${fmtHours(s.extraHours)} h × ${clp(hourValue(u, ctx))} valor hora, con recargo de ${esc(ctx.overtimePct)} %</span><span>${clp(s.extraAmount)}</span></div>` : ""}`
          : `<div><span>Turnos de día × ${s.countD}</span><span>${clp(s.days.filter((d) => d.shift === "D" && !d.partial).reduce((a, d) => a + d.amount, 0))}</span></div>
        <div><span>Turnos de noche × ${s.countN}</span><span>${clp(s.days.filter((d) => d.shift === "N" && !d.partial).reduce((a, d) => a + d.amount, 0))}</span></div>
        ${s.countPartial ? `<div><span>Turnos incompletos: ${fmtHours(s.partialHours)} h en ${s.countPartial} turno(s), en proporción al valor del turno</span><span>${clp(s.partialAmount)}</span></div>` : ""}`}
        ${s.countHoliday && basis !== "mensual" ? `<div class="muted small"><span>Incluye recargo de ${state.data.settings.holiday_pct}% en ${s.countHoliday} feriado(s)</span><span></span></div>` : ""}
        <div class="total"><span>Bruto</span><span>${clp(s.gross)}</span></div>
        ${dedLines.map(([l, v]) => `<div><span>${l}</span><span class="${v ? "neg" : "muted"}">${v ? "−" : ""}${clp(v)}</span></div>`).join("")}
        <div class="total"><span>Líquido estimado</span><span>${clp(s.net)}</span></div>
      </div>
      <p class="muted small">${u.pay_type === "contrato"
        ? "Las cotizaciones y el impuesto único se calculan sobre el mes completo y se prorratean al período. Es una estimación: la liquidación oficial puede variar por topes, bonos o descuentos."
        : "La boleta de honorarios retiene el " + esc(state.data.settings.retencion_pct) + "% del bruto, que se recupera en la Operación Renta según tu situación."}</p>
    </section>
    <section class="panel">
      <div class="panel-head"><h2>Próximos 14 días</h2>
        <div class="legend">${legendHTML()}</div></div>
      <div class="upcoming">${upcoming}</div>
    </section>
    ${isAdmin() && !personal() ? teamTable(from, to) : ""}`;

  bindPersonPicker(root, "res-person");
  bindPeriodBar(root);
  const pb = $("#res-pay", root);
  if (pb) pb.onclick = () => openPaymentDialog(u.id, Math.max(0, bal.pending));
  const bb = $("#res-boleta", root);
  if (bb) bb.onclick = () => openBoletaDialog({ from, to, monto: Math.round(s.gross), glosa: glosaDelPeriodo(s, from, to) });
  $$("[data-pay-user]", root).forEach((b) => (b.onclick = () => {
    const uu = state.data.byId.get(Number(b.dataset.payUser));
    openPaymentDialog(uu.id, Math.max(0, balanceToday(uu).pending));
  }));
  $$("[data-see-user]", root).forEach((b) => (b.onclick = () => { state.personId = Number(b.dataset.seeUser); renderShell(); window.scrollTo(0, 0); }));
}

function teamTable(from, to) {
  const ctx = state.data.ctx;
  const rows = state.data.team.filter((u) => u.active).map((u) => {
    const s = periodSummary(u, from, to, ctx);
    const bal = balanceToday(u);
    return { u, s, bal };
  });
  const tot = rows.reduce((a, r) => ({ g: a.g + r.s.gross, n: a.n + r.s.net, p: a.p + r.bal.pending }), { g: 0, n: 0, p: 0 });
  return `
  <section class="panel">
    <div class="panel-head"><h2>Todo el equipo</h2><span class="muted small">${esc(periodLabel(state.period.type, from, to))}</span></div>
    <div class="scroll-x"><table>
      <thead><tr><th>Persona</th><th class="num">${office() ? "Días" : "Día"}</th><th class="num">${office() ? "Horas" : "Noche"}</th><th class="num">Bruto</th><th class="num">Líquido</th><th class="num">Por pagar hoy</th><th></th></tr></thead>
      <tbody>${rows.map(({ u, s, bal }) => `<tr>
        <td><button class="btn ghost sm" data-see-user="${u.id}">${esc(u.name)}</button> <span class="tag ${u.pay_type === "contrato" ? "" : "warn"}">${u.pay_type === "contrato" ? "Contrato" : "Honorarios"}</span></td>
        <td class="num">${office() ? s.countWork : s.countD}</td><td class="num">${office() ? fmtHours(s.hours) : s.countN}</td>
        <td class="num">${clp(s.gross)}</td><td class="num">${clp(s.net)}</td>
        <td class="num" style="color:${bal.pending > 0 ? "var(--warn)" : "var(--good)"}">${clp(bal.pending)}</td>
        <td><button class="btn sm" data-pay-user="${u.id}">Pagar</button></td></tr>`).join("")}</tbody>
      <tfoot><tr><td>Total</td><td></td><td></td><td class="num">${clp(tot.g)}</td><td class="num">${clp(tot.n)}</td><td class="num">${clp(tot.p)}</td><td></td></tr></tfoot>
    </table></div>
  </section>`;
}

// ---------- Calendario ----------
function viewCalendario(root) {
  const ctx = state.data.ctx;
  const a = dayStr(state.cal.anchor);
  const y = Number(a.slice(0, 4)), m = Number(a.slice(5, 7));
  const first = dayNum(`${a.slice(0, 7)}-01`);
  const last = first + daysInMonth(y, m) - 1;
  const t0 = TODAY();
  const solo = personal();
  if (solo) state.cal.mode = "mio";
  const mode = state.cal.mode;
  const editable = isAdmin();

  let body;
  if (mode === "mio") {
    const u = person();
    const cells = [];
    for (let i = 0; i < weekday(first); i++) cells.push('<div class="cell blank"></div>');
    for (let n = first; n <= last; n++) {
      const { shift, override } = shiftOf(u, n, ctx);
      const hol = isHoliday(n, ctx);
      cells.push(`<div class="cell ${shift || ""} ${n === t0 ? "today" : ""} ${hol ? "hol" : ""}" ${editable ? `data-ov="${u.id}|${n}" role="button" tabindex="0"` : ""} data-tip="${esc(fmtDay(n, { dow: true }))}${shift ? " · " + (shift === "T" ? `${cellText(u, n, shift)} h` : SHIFT_LABEL[shift]) : ""}${hol ? " · feriado" : ""}${override ? (override.note ? " · " + esc(override.note) : " · cambio") : ""}">
        <span class="num">${Number(dayStr(n).slice(8))}</span><span class="sh">${shift === "T" ? `${cellText(u, n, shift)} h` : shift ? SHIFT_LABEL[shift] : ""}</span>${override ? `<span class="ov" aria-label="${office() ? "Cambio de horario" : "Cambio de turno"}"></span>` : ""}</div>`);
    }
    const g = grossByDay(u, first, last, ctx);
    body = `
      <section class="panel">
        <div class="panel-head"><div><h2>${esc(u.id === state.data.me.id ? "Mi calendario" : u.name)}</h2>
          <span class="muted small">${workLabel(g)} · bruto ${clp(g.gross)}</span></div>
          ${solo ? `<div class="row"><button type="button" class="btn sm" id="absence">Registrar ausencia</button>
            <button type="button" class="btn sm primary" id="print-team">Descargar PDF</button></div>` : ""}</div>
        ${editable ? `<p class="small muted cal-hint">${office() ? "Toca un día para cambiar tus horas, marcar un día libre o un permiso." : "Toca un día para cambiar el turno: reemplazos, cambios o permisos."}</p>` : ""}
        <div class="month">${[0, 1, 2, 3, 4, 5, 6].map((i) => `<div class="dow">${dowShort(i)}</div>`).join("")}${cells.join("")}</div>
        <div class="legend">${legendHTML()}<span><i class="chip none" style="color:var(--danger)">12</i>Feriado</span><span><i class="ov" style="position:static;display:inline-block;width:8px;height:8px;border-radius:50%;background:var(--warn)"></i>Cambio de turno</span></div>
      </section>`;
  } else {
    body = teamCalendar(first, last);
  }

  root.innerHTML = `
    <div class="page-head">
      <div><h1>Calendario</h1><p>${esc(hoursLabel())}${ctx.mode === "patron" ? ` · patrón ${esc(state.data.settings.pattern)}` : ""}</p></div>
      ${mode === "mio" ? personPicker("cal-person") : ""}
    </div>
    <div class="period-bar">
      ${solo ? "<div></div>" : `<div class="seg" role="group" aria-label="Vista">
        <button type="button" data-cmode="mio" aria-pressed="${mode === "mio"}">${isAdmin() ? "Por persona" : "Mi calendario"}</button>
        <button type="button" data-cmode="equipo" aria-pressed="${mode === "equipo"}">Equipo</button>
      </div>`}
      <div class="period-nav">
        <button class="btn icon" data-cnav="-1" aria-label="Mes anterior">${ICON.prev}</button>
        <span class="label">${esc(monthName(m))} ${y}</span>
        <button class="btn icon" data-cnav="1" aria-label="Mes siguiente">${ICON.next}</button>
        <button class="btn sm ghost" data-cnav="0">Hoy</button>
      </div>
    </div>
    ${body}`;

  if (mode === "equipo") placeTeamGrid(root);
  bindPersonPicker(root, "cal-person");
  $$("[data-cmode]", root).forEach((b) => (b.onclick = () => { state.cal.mode = b.dataset.cmode; renderShell(); }));
  const pt = $("#print-team", root);
  if (pt) pt.onclick = () => printTeamCalendar(first, last);
  const ab = $("#absence", root);
  if (ab) ab.onclick = () => openAbsenceDialog();
  $$("[data-cnav]", root).forEach((b) => (b.onclick = () => {
    const d = Number(b.dataset.cnav);
    state.cal.anchor = d === 0 ? TODAY() : d > 0 ? last + 1 : first - 1;
    state.cal.toToday = true;
    renderShell();
  }));
  if (isAdmin()) $$("[data-ov]", root).forEach((b) => {
    const open = () => { const [uid, n] = b.dataset.ov.split("|").map(Number); openOverrideDialog(uid, n); };
    b.onclick = open;
    if (b.tagName !== "BUTTON") b.onkeydown = (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); open(); } };
  });
}

// Al abrir el calendario del equipo, deja a la vista la columna de hoy. Si sólo se vuelve a dibujar
// (por ejemplo, tras guardar un cambio de turno), respeta el lugar donde estaba la persona.
function placeTeamGrid(root) {
  const box = $(".team-grid", root)?.parentElement;
  if (!box) return;
  const today = $("thead th.today", box);
  if (state.cal.scroll !== null) box.scrollLeft = state.cal.scroll;
  else if (today) {
    const names = $("thead th.name", box).offsetWidth; // columna fija: tapa el borde izquierdo
    box.scrollLeft = today.offsetLeft - names - (box.clientWidth - names - today.offsetWidth) / 2;
  }
}

function teamCalendar(first, last) {
  const ctx = state.data.ctx;
  const t0 = TODAY();
  const admin = isAdmin();
  const people = state.data.team.filter((u) => u.active && (u.in_rotation || state.data.overrides.some((o) => o.user_id === u.id && dayNum(o.day) >= first && dayNum(o.day) <= last)));
  if (!people.length) return `<section class="panel"><p class="empty">No hay personas en la rotación. ${admin ? "Agrégalas en Equipo." : ""}</p></section>`;
  const days = [];
  for (let n = first; n <= last; n++) days.push(n);
  const cover = days.map((n) => {
    let d = 0, nn = 0, hd = 0, hn = 0;
    for (const u of people) {
      const s = shiftOf(u, n, ctx).shift, h = heldShift(u, n, ctx);
      if (s === "D") d++; else if (s === "N") nn++;
      if (h === "D") hd++; else if (h === "N") hn++;
    }
    return { d, n: nn, hd, hn };
  });
  const auto = ctx.mode === "auto";
  const off = office();
  const needD = off ? 0 : auto ? ctx.daySlots : ctx.pattern.includes("D") ? 1 : 0;
  const needN = off ? 0 : auto ? ctx.nightSlots : ctx.pattern.includes("N") ? 1 : 0;
  const working = off ? days.map((n) => people.filter((u) => shiftOf(u, n, ctx).shift === "T").length) : [];
  // Sólo cuentan como hueco los días desde el inicio de la planificación
  const short = (n, have, need) => need > 0 && have < need && (!auto || n >= ctx.cycleStart);
  const stats = people.map((u) => ({ u, g: grossByDay(u, first, last, ctx) }));
  const hasGap = cover.some((c, i) => short(days[i], c.d + c.hd, needD) || short(days[i], c.n + c.hn, needN));
  const uncovered = (u, n) => {
    const h = heldShift(u, n, ctx);
    if (!h) return null;
    const c = cover[n - first];
    return (h === "D" ? c.d < needD : c.n < needN) ? h : null;
  };
  const heldCells = people.flatMap((u) => days.filter((n) => uncovered(u, n)).map((n) => `${u.name} el ${fmtDay(n)}`));
  const badCells = people.flatMap((u) => days.filter((n) => breaksRest(u, n, ctx)).map((n) => `${u.name} el ${fmtDay(n)}`));

  return `
  <section class="panel">
    <div class="panel-head"><h2>${off ? "Horario del equipo" : "Turnos del equipo"}</h2>
      <div class="row">${admin ? `<span class="muted small">${off ? "Toca una celda para registrar un permiso, vacaciones u otro horario" : "Toca una celda para registrar un cambio de turno"}</span>` : ""}
      ${admin ? '<button type="button" class="btn sm" id="absence">Registrar ausencia</button>' : ""}
      <button type="button" class="btn sm primary" id="print-team">Descargar PDF</button></div></div>
    <div class="scroll-x"><table class="team-grid ${admin ? "editable" : ""}">
      <thead><tr><th class="name">Persona</th>${days.map((n) => `<th class="${isHoliday(n, ctx) ? "hol" : ""} ${n === t0 ? "today" : ""}" ${n === t0 ? 'aria-current="date"' : ""}>${n === t0 ? '<span class="hoy">Hoy</span>' : ""}${esc(dowShort(weekday(n)).slice(0, 2))}<br>${Number(dayStr(n).slice(8))}</th>`).join("")}</tr></thead>
      <tbody>${people.map((u) => `<tr><td class="name" data-tip="${esc(u.name)}">${esc(u.name)}</td>${days.map((n) => {
        const { shift, override } = shiftOf(u, n, ctx);
        const bad = breaksRest(u, n, ctx);
        const held = uncovered(u, n);
        const heldTxt = held ? ` · turno de ${held === "D" ? "día" : "noche"} sin cubrir${Number(override.hours) > 0 ? `, estuvo ${fmtHours(Number(override.hours))} h` : ""}` : "";
        return `<td${n === t0 ? ' class="today"' : ""}><button type="button" class="${shift || "none"} ${override ? "ov" : ""} ${bad ? "bad" : ""} ${held ? "hold" : ""}" ${admin ? `data-ov="${u.id}|${n}"` : "tabindex='-1'"} aria-label="${esc(u.name)} ${esc(fmtDay(n))}: ${shift === "T" ? cellText(u, n, shift) + " horas" : shift ? SHIFT_LABEL[shift] : "sin turno"}${bad ? ", sin descanso después de noche" : ""}${heldTxt.replace(" ·", ",")}" data-tip="${esc(u.name)} · ${esc(fmtDay(n, { dow: true }))}: ${shift === "T" ? cellText(u, n, shift) + " h" : shift ? SHIFT_LABEL[shift] : "sin turno"}${bad ? " · sin descanso después de una noche" : ""}${heldTxt}${override?.note ? " · " + esc(override.note) : ""}">${cellText(u, n, shift) || "·"}</button></td>`;
      }).join("")}</tr>`).join("")}</tbody>
      <tfoot>
        ${off ? `<tr><td class="name">Trabajando</td>${working.map((c, i) => `<td class="${days[i] === t0 ? "today" : ""}">${c}</td>`).join("")}</tr>` : ""}
        ${needD ? `<tr><td class="name">En turno día</td>${cover.map((c, i) => `<td class="${short(days[i], c.d + c.hd, needD) ? "gap" : c.hd && c.d < needD ? "held" : ""} ${days[i] === t0 ? "today" : ""}" ${c.hd ? 'data-tip="Sin cubrir a propósito"' : ""}>${c.d}</td>`).join("")}</tr>` : ""}
        ${needN ? `<tr><td class="name">En turno noche</td>${cover.map((c, i) => `<td class="${short(days[i], c.n + c.hn, needN) ? "gap" : c.hn && c.n < needN ? "held" : ""} ${days[i] === t0 ? "today" : ""}" ${c.hn ? 'data-tip="Sin cubrir a propósito"' : ""}>${c.n}</td>`).join("")}</tr>` : ""}
      </tfoot>
    </table></div>
    ${badCells.length ? `<div class="notice warn">Turnos sin descanso después de una noche (borde rojo): ${esc(badCells.join(", "))}. ${admin ? "Tócalos para revisar quién más puede cubrir." : ""}</div>` : ""}
    ${heldCells.length ? `<div class="notice small">Turnos que se dejaron sin cubrir a propósito (borde punteado): ${esc(heldCells.join(", "))}. No se reparten entre los demás.</div>` : ""}
    ${hasGap ? `<div class="notice warn">Hay turnos sin cubrir (marcados en rojo). ${auto
      ? "Nadie más está disponible ese día sin romper el descanso después de la noche. Asigna el turno a mano tocando la celda o agrega a otra persona."
      : "Revisa el patrón o los cambios de turno."}</div>` : ""}
  </section>
  <section class="panel">
    <div class="panel-head"><h2>${off ? "Horas del mes" : "Reparto del mes"}</h2><span class="muted small">${off ? "Según el horario semanal y los cambios registrados" : auto ? "Turnos repartidos en partes iguales entre todos" : "Todos siguen el mismo patrón, desfasado en partes iguales"}</span></div>
    <div class="scroll-x"><table>
      ${off ? `<thead><tr><th>Persona</th><th>Horario</th><th class="num">Días trabajados</th><th class="num">Horas</th><th class="num">Extra</th><th class="num">Sin goce</th></tr></thead>
      <tbody>${stats.map(({ u, g }) => `<tr><td>${esc(u.name)}</td><td class="small">${u.week_hours ? esc(weekSummary(weekOf(u, ctx))) : '<span class="muted">El del equipo</span>'}</td><td class="num">${g.countWork}</td><td class="num"><b>${fmtHours(g.hours)}</b></td><td class="num">${g.extraHours ? fmtHours(g.extraHours) + " h" : "—"}</td><td class="num">${g.unpaidDays ? g.unpaidDays + " día(s)" : "—"}</td></tr>`).join("")}</tbody>`
      : `<thead><tr><th>Persona</th><th class="num">Días</th><th class="num">Noches</th><th class="num">Feriados</th><th class="num">Total turnos</th></tr></thead>
      <tbody>${stats.map(({ u, g }) => `<tr><td>${esc(u.name)}</td><td class="num">${g.countD}</td><td class="num">${g.countN}</td><td class="num">${g.countHoliday}</td><td class="num"><b>${g.countD + g.countN}</b></td></tr>`).join("")}</tbody>`}
    </table></div>
  </section>`;
}

// ---------- PDF / impresión del calendario de equipo ----------
// Arma una hoja A4 horizontal y abre el diálogo de impresión, donde se elige
// "Guardar como PDF" o una impresora. El nombre del archivo sale del título del documento.
function printTeamCalendar(first, last) {
  const ctx = state.data.ctx;
  const s = state.data.settings;
  const a = dayStr(first);
  const y = a.slice(0, 4), m = Number(a.slice(5, 7));
  const people = state.data.team.filter((u) => u.active && (u.in_rotation || state.data.overrides.some((o) => o.user_id === u.id && dayNum(o.day) >= first && dayNum(o.day) <= last)));
  const days = [];
  for (let n = first; n <= last; n++) days.push(n);
  const auto = ctx.mode === "auto";
  const off = office();
  const needD = off ? 0 : auto ? ctx.daySlots : 1, needN = off ? 0 : auto ? ctx.nightSlots : 1;
  let anyOverride = false;

  const rows = people.map((u) => {
    const g = grossByDay(u, first, last, ctx);
    const cells = days.map((n) => {
      const { shift, override } = shiftOf(u, n, ctx);
      if (override) anyOverride = true;
      const wk = weekday(n) >= 5 ? " wk" : "";
      return `<td class="c ${shift || "x"}${wk}">${cellText(u, n, shift)}${override ? "<i>*</i>" : ""}</td>`;
    }).join("");
    return off
      ? `<tr><th class="p-name">${esc(u.name)}</th>${cells}<td class="t">${g.countWork}</td><td class="t b" colspan="2">${fmtHours(g.hours)}</td></tr>`
      : `<tr><th class="p-name">${esc(u.name)}</th>${cells}<td class="t">${g.countD}</td><td class="t">${g.countN}</td><td class="t b">${g.countD + g.countN}</td></tr>`;
  }).join("");

  const cover = (kind, need) => days.map((n) => {
    const c = people.filter((u) => shiftOf(u, n, ctx).shift === kind).length;
    const held = people.filter((u) => heldShift(u, n, ctx) === kind).length;
    const gap = need > 0 && c + held < need && (!auto || n >= ctx.cycleStart);
    return `<td class="cv${gap ? " gap" : ""}">${c}</td>`;
  }).join("");

  const area = document.createElement("div");
  area.id = "print-area";
  area.innerHTML = `
    <header class="p-head">
      <div class="p-brand"><img src="/icons/simbolo.png" alt="Nevalia"><div><div class="p-app">Nevalia Turnos</div><div class="p-team">${esc(s.team_name)}</div></div></div>
      <div class="p-title"><h1>${off ? "Horario" : "Turnos"} de ${esc(monthName(m))} de ${y}</h1><p>${esc(hoursLabel())}</p></div>
    </header>
    <table class="p-grid">
      <thead><tr><th class="p-name">Persona</th>${days.map((n) => `<th class="${isHoliday(n, ctx) ? "hol" : ""}${weekday(n) >= 5 ? " wk" : ""}">${esc(dowShort(weekday(n)).slice(0, 2))}<b>${Number(dayStr(n).slice(8))}</b></th>`).join("")}
        ${off ? '<th class="t">Días</th><th class="t" colspan="2">Horas</th>' : '<th class="t">Días</th><th class="t">Noches</th><th class="t">Total</th>'}</tr></thead>
      <tbody>${rows || `<tr><td colspan="${days.length + 4}">No hay personas en el calendario.</td></tr>`}</tbody>
      <tfoot>
        ${off ? `<tr><th class="p-name">Trabajando</th>${days.map((n) => `<td class="cv">${people.filter((u) => shiftOf(u, n, ctx).shift === "T").length}</td>`).join("")}<td colspan="3"></td></tr>` : ""}
        ${needD ? `<tr><th class="p-name">En turno día</th>${cover("D", needD)}<td colspan="3"></td></tr>` : ""}
        ${needN ? `<tr><th class="p-name">En turno noche</th>${cover("N", needN)}<td colspan="3"></td></tr>` : ""}
      </tfoot>
    </table>
    <footer class="p-foot">
      <div class="p-legend">${off ? '<span><i class="sw T">8</i> Horas de trabajo</span>' : '<span><i class="sw D">D</i> Día</span><span><i class="sw N">N</i> Noche</span>'}<span><i class="sw L">L</i> Libre</span>
        <span><b class="hol">12</b> Feriado</span>${anyOverride ? `<span><b>*</b> ${off ? "Cambio de horario" : "Cambio de turno"}</span>` : ""}</div>
      <div>Generado el ${esc(fmtDay(TODAY(), { year: true }))} · ${esc(location.host)}</div>
    </footer>`;

  document.getElementById("print-area")?.remove();
  document.body.appendChild(area);
  const prevTitle = document.title;
  document.title = `${off ? "Horario" : "Turnos"} ${monthName(m)} ${y} - ${s.team_name}`;
  document.documentElement.classList.add("printing");
  const done = () => {
    document.documentElement.classList.remove("printing");
    document.title = prevTitle;
    area.remove();
    window.removeEventListener("afterprint", done);
  };
  window.addEventListener("afterprint", done);
  // Espera a que cargue el logo antes de abrir el diálogo
  const img = area.querySelector("img");
  const go = () => setTimeout(() => window.print(), 50);
  if (img.complete) go(); else { img.onload = go; img.onerror = go; }
}

// ---------- Pagos ----------
function viewPagos(root) {
  const admin = isAdmin();
  const solo = personal();
  const filter = admin && !solo ? state.payFilter : String(state.data.me.id);
  const list = state.data.payments.filter((p) => !filter || p.user_id === Number(filter));
  const total = list.reduce((a, p) => a + p.amount, 0);
  const subject = filter ? state.data.byId.get(Number(filter)) : null;
  const bal = subject ? balanceToday(subject) : null;
  const all = admin && !filter ? state.data.team.filter((u) => u.active).reduce((a, u) => a + balanceToday(u).pending, 0) : null;

  root.innerHTML = `
    <div class="page-head">
      <div><h1>Pagos</h1><p>${solo ? "Registra lo que te pagan y ve cuánto te deben" : admin ? "Registro de pagos realizados al equipo" : "Pagos que has recibido"}</p></div>
      ${solo ? '<button class="btn primary" id="pay-new">Registrar pago recibido</button>' : ""}
      ${admin && !solo ? `<div class="row"><label class="field" style="min-width:200px"><span>Filtrar</span><select id="pay-filter"><option value="">Todo el equipo</option>
        ${state.data.team.map((u) => `<option value="${u.id}" ${String(u.id) === filter ? "selected" : ""}>${esc(u.name)}</option>`).join("")}</select></label>
        <button class="btn primary" id="pay-new" style="align-self:end">Registrar pago</button></div>` : ""}
    </div>
    <div class="stats">
      <div class="stat"><span class="label">Total pagado</span><span class="value">${clp(total)}</span><span class="hint">${list.length} pago(s)</span></div>
      ${bal ? `<div class="stat"><span class="label">Ganado a hoy (líquido)</span><span class="value">${clp(bal.earned)}</span><span class="hint">Desde ${esc(fmtDay(dayNum(subject.start_date || todayStr()), { year: true }))}</span></div>
      <div class="stat ${bal.pending > 0 ? "owed" : "settled"}"><span class="label">${bal.pending >= 0 ? (solo ? "Te deben" : "Por pagar") : (solo ? "Te pagaron de más" : "Pagado de más")}</span><span class="value">${clp(Math.abs(bal.pending))}</span></div>` : ""}
      ${all !== null ? `<div class="stat owed"><span class="label">Por pagar al equipo</span><span class="value">${clp(all)}</span><span class="hint">Líquido ganado menos pagado, a hoy</span></div>` : ""}
    </div>
    ${boletasPanel()}
    <section class="panel">
      ${list.length ? `<div class="scroll-x"><table>
        <thead><tr><th>Fecha</th>${admin && !solo ? "<th>Persona</th>" : ""}<th>Nota</th><th class="num">Monto</th>${admin ? "<th></th>" : ""}</tr></thead>
        <tbody>${list.map((p) => `<tr><td>${esc(fmtDay(dayNum(p.pay_date), { year: true }))}</td>${admin && !solo ? `<td>${esc(state.data.byId.get(p.user_id)?.name || "—")}</td>` : ""}
          <td style="white-space:normal">${esc(p.note) || '<span class="muted">—</span>'}</td><td class="num">${clp(p.amount)}</td>
          ${admin ? `<td><button class="btn sm ghost danger" data-del-pay="${p.id}">Eliminar</button></td>` : ""}</tr>`).join("")}</tbody>
      </table></div>` : `<p class="empty">${solo ? "Aún no registras pagos. Usa «Registrar pago recibido» cada vez que te paguen." : admin ? "Aún no hay pagos registrados. Usa «Registrar pago» cuando le pagues a alguien." : "Todavía no hay pagos registrados a tu nombre."}</p>`}
    </section>`;

  bindBoletasPanel(root);
  if (admin) {
    const pf = $("#pay-filter", root);
    if (pf) pf.onchange = (e) => { state.payFilter = e.target.value; renderShell(); };
    $("#pay-new", root).onclick = () => {
      const uid = filter ? Number(filter) : state.data.team.find((u) => u.active)?.id;
      const uu = state.data.byId.get(uid);
      openPaymentDialog(uid, uu ? Math.max(0, balanceToday(uu).pending) : 0);
    };
    $$("[data-del-pay]", root).forEach((b) => (b.onclick = () => {
      const p = state.data.payments.find((x) => x.id === Number(b.dataset.delPay));
      confirmDialog("Eliminar pago", `Se eliminará el pago de ${clp(p.amount)}${solo ? "" : ` a ${state.data.byId.get(p.user_id)?.name || "—"}`} del ${fmtDay(dayNum(p.pay_date), { year: true })}. No se puede deshacer.`, "Eliminar", async () => {
        await api("DELETE", `/api/payments/${p.id}`); await loadData(); renderShell(); toast("Pago eliminado");
      });
    }));
  }
}

// ---------- Equipo (admin) ----------
function viewEquipo(root) {
  const ctx = state.data.ctx;
  const team = state.data.team;
  const rot = team.filter((u) => u.active && u.in_rotation);
  const rulesPanel = ctx.mode === "semanal" ? weeklyRulesPanel(rot) : ctx.mode === "auto" ? autoRulesPanel(rot) : patternRulesPanel(rot);

  root.innerHTML = `
    <div class="page-head">
      <div><h1>Equipo</h1><p>${rot.length} persona(s) en la rotación · ${team.length} cuenta(s) en total</p></div>
      <button class="btn primary" id="add-member">Agregar integrante</button>
    </div>
    ${rulesPanel}
    <section class="panel">
      <h2>Integrantes</h2>
      <p class="small muted">${ctx.mode === "semanal" ? "El orden de la lista es el orden en el calendario." : ctx.mode === "auto" ? "El orden de la lista define quién parte el primer día y quién tiene preferencia en un empate." : "El orden de la lista define quién parte primero en el ciclo."}</p>
      ${membersList(team, rot)}
    </section>`;
  bindEquipo(root, team);
}

function weeklyRulesPanel(rot) {
  const ctx = state.data.ctx;
  const from = TODAY(), to = from + 27;
  const weekTotal = ctx.week.reduce((a, r) => a + spanHours(r, ctx.breakMin), 0);
  const rows = rot.map((u) => ({ u, g: grossByDay(u, from, to, ctx) }));
  return `
    <section class="panel">
      <div class="panel-head"><h2>Horario semanal</h2><a class="btn sm" href="#ajustes">Cambiar horario</a></div>
      <div class="lines small">
        <div><span>Horario del equipo</span><span>${esc(weekSummary(ctx.week))}</span></div>
        <div><span>Horas a la semana</span><span>${fmtHours(weekTotal)} h</span></div>
        <div><span>Colación</span><span>${ctx.breakMin ? `${ctx.breakMin} min, no pagados, en jornadas de más de 5 horas` : "No se descuenta"}</span></div>
        <div><span>Horas extra</span><span>Recargo de ${esc(ctx.overtimePct)} % sobre las horas que pasan el horario del día</span></div>
      </div>
      <p class="small muted">Los feriados quedan libres. Quien tenga otro horario (media jornada, otros días) se configura en su ficha. En Calendario → Equipo: «Registrar ausencia» marca vacaciones, permisos o licencias de varios días, y tocar una celda cambia un día puntual.</p>
      ${!rot.length ? '<div class="notice">Agrega integrantes y márcalos como «Tiene horario» para armar el calendario.</div>'
        : `<div class="scroll-x"><table>
        <thead><tr><th>Próximas 4 semanas</th><th>Horario</th><th class="num">Días</th><th class="num">Horas</th><th class="num">Extra</th></tr></thead>
        <tbody>${rows.map(({ u, g }) => `<tr><td>${esc(u.name)}</td><td class="small">${u.week_hours ? esc(weekSummary(weekOf(u, ctx))) : '<span class="muted">El del equipo</span>'}</td><td class="num">${g.countWork}</td><td class="num">${fmtHours(g.hours)}</td><td class="num">${g.extraHours ? fmtHours(g.extraHours) : "—"}</td></tr>`).join("")}</tbody>
      </table></div>`}
    </section>`;
}

function autoRulesPanel(rot) {
  const ctx = state.data.ctx;
  const from = Math.max(TODAY(), ctx.cycleStart);
  const to = from + 27;
  const gaps = scheduleGaps(ctx, from, to);
  const rows = rot.map((u) => ({ u, g: grossByDay(u, from, to, ctx) }));
  const need = ctx.daySlots + ctx.nightSlots;
  const minPeople = need + ctx.nightSlots * ctx.restAfterNight;
  return `
    <section class="panel">
      <div class="panel-head"><h2>Reparto automático</h2><a class="btn sm" href="#ajustes">Cambiar reglas</a></div>
      <div class="lines small">
        <div><span>Cada día se cubre</span><span>${ctx.daySlots} de día y ${ctx.nightSlots} de noche</span></div>
        <div><span>Horario</span><span>${esc(hoursLabel())}</span></div>
        <div><span>Después de una noche</span><span>${ctx.restAfterNight} día(s) libre(s)</span></div>
        <div><span>Inicio de la planificación</span><span>${esc(fmtDay(ctx.cycleStart, { dow: true }))} ${dayStr(ctx.cycleStart).slice(0, 4)}</span></div>
      </div>
      <p class="small muted">Nadie hace dos turnos seguidos: quien hizo noche descansa al día siguiente, y nadie hace día y noche el mismo día. Los turnos se reparten en partes iguales: el día va a quien lleva menos turnos y la noche a quien lleva menos noches.</p>
      ${!rot.length ? '<div class="notice">Agrega integrantes y márcalos como «Hace turnos» para generar el calendario.</div>'
        : rot.length < minPeople ? `<div class="notice warn">Con ${rot.length} persona(s) no alcanza: con estas reglas se necesitan al menos ${minPeople}. Quedan ${gaps.length} día(s) con turnos sin cubrir en las próximas 4 semanas.</div>`
        : gaps.length ? `<div class="notice warn">Hay ${gaps.length} día(s) con turnos sin cubrir en las próximas 4 semanas, por cambios de turno. Revísalos en Calendario → Equipo.</div>`
        : `<div class="notice good">Cobertura completa en las próximas 4 semanas.</div>`}
      ${rot.length ? `<div class="scroll-x"><table>
        <thead><tr><th>Próximas 4 semanas</th><th class="num">Días</th><th class="num">Noches</th><th class="num">Libres</th></tr></thead>
        <tbody>${rows.map(({ u, g }) => `<tr><td>${esc(u.name)}</td><td class="num">${g.countD}</td><td class="num">${g.countN}</td><td class="num">${28 - g.countD - g.countN}</td></tr>`).join("")}</tbody>
      </table></div>` : ""}
    </section>`;
}

function patternRulesPanel(rot) {
  const ctx = state.data.ctx;
  const L = ctx.pattern.length;
  // Cobertura en un ciclo completo
  let minD = Infinity, maxD = 0, minN = Infinity, maxN = 0;
  const probe = rot.map((u) => ({ ...u, start_date: null }));
  for (let i = 0; i < L; i++) {
    const n = ctx.cycleStart + i;
    let d = 0, nn = 0;
    for (const u of probe) { const s = plannedShift(u, n, ctx); if (s === "D") d++; else if (s === "N") nn++; }
    minD = Math.min(minD, d); maxD = Math.max(maxD, d); minN = Math.min(minN, nn); maxN = Math.max(maxN, nn);
  }
  const range = (a, b) => (a === b ? `${a}` : `${a} a ${b}`);
  const needD = ctx.pattern.includes("D"), needN = ctx.pattern.includes("N");
  const gaps = rot.length && ((needD && minD === 0) || (needN && minN === 0));

  return `
    <section class="panel">
      <div class="panel-head"><h2>Patrón fijo</h2><a class="btn sm" href="#ajustes">Cambiar patrón</a></div>
      <div class="cycle" aria-label="Patrón del ciclo">${[...ctx.pattern].map((c) => `<span class="chip ${c}">${c}</span>`).join("")}</div>
      <p class="small muted">Ciclo de ${L} días. Cada integrante sigue el mismo patrón y parte desfasado en partes iguales del ciclo (cada ~${rot.length ? (L / rot.length).toFixed(1).replace(".0", "") : "–"} días), así todos hacen la misma cantidad de días, noches y libres. El orden de la lista define quién parte primero.</p>
      ${rot.length ? `<div class="notice ${gaps ? "warn" : "good"}">${gaps ? "Con " + rot.length + " persona(s) quedan días sin cobertura. " : "Cobertura completa. "}En cada día hay ${needD ? range(minD, maxD) + " persona(s) de día" : ""}${needD && needN ? " y " : ""}${needN ? range(minN, maxN) + " de noche" : ""}.</div>` : '<div class="notice">Agrega integrantes y márcalos como «Hace turnos» para generar el calendario.</div>'}
    </section>`;
}

function membersList(team, rot) {
  const showOffset = state.data.ctx.mode === "patron";
  return `
      ${team.length ? `<div class="members">${team.map((u, i) => `
        <div class="member ${u.active ? "" : "inactive"}">
          <span class="pos">${u.active && u.in_rotation ? rot.indexOf(u) + 1 : "–"}</span>
          <div class="info"><b>${esc(u.name)} ${u.role === "admin" ? '<span class="tag">Admin</span>' : ""} ${!u.active ? '<span class="tag warn">Inactivo</span>' : ""} ${u.active && !u.in_rotation ? `<span class="tag warn">${office() ? "Sin horario" : "Sin turnos"}</span>` : ""}${office() && u.week_hours ? ' <span class="tag">Horario propio</span>' : ""}</b>
            <span>@${esc(u.username)} · ${u.pay_type === "contrato" ? "Contrato" : "Honorarios"} · ${esc(rateLabel(u))}${showOffset && u.offset !== null && u.offset !== undefined ? ` · desfase ${u.offset}` : ""}</span></div>
          <div class="acts">
            <button class="btn icon ghost" data-move="${i}|-1" ${i === 0 ? "disabled" : ""} aria-label="Subir">${ICON.up}</button>
            <button class="btn icon ghost" data-move="${i}|1" ${i === team.length - 1 ? "disabled" : ""} aria-label="Bajar">${ICON.down}</button>
            <button class="btn icon" data-edit="${u.id}" aria-label="Editar ${esc(u.name)}">${ICON.edit}</button>
          </div>
        </div>`).join("")}</div>` : '<p class="empty">Aún no hay integrantes.</p>'}`;
}

function bindEquipo(root, team) {
  $("#add-member", root).onclick = () => openMemberDialog(null);
  $$("[data-edit]", root).forEach((b) => (b.onclick = () => openMemberDialog(state.data.byId.get(Number(b.dataset.edit)))));
  $$("[data-move]", root).forEach((b) => (b.onclick = async () => {
    const [i, d] = b.dataset.move.split("|").map(Number);
    const ids = team.map((u) => u.id);
    [ids[i], ids[i + d]] = [ids[i + d], ids[i]];
    try { await api("POST", "/api/users/order", { ids }); await loadData(); renderShell(); }
    catch (e) { toast(e.message, true); }
  }));
}

function payFieldsHTML(u, prefix) {
  const afpKnown = AFPS.some(([n]) => n === u.afp_name);
  return `
    <div class="field"><span>Forma de pago</span>
      <div class="choice">
        <label><input type="radio" name="pay_type" value="honorarios" ${u.pay_type !== "contrato" ? "checked" : ""}><b>Honorarios</b><span>Boleta; retención ${esc(state.data.settings.retencion_pct)}%</span></label>
        <label><input type="radio" name="pay_type" value="contrato" ${u.pay_type === "contrato" ? "checked" : ""}><b>Contrato</b><span>AFP, salud, cesantía e impuesto</span></label>
      </div></div>
    <div class="form-grid" data-contract ${u.pay_type === "contrato" ? "" : "hidden"}>
      <label class="field"><span>AFP</span><select id="${prefix}-afp" data-afp>
        ${AFPS.map(([n, c]) => `<option value="${n}" data-pct="${(10 + c).toFixed(2)}" ${n === u.afp_name ? "selected" : ""}>${n} (${(10 + c).toFixed(2).replace(".", ",")}%)</option>`).join("")}
        <option value="Otra" ${!afpKnown ? "selected" : ""}>Otra</option></select></label>
      <label class="field"><span>% AFP total</span><input type="number" id="${prefix}-afppct" name="afp_pct" step="0.01" min="0" max="40" value="${u.afp_pct ?? 10.58}"><small>10% + comisión</small></label>
      <label class="field"><span>% Salud</span><input type="number" id="${prefix}-health" name="health_pct" step="0.01" min="0" max="40" value="${u.health_pct ?? 7}"><small>Fonasa 7% o tu plan Isapre</small></label>
      <label class="field"><span>Tipo de contrato</span><select id="${prefix}-kind" name="contract_kind">
        <option value="indefinido" ${u.contract_kind !== "plazo_fijo" ? "selected" : ""}>Indefinido (cesantía 0,6%)</option>
        <option value="plazo_fijo" ${u.contract_kind === "plazo_fijo" ? "selected" : ""}>Plazo fijo / obra (sin descuento)</option></select></label>
      <input type="hidden" name="afp_name" value="${esc(u.afp_name || "Modelo")}">
    </div>`;
}

function bindPayFields(form) {
  const box = $("[data-contract]", form);
  $$('input[name="pay_type"]', form).forEach((r) => (r.onchange = () => { box.hidden = formData(form).pay_type !== "contrato"; }));
  const afp = $("[data-afp]", form);
  afp.onchange = () => {
    const o = afp.selectedOptions[0];
    form.elements.afp_name.value = afp.value;
    if (o.dataset.pct) form.elements.afp_pct.value = o.dataset.pct;
  };
}

function openMemberDialog(u) {
  const isNew = !u;
  const d = u || { name: "", username: "", role: "worker", in_rotation: 1, active: 1, start_date: todayStr(), rate_day: "", rate_night: "", pay_type: "honorarios", afp_name: "Modelo", afp_pct: 10.58, health_pct: 7, contract_kind: "indefinido" };
  const self = u && u.id === state.data.me.id;
  const off = office();
  const solo = personal() && self;
  const hideIf = (c) => (c ? "hidden" : "");
  const basis = d.pay_basis === "mensual" ? "mensual" : "hora";
  const dlg = openDialog(solo ? "Lo que ganas" : isNew ? "Agregar integrante" : "Editar integrante", `
    <form class="form" id="member-form">
      <div class="form-grid">
        <label class="field"><span>Nombre</span><input type="text" id="mf-name" name="name" value="${esc(d.name)}" required></label>
        <label class="field" ${hideIf(solo)}><span>Usuario para ingresar</span><input type="text" id="mf-user" name="username" value="${esc(d.username)}" ${isNew ? "required" : "disabled"} autocapitalize="none" pattern="[a-zA-Z0-9._-]{3,40}"></label>
        <label class="field" ${hideIf(solo)}><span>${isNew ? "Contraseña temporal" : "Nueva contraseña temporal"}</span><input type="text" id="mf-pass" name="password" ${isNew ? "required" : ""} minlength="8" autocomplete="off" placeholder="${isNew ? "" : "Dejar vacío para no cambiar"}"><small>La persona deberá cambiarla al entrar.</small></label>
        <label class="field"><span>${solo ? "Llevar la cuenta desde" : "Fecha de ingreso"}</span><input type="date" id="mf-start" name="start_date" value="${esc(d.start_date || todayStr())}"><small>${solo ? "Desde aquí se cuentan tus turnos y lo que te deben." : "Desde aquí se generan sus turnos y su saldo."}</small></label>
        ${off ? `
        <label class="field"><span>${solo ? "Te pagan" : "Se le paga"}</span><select id="mf-basis" name="pay_basis">
          <option value="hora">Por hora trabajada</option><option value="mensual" ${basis === "mensual" ? "selected" : ""}>Sueldo mensual fijo</option></select></label>
        <label class="field" data-basis="hora" ${basis === "mensual" ? "hidden" : ""}><span>Valor hora (bruto)</span><input type="number" id="mf-rh" name="rate_hour" min="0" step="1" value="${esc(d.rate_hour || "")}" placeholder="Ej: 9000"></label>
        <label class="field" data-basis="mensual" ${basis === "mensual" ? "" : "hidden"}><span>Sueldo mensual (bruto)</span><input type="number" id="mf-sal" name="salary" min="0" step="1" value="${esc(d.salary || "")}" placeholder="Ej: 1200000"><small>Se paga completo aunque tenga días libres; si entra a mitad de mes, proporcional.</small></label>
        <input type="hidden" name="rate_day" value="${esc(d.rate_day || 0)}"><input type="hidden" name="rate_night" value="${esc(d.rate_night || 0)}">`
        : `
        <label class="field"><span>Valor turno día (bruto)</span><input type="number" id="mf-rd" name="rate_day" min="0" step="1" value="${esc(d.rate_day)}" placeholder="Ej: 60000"></label>
        <label class="field"><span>Valor turno noche (bruto)</span><input type="number" id="mf-rn" name="rate_night" min="0" step="1" value="${esc(d.rate_night)}" placeholder="Ej: 70000"></label>
        <input type="hidden" name="pay_basis" value="${esc(d.pay_basis || "turno")}"><input type="hidden" name="rate_hour" value="${esc(d.rate_hour || 0)}"><input type="hidden" name="salary" value="${esc(d.salary || 0)}">`}
        <label class="field" ${hideIf(solo)}><span>Rol</span><select id="mf-role" name="role" ${self ? "disabled" : ""}><option value="worker">Integrante</option><option value="admin" ${d.role === "admin" ? "selected" : ""}>Administrador</option></select><small>${self ? "Otro administrador puede cambiar tu rol." : "Un administrador gestiona el equipo, los turnos y los pagos. Puede haber varios."}</small></label>
      </div>
      <div class="row" ${hideIf(solo)}>
        <label class="check"><input type="checkbox" id="mf-rot" name="in_rotation" ${d.in_rotation ? "checked" : ""}> ${off ? "Tiene horario" : "Hace turnos"}</label>
        ${isNew ? "" : `<label class="check"><input type="checkbox" id="mf-active" name="active" ${d.active ? "checked" : ""} ${self ? "disabled" : ""}> Cuenta activa</label>`}
      </div>
      ${off ? `<div class="field" ${hideIf(solo)}>
        <label class="check"><input type="checkbox" id="mf-ownweek" ${d.week_hours ? "checked" : ""}> Horario distinto al del equipo <span class="muted small">(${esc(weekSummary(state.data.ctx.week))})</span></label>
        <div id="mf-week" ${d.week_hours ? "" : "hidden"}>${weekEditor(parseWeek(d.week_hours, state.data.ctx.week))}</div>
      </div>` : ""}
      <input type="hidden" name="week_hours" value="${esc(d.week_hours || "")}">
      ${payFieldsHTML(d, "mf")}
      <p class="error" role="alert"></p>
      <div class="dlg-foot">
        ${!isNew && !self ? '<button type="button" class="btn ghost danger left" id="mf-del">Eliminar</button>' : ""}
        <button type="button" class="btn" data-close>Cancelar</button>
        <button type="submit" class="btn primary">${isNew ? "Agregar" : "Guardar"}</button>
      </div>
    </form>`);
  const f = $("#member-form", dlg);
  bindPayFields(f);
  if (off) {
    const sel = $("#mf-basis", dlg);
    sel.onchange = () => $$("[data-basis]", dlg).forEach((el) => (el.hidden = el.dataset.basis !== sel.value));
    const own = $("#mf-ownweek", dlg), box = $("#mf-week", dlg);
    bindWeekEditor($(".week-ed", box), () => state.data.ctx.breakMin);
    own.onchange = () => { box.hidden = !own.checked; };
  }
  f.addEventListener("submit", (e) => {
    e.preventDefault();
    submitting(f, async () => {
      const data = formData(f);
      if (self) { data.role = "admin"; data.active = true; }
      if (solo) data.in_rotation = true;
      if (off) {
        const w = $("#mf-ownweek", dlg).checked ? readWeek($("#mf-week", dlg)) : null;
        if (w && !w.some(Boolean)) throw new Error("El horario propio debe tener al menos un día de trabajo.");
        data.week_hours = w ? JSON.stringify(w) : "";
      }
      if (isNew) await api("POST", "/api/users", data);
      else await api("PUT", `/api/users/${u.id}`, data);
      await loadData(); dlg.close(); renderShell();
      toast(isNew ? `${data.name} fue agregado. Comparte su usuario y contraseña temporal.` : "Cambios guardados");
    });
  });
  const del = $("#mf-del", dlg);
  if (del) del.onclick = () => {
    dlg.close();
    confirmDialog("Eliminar integrante", `Se eliminará a ${u.name} junto con sus pagos registrados y cambios de turno. No se puede deshacer. Si sólo dejó de trabajar, mejor desmarca «Cuenta activa».`, "Eliminar", async () => {
      await api("DELETE", `/api/users/${u.id}`); await loadData(); renderShell(); toast("Integrante eliminado");
    });
  };
}

// ---------- Boletas de honorarios electrónicas ----------
// Se emiten en el SII por la vía del contribuyente, con la Clave Tributaria de la persona: viaja sólo
// en los dos pedidos de revisar y emitir, vive en este diálogo y se descarta al cerrarlo.
const REGIONES_SII = [[15, "Arica y Parinacota"], [1, "Tarapacá"], [2, "Antofagasta"], [3, "Atacama"], [4, "Coquimbo"], [5, "Valparaíso"],
  [13, "Metropolitana"], [6, "O'Higgins"], [7, "Maule"], [16, "Ñuble"], [8, "Biobío"], [9, "La Araucanía"], [14, "Los Ríos"], [10, "Los Lagos"],
  [11, "Aysén"], [12, "Magallanes"]];
const comunaPorCodigo = new Map(COMUNAS_SII.map(([c, r, n]) => [c, { codigo: c, region: r, nombre: n }]));
const comunaBonita = (n) => n.toLowerCase().replace(/(^|[\s'-])\S/g, (x) => x.toUpperCase());
const rutBonito = (r) => String(r || "").replace(/^(\d+)-/, (_, c) => `${Number(c).toLocaleString("es-CL")}-`);
const emiteBoletas = () => state.data.me.pay_type !== "contrato";

function glosaDelPeriodo(s, from, to) {
  const a = dayStr(from), b = dayStr(to);
  const mismoMes = a.slice(0, 7) === b.slice(0, 7) && a.endsWith("-01") && Number(b.slice(8)) === daysInMonth(Number(b.slice(0, 4)), Number(b.slice(5, 7)));
  const periodo = mismoMes ? `${monthName(Number(a.slice(5, 7)))} ${a.slice(0, 4)}` : `${fmtDay(from)} al ${fmtDay(to, { year: true })}`;
  const detalle = office() ? `${fmtHours(s.hours)} horas` : [s.countD ? `${s.countD} turno${s.countD === 1 ? "" : "s"} de día` : "", s.countN ? `${s.countN} de noche` : "", s.partialHours ? `${fmtHours(s.partialHours)} h` : ""].filter(Boolean).join(" y ");
  return `${office() ? "Servicios profesionales" : "Turnos"} ${periodo}${detalle ? ": " + detalle : ""}`.slice(0, 100);
}

function boletasPanel() {
  const list = state.data.boletas || [];
  if (!emiteBoletas() && !list.length) return "";
  return `<section class="panel">
    <div class="panel-head"><h2>Mis boletas de honorarios</h2>${emiteBoletas() ? '<button class="btn sm" id="bol-new">Emitir boleta</button>' : ""}</div>
    ${list.length ? `<div class="scroll-x"><table>
      <thead><tr><th>Folio</th><th>Fecha</th><th>Quién te pagó</th><th>Detalle</th><th class="num">Total</th><th></th></tr></thead>
      <tbody>${list.map((b) => `<tr><td><b>${b.folio}</b></td><td>${esc(fmtDay(dayNum(b.fecha_boleta), { year: true }))}</td>
        <td>${esc(b.receptor_nombre)}<br><span class="muted small">${esc(rutBonito(b.receptor_rut))}</span></td>
        <td style="white-space:normal">${esc(b.glosa)}</td><td class="num">${clp(b.monto)}<br><span class="muted small">${b.retiene === "receptor" ? `te pagan ${clp(b.monto - b.retencion)}` : "impuesto lo pagas tú"}</span></td>
        <td>${b.tiene_pdf ? `<a class="btn sm ghost" href="/api/boletas/${b.id}/pdf" target="_blank" rel="noopener">PDF</a>` : ""}</td></tr>`).join("")}</tbody>
    </table></div>` : `<p class="empty">Emite aquí tu boleta de honorarios electrónica: la app arma el monto y el detalle del período y la emite en el SII con tu Clave Tributaria, que no se guarda.</p>`}
  </section>`;
}

function bindBoletasPanel(root) {
  const b = $("#bol-new", root);
  if (!b) return;
  b.onclick = () => {
    const u = state.data.byId.get(state.data.me.id);
    const [from, to] = periodRange("mes", TODAY());
    const s = periodSummary(u, from, to, state.data.ctx);
    openBoletaDialog({ from, to, monto: Math.round(s.gross), glosa: glosaDelPeriodo(s, from, to) });
  };
}

function receptorFields(r = {}) {
  const comuna = comunaPorCodigo.get(Number(r.comuna));
  const region = comuna?.region ?? 13;
  const comunasDe = (reg) => COMUNAS_SII.filter(([, rr]) => rr === reg).sort((x, y) => x[2].localeCompare(y[2]))
    .map(([c, , n]) => `<option value="${c}" ${c === comuna?.codigo ? "selected" : ""}>${esc(comunaBonita(n))}</option>`).join("");
  return `<div class="form-grid">
      <label class="field"><span>RUT</span><input type="text" name="rut" value="${esc(r.rut || "")}" required placeholder="76.123.456-7" autocomplete="off"></label>
      <label class="field"><span>Nombre de la persona o empresa</span><input type="text" name="nombre" value="${esc(r.nombre || "")}" maxlength="50" required placeholder="Ej: Clínica Norte SpA o María Pérez"></label>
      <label class="field full"><span>Domicilio</span><input type="text" name="domicilio" value="${esc(r.domicilio || "")}" maxlength="100" required placeholder="Ej: Av. Providencia 1234"></label>
      <label class="field"><span>Región</span><select data-region>${REGIONES_SII.map(([n, l]) => `<option value="${n}" ${n === region ? "selected" : ""}>${esc(l)}</option>`).join("")}</select></label>
      <label class="field"><span>Comuna</span><select name="comuna" required>${comuna ? "" : '<option value="">Elige la comuna</option>'}${comunasDe(region)}</select></label>
    </div>
    <div class="field"><span>¿Cómo te pagan?</span>
      <div class="choice" role="radiogroup">
        <label><input type="radio" name="retiene" value="1" ${r.retiene === 0 ? "" : "checked"}><b>Me pagan con el impuesto ya descontado</b><span>Lo normal en clínicas, hospitales y empresas. Ellos pagan el impuesto por ti.</span></label>
        <label><input type="radio" name="retiene" value="0" ${r.retiene === 0 ? "checked" : ""}><b>Me pagan el total y yo pago el impuesto</b><span>Lo normal cuando te paga una persona, por ejemplo en atenciones a domicilio.</span></label>
      </div></div>`;
}
function bindReceptorFields(box) {
  const reg = $("[data-region]", box), com = $('[name="comuna"]', box);
  reg.onchange = () => {
    const r = Number(reg.value);
    com.innerHTML = '<option value="">Elige la comuna</option>' + COMUNAS_SII.filter(([, rr]) => rr === r).sort((x, y) => x[2].localeCompare(y[2]))
      .map(([c, , n]) => `<option value="${c}">${esc(comunaBonita(n))}</option>`).join("");
  };
}

function openBoletaDialog({ from, to, monto, glosa }) {
  const me = state.data.me;
  let clave = "";
  let paso = "datos";
  let revision = null;
  const dlg = openDialog("Emitir boleta de honorarios", `<ol class="steps" aria-label="Pasos">${[["datos", "Datos"], ["sii", "Acceso SII"], ["vista", "Vista previa"]]
      .map(([k, l], i) => `<li data-s="${k}"><i>${i + 1}</i><span>${l}</span></li>`).join("")}</ol><div id="bol-body"></div>`);
  dlg.classList.add("dlg-boleta");
  dlg.addEventListener("close", () => { clave = ""; });
  const body = $("#bol-body", dlg);
  const datos = { receptor_id: state.data.receptores?.[0]?.id ?? "", fecha: todayStr(), monto, glosa, desde: dayStr(from), hasta: dayStr(to) };
  const ORDEN = ["datos", "sii", "vista"];
  const setStep = (s) => {
    paso = s;
    $$("[data-s]", dlg).forEach((el) => {
      const i = ORDEN.indexOf(el.dataset.s), k = ORDEN.indexOf(s);
      el.classList.toggle("on", i === k); el.classList.toggle("done", i < k);
      if (i === k) el.setAttribute("aria-current", "step"); else el.removeAttribute("aria-current");
    });
  };
  const miles = (v) => (String(v).replace(/\D/g, "") ? Number(String(v).replace(/\D/g, "")).toLocaleString("es-CL") : "");

  const showDatos = () => {
    setStep("datos");
    const recs = state.data.receptores || [];
    const actual = recs.find((r) => String(r.id) === String(datos.receptor_id)) || recs[0];
    const com = actual ? comunaPorCodigo.get(Number(actual.comuna)) : null;
    body.innerHTML = `<form class="form" id="bol-datos">
      <div class="field"><span>Quién te paga</span>
        ${recs.length ? `<div class="rec-card">
            <div class="rec-pick">
              ${recs.length > 1 ? `<select name="receptor_id" aria-label="Receptor">${recs.map((r) => `<option value="${r.id}" ${r === actual ? "selected" : ""}>${esc(r.nombre)}</option>`).join("")}</select>`
                : `<input type="hidden" name="receptor_id" value="${actual.id}"><b>${esc(actual.nombre)}</b>`}
              <small>RUT ${esc(rutBonito(actual.rut))} · ${esc(actual.domicilio)}${com ? ", " + esc(comunaBonita(com.nombre)) : ""} · ${actual.retiene ? "te pagan con el impuesto descontado" : "te pagan el total"}</small>
            </div>
            <div class="rec-actions"><button type="button" class="btn sm ghost" id="rec-edit">Editar</button><button type="button" class="btn sm ghost" id="rec-new">+ Otro</button></div>
          </div>`
        : `<button type="button" class="rec-empty" id="rec-new"><b>+ Agregar quién te paga</b><span>La clínica, empresa o persona a la que le emites la boleta. Queda guardada para las próximas.</span></button>`}
      </div>
      <div class="form-grid">
        <label class="field"><span>Fecha de la boleta</span><input type="date" name="fecha" value="${esc(datos.fecha)}" required><small>Del mes en curso, como pide el SII.</small></label>
        <label class="field"><span>Monto total (bruto)</span><div class="input-money"><b>$</b><input type="text" inputmode="numeric" name="monto" value="${esc(miles(datos.monto))}" required autocomplete="off"></div><small>Calculado con tus turnos del período.</small></label>
      </div>
      <label class="field"><span>Detalle de la prestación</span><input type="text" name="glosa" maxlength="100" value="${esc(datos.glosa)}" required><small class="counter"><span id="glosa-n">${datos.glosa.length}</span>/100</small></label>
      <p class="error" role="alert"></p>
      <div class="dlg-foot"><button type="button" class="btn" data-close>Cancelar</button><button type="submit" class="btn primary" ${recs.length ? "" : "disabled"}>Continuar</button></div>
    </form>`;
    const f = $("#bol-datos", body);
    f.elements.glosa.oninput = () => { $("#glosa-n", f).textContent = f.elements.glosa.value.length; };
    f.elements.monto.oninput = (e) => { const el = e.target; el.value = miles(el.value); };
    const sel = f.elements.receptor_id;
    if (sel && sel.tagName === "SELECT") sel.onchange = () => { Object.assign(datos, formData(f)); showDatos(); };
    $("#rec-new", f).onclick = () => { Object.assign(datos, formData(f)); showReceptor(null); };
    const ed = $("#rec-edit", f);
    if (ed) ed.onclick = () => { Object.assign(datos, formData(f)); showReceptor(recs.find((r) => String(r.id) === f.elements.receptor_id.value)); };
    f.addEventListener("submit", (e) => {
      e.preventDefault();
      Object.assign(datos, formData(f));
      datos.monto = Number(String(datos.monto).replace(/\D/g, ""));
      if (!datos.monto) { $(".error", f).textContent = "Escribe el monto de la boleta."; return; }
      showClave();
    });
  };

  const showReceptor = (r) => {
    body.innerHTML = `<form class="form" id="bol-rec"><h3 style="margin:0">${r ? "Editar quién te paga" : "¿Quién te paga?"}</h3>${receptorFields(r || {})}
      <p class="error" role="alert"></p>
      <div class="dlg-foot">${r ? '<button type="button" class="btn ghost danger left" id="rec-del">Eliminar</button>' : ""}<button type="button" class="btn" id="rec-back">Volver</button><button type="submit" class="btn primary">Guardar</button></div></form>`;
    const f = $("#bol-rec", body);
    bindReceptorFields(f);
    $("#rec-back", f).onclick = showDatos;
    const del = $("#rec-del", f);
    if (del) del.onclick = async () => { await api("DELETE", `/api/receptores/${r.id}`); await loadData(); datos.receptor_id = state.data.receptores?.[0]?.id ?? ""; showDatos(); };
    f.addEventListener("submit", (e) => {
      e.preventDefault();
      submitting(f, async () => {
        const d = formData(f);
        d.retiene = d.retiene === "1";
        if (r) await api("PUT", `/api/receptores/${r.id}`, d);
        else { const res = await api("POST", "/api/receptores", d); datos.receptor_id = res.id; }
        await loadData(); showDatos();
      });
    });
  };

  const showClave = (aviso = "") => {
    setStep("sii");
    body.innerHTML = `<form class="form" id="bol-sii" autocomplete="off">
      <p class="small muted" style="margin:0">Para emitir entramos al SII con tu RUT y tu <b>Clave Tributaria</b> (no es la Clave Única). La usamos sólo para esta boleta y <b>no la guardamos</b>.</p>
      ${aviso ? `<div class="notice warn">${esc(aviso)}</div>` : ""}
      <div class="form-grid">
        <label class="field"><span>Tu RUT</span><input type="text" name="rut" value="${esc(me.rut || "")}" required placeholder="12.345.678-9" autocomplete="off"></label>
        <label class="field"><span>Clave Tributaria del SII</span><input type="password" name="clave" required autocomplete="off" value=""></label>
      </div>
      <p class="error" role="alert"></p>
      <div class="dlg-foot"><button type="button" class="btn" id="sii-back">Atrás</button><button type="submit" class="btn primary">Ver vista previa del SII</button></div>
    </form>`;
    const f = $("#bol-sii", body);
    $("#sii-back", f).onclick = showDatos;
    (me.rut ? f.elements.clave : f.elements.rut).focus();
    f.addEventListener("submit", (e) => {
      e.preventDefault();
      const btn = f.querySelector('[type="submit"]');
      btn.textContent = "Consultando al SII…";
      submitting(f, async () => {
        try {
          clave = f.elements.clave.value;
          me.rut = f.elements.rut.value;
          revision = await api("POST", "/api/boletas/revisar", { ...datos, rut: me.rut, clave });
          showVista();
        } finally { btn.textContent = "Ver vista previa del SII"; }
      });
    });
  };

  const showVista = () => {
    setStep("vista");
    const { emisor, borrador } = revision;
    const pctNum = Number(borrador.porcentaje) || Number(state.data.settings.retencion_pct) || 0;
    const pct = `${String(pctNum).replace(".", ",")} %`;
    const impuestoPropio = Math.round(borrador.total * pctNum / 100);
    body.innerHTML = `<div class="form">
      <div class="bol-preview">
        <div class="bol-emisor">
          <b>${esc(emisor.nombre)}</b><span class="muted small">RUT ${esc(emisor.rut)}</span>
          <div class="bol-giros"><span class="muted small">Giros que el SII imprime en la boleta</span><div>${esc(emisor.giros || "—")}</div></div>
          ${emisor.descripcion ? `<label class="check"><input type="checkbox" id="bol-desc" ${emisor.mostrarDescripcion ? "checked" : ""}> <span>Mostrar también la descripción de actividades: <b>${esc(emisor.descripcion)}</b></span></label>` : ""}
        </div>
        <div class="set-list">
          <div class="set-row"><div class="set-label"><b>Quién te paga</b><small>Como aparece en el SII</small></div><div class="set-ctl">${esc(borrador.receptor)}</div></div>
          <div class="set-row"><div class="set-label"><b>Fecha</b></div><div class="set-ctl">${esc(fmtDay(dayNum(datos.fecha), { year: true }))}</div></div>
          <div class="set-row"><div class="set-label"><b>Detalle</b></div><div class="set-ctl" style="white-space:normal">${esc(datos.glosa)}</div></div>
          <div class="set-row"><div class="set-label"><b>Total honorarios</b></div><div class="set-ctl"><b>${clp(borrador.total)}</b></div></div>
          ${borrador.retiene === "receptor" ? `<div class="set-row"><div class="set-label"><b>Impuesto (${pct})</b><small>Lo descuenta y lo paga quien te paga</small></div><div class="set-ctl">−${clp(borrador.retencion)}</div></div>
          <div class="set-row"><div class="set-label"><b>Te pagan</b></div><div class="set-ctl"><b>${clp(borrador.liquido)}</b></div></div>`
          : `<div class="set-row"><div class="set-label"><b>Te pagan</b><small>El total, sin descuento</small></div><div class="set-ctl"><b>${clp(borrador.total)}</b></div></div>
          <div class="set-row"><div class="set-label"><b>Impuesto que pagas tú (${pct})</b><small>Apártalo: se paga al SII al mes siguiente, en tu declaración mensual (Formulario 29)</small></div><div class="set-ctl">${clp(impuestoPropio)}</div></div>`}
        </div>
      </div>
      <div class="notice">Esta es la vista previa del propio SII. Al emitir, la boleta es un documento tributario válido; si te equivocas, se anula en sii.cl.</div>
      <p class="error" role="alert"></p>
      <div class="dlg-foot"><button type="button" class="btn" id="vista-back">Corregir datos</button><button type="button" class="btn primary" id="bol-go">Emitir boleta</button></div>
    </div>`;
    $("#vista-back", body).onclick = showDatos;
    const go = $("#bol-go", body);
    const emitir = async (repetir = false) => {
      go.disabled = true; go.textContent = "Emitiendo en el SII…";
      $(".error", body).textContent = "";
      try {
        const res = await api("POST", "/api/boletas/emitir", {
          ...datos, rut: me.rut, clave, repetir,
          mostrar_descripcion: $("#bol-desc", body)?.checked ?? false,
          esperado: { total: borrador.total, retencion: borrador.retencion, liquido: borrador.liquido },
        });
        clave = "";
        await loadData();
        showListo(res.boleta);
        if (state.view === "pagos" || state.view === "resumen") renderShell();
      } catch (e) {
        go.disabled = false; go.textContent = "Emitir boleta";
        if (e.status === 409 && /ya emitiste/.test(e.message)) {
          $(".error", body).innerHTML = `${esc(e.message)} <button type="button" class="btn sm" id="bol-again">Emitir otra igual</button>`;
          $("#bol-again", body).onclick = () => emitir(true);
        } else if (e.payload?.code === "clave") { showClave(e.message); }
        else $(".error", body).textContent = e.message;
      }
    };
    go.onclick = () => emitir(false);
  };

  const showListo = (b) => {
    $$("[data-s]", dlg).forEach((el) => { el.classList.remove("on"); el.classList.add("done"); el.removeAttribute("aria-current"); });
    body.innerHTML = `<div class="form" style="text-align:center">
      <div class="bol-ok">✓</div>
      <h3 style="margin:0">Boleta N° ${b.folio} emitida</h3>
      <p class="muted small" style="margin:0">Quedó registrada en el SII${b.fechaEmision ? ` el ${esc(b.fechaEmision.slice(8, 10))}/${esc(b.fechaEmision.slice(5, 7))} a las ${esc(b.fechaEmision.slice(11))}` : ""}. La encuentras en Pagos → Mis boletas.</p>
      <div class="dlg-foot" style="justify-content:center">${b.pdf ? `<a class="btn" href="/api/boletas/${b.id}/pdf" target="_blank" rel="noopener">Ver PDF</a>` : '<span class="muted small">El PDF se puede bajar desde sii.cl.</span>'}<button type="button" class="btn primary" data-close>Listo</button></div>
    </div>`;
  };

  showDatos();
}

// ---------- Diálogos ----------
function openDialog(title, html) {
  const dlg = document.createElement("dialog");
  dlg.innerHTML = `<div class="dlg"><div class="dlg-head"><h2>${esc(title)}</h2><button class="btn icon ghost" data-close aria-label="Cerrar">${ICON.close}</button></div>${html}</div>`;
  document.body.appendChild(dlg);
  dlg.addEventListener("close", () => dlg.remove());
  dlg.addEventListener("click", (e) => { if (e.target === dlg || e.target.closest("[data-close]")) dlg.close(); });
  dlg.showModal();
  return dlg;
}

function confirmDialog(title, text, okLabel, onOk) {
  const dlg = openDialog(title, `<p>${esc(text)}</p><p class="error" role="alert"></p>
    <div class="dlg-foot"><button class="btn" data-close>Cancelar</button><button class="btn primary" id="cf-ok">${esc(okLabel)}</button></div>`);
  $("#cf-ok", dlg).onclick = async (e) => {
    e.target.disabled = true;
    try { await onOk(); dlg.close(); } catch (err) { $(".error", dlg).textContent = err.message; e.target.disabled = false; }
  };
}

function openPaymentDialog(userId, suggested) {
  const solo = personal();
  const dlg = openDialog(solo ? "Registrar pago recibido" : "Registrar pago", `
    <form class="form" id="pay-form">
      <label class="field" ${solo ? "hidden" : ""}><span>Persona</span><select id="pf-user" name="user_id">
        ${state.data.team.map((u) => `<option value="${u.id}" ${u.id === userId ? "selected" : ""}>${esc(u.name)}</option>`).join("")}</select></label>
      <div class="form-grid">
        <label class="field"><span>Fecha del pago</span><input type="date" id="pf-date" name="pay_date" value="${todayStr()}" required></label>
        <label class="field"><span>${solo ? "Monto recibido (líquido)" : "Monto pagado (líquido)"}</span><input type="number" id="pf-amount" name="amount" min="1" step="1" value="${suggested > 0 ? Math.round(suggested) : ""}" required></label>
      </div>
      <p class="small muted" id="pf-hint"></p>
      <label class="field"><span>Nota (opcional)</span><input type="text" id="pf-note" name="note" maxlength="200" placeholder="Ej: Transferencia quincena 1 diciembre"></label>
      <p class="error" role="alert"></p>
      <div class="dlg-foot"><button type="button" class="btn" data-close>Cancelar</button><button type="submit" class="btn primary">Registrar</button></div>
    </form>`);
  const f = $("#pay-form", dlg);
  const hint = () => {
    const u = state.data.byId.get(Number(f.elements.user_id.value));
    const b = balanceToday(u);
    $("#pf-hint", dlg).textContent = `Saldo por pagar a hoy: ${clp(b.pending)} (ganado ${clp(b.earned)} − pagado ${clp(b.paid)}).`;
    return b;
  };
  hint();
  f.elements.user_id.onchange = () => { const b = hint(); f.elements.amount.value = b.pending > 0 ? Math.round(b.pending) : ""; };
  f.addEventListener("submit", (e) => {
    e.preventDefault();
    submitting(f, async () => { await api("POST", "/api/payments", formData(f)); await loadData(); dlg.close(); renderShell(); toast("Pago registrado"); });
  });
}

// Ausencia de varios días seguidos: vacaciones, permisos o licencias de una vez.
function openAbsenceDialog() {
  const ctx = state.data.ctx;
  const off = office();
  const people = state.data.team.filter((u) => u.active && u.in_rotation);
  if (!people.length) return toast("No hay personas en el calendario.", true);
  const pid = people.some((u) => u.id === state.personId) ? state.personId : people[0].id;
  const TYPES = ["Vacaciones", "Permiso", "Licencia médica", "Otro"];
  let type = TYPES[0];
  const dlg = openDialog("Registrar ausencia", `
    <form class="form" id="abs-form">
      <label class="field"><span>Persona</span><select id="abs-user" name="user_id">${people.map((u) => `<option value="${u.id}" ${u.id === pid ? "selected" : ""}>${esc(u.name)}</option>`).join("")}</select></label>
      <div class="field"><span>Motivo</span><div class="seg" role="radiogroup" aria-label="Motivo">${TYPES.map((t) =>
        `<button type="button" data-type="${t}" aria-pressed="${t === type}">${t}</button>`).join("")}</div></div>
      <div class="form-grid">
        <label class="field"><span>Desde</span><input type="date" id="abs-from" name="from" value="${todayStr()}" required></label>
        <label class="field"><span>Hasta</span><input type="date" id="abs-to" name="to" value="${todayStr()}" required></label>
      </div>
      <label class="check" id="abs-unpaid-f"><input type="checkbox" id="abs-unpaid" name="unpaid"> Sin goce de sueldo (se descuentan esos días del sueldo)</label>
      <label class="field"><span>Detalle (opcional)</span><input type="text" id="abs-detail" name="detail" maxlength="80" placeholder="Ej: Feriado legal 2026, folio de la licencia"></label>
      ${off ? "" : holdChoice(null, true, true)}
      <div id="abs-sum"></div>
      <p class="error" role="alert"></p>
      <div class="dlg-foot">
        <button type="button" class="btn ghost danger left" id="abs-clear">Quitar cambios del rango</button>
        <button type="button" class="btn" data-close>Cancelar</button>
        <button type="submit" class="btn primary">Registrar</button>
      </div>
    </form>`);
  const f = $("#abs-form", dlg);
  const read = () => {
    const u = state.data.byId.get(Number(f.elements.user_id.value));
    const from = f.elements.from.value, to = f.elements.to.value;
    if (!from || !to || to < from) return { u, from, to, days: [], span: 0, existing: 0 };
    const a = dayNum(from), b = dayNum(to);
    const days = [];
    for (let n = a; n <= b && n - a <= 366; n++) if (!off || plannedShift(u, n, ctx) === "T") days.push(dayStr(n));
    const existing = state.data.overrides.filter((o) => o.user_id === u.id && o.day >= from && o.day <= to).length;
    return { u, from, to, days, span: b - a + 1, existing };
  };
  const show = () => {
    const r = read();
    $("#abs-unpaid-f", dlg).hidden = !(off && payBasis(r.u, ctx) === "mensual");
    const box = $("#abs-sum", dlg);
    if (!r.from || !r.to) { box.innerHTML = ""; return; }
    if (r.to < r.from) { box.innerHTML = '<div class="notice warn small">La fecha «Hasta» es anterior a «Desde».</div>'; return; }
    if (r.span > 367) { box.innerHTML = '<div class="notice warn small">El rango no puede superar un año.</div>'; return; }
    const lines = [off
      ? `Se marcarán <b>${r.days.length}</b> día(s) hábil(es) como libres, de ${r.span} día(s) del rango. Fines de semana, feriados y días fuera de su horario no cuentan.`
      : `Se marcarán <b>${r.days.length}</b> día(s) como libres. ${f.elements.hold?.value === "1" ? "Sus turnos quedan sin cubrir y el resto del calendario no cambia." : "Sus turnos se reparten entre los demás; los que no se puedan cubrir quedan en rojo."}`];
    if (r.existing) lines.push(`Reemplaza ${r.existing} cambio(s) ya registrado(s) en esas fechas.`);
    box.innerHTML = `<div class="notice small">${lines.join("<br>")}</div>`;
  };
  f.addEventListener("input", show);
  f.addEventListener("change", show);
  $$("[data-type]", dlg).forEach((b) => (b.onclick = () => {
    type = b.dataset.type;
    $$("[data-type]", dlg).forEach((x) => x.setAttribute("aria-pressed", String(x === b)));
  }));
  show();
  f.addEventListener("submit", (e) => {
    e.preventDefault();
    submitting(f, async () => {
      const r = read();
      if (!r.from || !r.to || r.to < r.from) throw new Error("Revisa las fechas.");
      if (!r.days.length) throw new Error("En ese rango no hay días de trabajo que marcar.");
      const detail = f.elements.detail.value.trim();
      const unpaid = off && payBasis(r.u, ctx) === "mensual" && f.elements.unpaid.checked;
      const res = await api("POST", "/api/overrides/range", { user_id: r.u.id, from: r.from, to: r.to, days: r.days, unpaid, hold: !off && f.elements.hold?.value === "1", note: type + (detail ? `: ${detail}` : "") });
      await loadData(); dlg.close(); renderShell();
      toast(`Ausencia registrada para ${r.u.name}: ${res.changed} día(s) de ${type.toLowerCase()}`);
    });
  });
  $("#abs-clear", dlg).onclick = () => {
    const r = read();
    if (!r.from || !r.to || r.to < r.from) { $(".error", f).textContent = "Revisa las fechas."; return; }
    dlg.close();
    confirmDialog("Quitar cambios del rango", `Se borrarán los ${r.existing} cambio(s) de ${r.u.name} entre el ${fmtDay(dayNum(r.from), { year: true })} y el ${fmtDay(dayNum(r.to), { year: true })}, y esos días vuelven a su horario o reparto normal.`, "Quitar", async () => {
      const res = await api("POST", "/api/overrides/range", { user_id: r.u.id, from: r.from, to: r.to, clear: true });
      await loadData(); renderShell(); toast(`${res.changed} cambio(s) quitado(s)`);
    });
  };
}

// Horario semanal: un día puntual con otras horas, o libre (permiso, vacaciones, licencia).
function openOfficeDayDialog(userId, n) {
  const ctx = state.data.ctx;
  const u = state.data.byId.get(userId);
  const planned = plannedShift(u, n, ctx);
  const plannedH = planned === "T" ? spanHours(weekOf(u, ctx)[weekday(n)], ctx.breakMin) : 0;
  const cur = shiftOf(u, n, ctx);
  const basis = payBasis(u, ctx);
  let chosen = cur.override ? cur.override.shift : "";
  const defHours = cur.override?.hours ?? (plannedH || 8);
  const dlg = openDialog("Cambio de horario", `
    <form class="form" id="ov-form">
      <p><b>${esc(u.name)}</b> · ${esc(fmtDay(n, { dow: true }))} ${dayStr(n).slice(0, 4)}<br>
        <span class="muted small">Según su horario: ${planned === "T" ? `trabaja ${esc(weekOf(u, ctx)[weekday(n)].replace("-", "–"))} (${fmtHours(plannedH)} h)` : isHoliday(n, ctx) ? "feriado, libre" : "libre"}.</span></p>
      <div class="seg" role="radiogroup">
        ${[["", "Según horario"], ["T", "Trabaja"], ["L", "No trabaja"]].map(([v, l]) =>
          `<button type="button" data-shift="${v}" aria-pressed="${chosen === v}">${l}</button>`).join("")}
      </div>
      <label class="field" id="ov-hours-f"><span>Horas trabajadas ese día</span>
        <div class="input-unit" style="max-width:200px"><input type="number" id="ov-hours" name="hours" min="0.5" max="24" step="0.5" value="${esc(defHours)}"><span>horas</span></div></label>
      ${basis === "mensual" ? `<label class="check" id="ov-unpaid-f"><input type="checkbox" id="ov-unpaid" ${Number(cur.override?.unpaid) ? "checked" : ""}> Sin goce de sueldo (se descuenta el día del sueldo)</label>` : ""}
      <div id="ov-info"></div>
      <label class="field"><span>Motivo (opcional)</span><input type="text" id="ov-note" name="note" maxlength="120" value="${esc(cur.override?.note || "")}" placeholder="Ej: Vacaciones, permiso médico, recupera horas"></label>
      <p class="error" role="alert"></p>
      <div class="dlg-foot"><button type="button" class="btn" data-close>Cancelar</button><button type="submit" class="btn primary">Guardar</button></div>
    </form>`);
  const f = $("#ov-form", dlg);
  const unpaidBox = $("#ov-unpaid", dlg);
  const show = () => {
    $("#ov-hours-f", dlg).hidden = chosen !== "T";
    if (unpaidBox) $("#ov-unpaid-f", dlg).hidden = !(chosen === "L" && planned === "T");
    const extra = chosen === "T" ? Math.max(0, (Number(f.elements.hours.value) || 0) - plannedH) : 0;
    const msgs = [];
    if (chosen === "L" && planned === "T")
      msgs.push(basis === "mensual"
        ? (unpaidBox?.checked ? "Se descuenta este día del sueldo del mes." : "Con goce de sueldo: no se descuenta nada.")
        : "Se le paga por hora: ese día no suma horas ni pago.");
    if (extra > 0) msgs.push(`${fmtHours(extra)} h por sobre su horario: se pagan como horas extra, con recargo de ${esc(ctx.overtimePct)} %${isHoliday(n, ctx) && basis === "hora" ? ` (o el de feriado, si es mayor)` : ""}.`);
    else if (chosen === "T" && basis === "hora" && isHoliday(n, ctx)) msgs.push(`Es feriado: esas horas se pagan con el recargo de ${esc(state.data.settings.holiday_pct)} %.`);
    $("#ov-info", dlg).innerHTML = msgs.length ? `<div class="notice small">${msgs.map(esc).join("<br>")}</div>` : "";
  };
  f.elements.hours.addEventListener("input", show);
  unpaidBox?.addEventListener("change", show);
  show();
  $$("[data-shift]", dlg).forEach((b) => (b.onclick = () => {
    chosen = b.dataset.shift;
    $$("[data-shift]", dlg).forEach((x) => x.setAttribute("aria-pressed", String(x === b)));
    show();
  }));
  f.addEventListener("submit", (e) => {
    e.preventDefault();
    submitting(f, async () => {
      await api("PUT", "/api/overrides", { user_id: userId, day: dayStr(n), shift: chosen || null, hours: chosen === "T" ? f.elements.hours.value : null, unpaid: chosen === "L" && !!unpaidBox?.checked, note: f.elements.note.value });
      await loadData(); dlg.close(); renderShell(); toast("Horario actualizado");
    });
  });
}

function openOverrideDialog(userId, n) {
  if (office()) return openOfficeDayDialog(userId, n);
  const ctx = state.data.ctx;
  const u = state.data.byId.get(userId);
  const planned = plannedShift(u, n, ctx);
  const cur = shiftOf(u, n, ctx);
  const dlg = openDialog("Cambio de turno", `
    <form class="form" id="ov-form">
      <p><b>${esc(u.name)}</b> · ${esc(fmtDay(n, { dow: true }))} ${dayStr(n).slice(0, 4)}<br><span class="muted small">${ctx.mode === "auto"
        ? (cur.override ? "Este día tiene un cambio manual." : `Según el reparto automático: ${planned ? SHIFT_LABEL[planned] : "sin turno"}.`)
        : `Según el patrón le toca: ${planned ? SHIFT_LABEL[planned] : "sin turno"}`}</span></p>
      <div class="seg" role="radiogroup">
        ${[["", ctx.mode === "auto" ? "Automático" : "Según patrón"], ["D", "Día"], ["N", "Noche"], ["L", "Libre"]].map(([v, l]) =>
          `<button type="button" data-shift="${v}" aria-pressed="${(cur.override ? cur.override.shift : "") === v}">${l}</button>`).join("")}
      </div>
      <div id="ov-issues"></div>
      ${coverHelp(u, n)}
      <label class="field"><span>Motivo (opcional)</span><input type="text" id="ov-note" name="note" maxlength="120" value="${esc(cur.override?.note || "")}" placeholder="Ej: Licencia médica, cambio con Carlos"></label>
      <p class="error" role="alert"></p>
      <div class="dlg-foot"><button type="button" class="btn" data-close>Cancelar</button><button type="submit" class="btn primary" id="ov-save">Guardar</button></div>
    </form>`);
  const f = $("#ov-form", dlg);
  let chosen = cur.override ? cur.override.shift : "";
  // Por defecto un cambio no reorganiza el calendario: sólo cambia ese día.
  let hold = cur.override ? Boolean(Number(cur.override.hold)) : true;
  let partial = hold && Number(cur.override?.hours) > 0 ? String(cur.override.hours) : "";
  const impactCache = new Map();
  const impact = () => {
    if (!impactCache.has(chosen)) {
      const d = state.data;
      impactCache.set(chosen, reorgImpact(d.settings, d.overrides, d.team, { user_id: userId, day: dayStr(n), shift: chosen, hours: null, unpaid: 0, note: "" }));
    }
    return impactCache.get(chosen);
  };
  const showIssues = () => {
    const issues = ruleIssues(u, n, chosen, ctx);
    // Sin reorganizar, los días siguientes no se adaptan: avisa si la noche choca con lo que ya tiene mañana.
    const next = plannedShift(u, n + 1, ctx);
    if (hold && chosen === "N" && ctx.mode === "auto" && !ctx.overrides.get(`${u.id}|${dayStr(n + 1)}`) && (next === "D" || next === "N"))
      issues.push(`Mañana tiene ${SHIFT_LABEL[next].toLowerCase()} y no descansaría después de la noche. Cámbialo también o elige reorganizar.`);
    const changes = chosen && chosen !== planned;
    const need = ctx.mode === "auto" ? (planned === "D" ? ctx.daySlots : ctx.nightSlots) : 1;
    const takenBy = state.data.team.filter((x) => x.id !== u.id && x.active && shiftOf(x, n, ctx).shift === planned);
    const swap = chosen === "L" && (planned === "D" || planned === "N") && takenBy.length >= need;
    const choice = swap
      ? (ctx.mode === "auto" ? reorgChoice(hold, impact(), `Ese día ya ${takenBy.length === 1 ? "lo hace" : "lo hacen"} ${takenBy.map((x) => esc(x.name)).join(" y ")}.`) : "")
      : chosen === "L" && (planned === "D" || planned === "N")
      ? holdChoice(planned, hold, false, impact()) + (hold ? `<label class="field"><span>Horas que alcanzó a estar (opcional)</span>
            <input type="number" name="partial" min="0" max="${ctx.shiftHours}" step="0.5" inputmode="decimal" value="${esc(partial)}" placeholder="0">
            <small id="ov-partial-hint">Se pagan en proporción al valor del turno. Déjalo vacío si no estuvo.</small></label>` : "")
      : changes && ctx.mode === "auto" && (chosen === "D" || chosen === "N") ? reorgChoice(hold, impact()) : "";
    $("#ov-issues", dlg).innerHTML = (issues.length
      ? `<div class="notice warn small"><b>Este cambio rompe las reglas de descanso:</b><ul style="margin:4px 0 0;padding-left:18px">${issues.map((t) => `<li>${esc(t)}</li>`).join("")}</ul>Puedes guardarlo igual si no hay otra opción; quedará marcado en rojo en el calendario.</div>`
      : "") + choice;
    $$('[name="hold"]', dlg).forEach((r) => (r.onchange = () => { hold = r.value === "1"; showIssues(); }));
    const pin = $('[name="partial"]', dlg);
    if (pin) {
      const hint = () => {
        partial = pin.value;
        const h = Math.min(Number(pin.value) || 0, ctx.shiftHours);
        const rate = planned === "D" ? Number(u.rate_day) || 0 : Number(u.rate_night) || 0;
        $("#ov-partial-hint", dlg).textContent = h > 0 && rate
          ? `Se le pagan ${clp(Math.round(rate * h / ctx.shiftHours))}: ${fmtHours(h)} de ${ctx.shiftHours} horas de un turno de ${clp(rate)}.`
          : "Se pagan en proporción al valor del turno. Déjalo vacío si no estuvo.";
      };
      pin.oninput = hint;
      hint();
    }
    $("#ov-save", dlg).textContent = issues.length ? "Guardar igual" : "Guardar";
  };
  showIssues();
  $$("[data-shift]", dlg).forEach((b) => (b.onclick = () => {
    chosen = b.dataset.shift;
    $$("[data-shift]", dlg).forEach((x) => x.setAttribute("aria-pressed", String(x === b)));
    showIssues();
  }));
  f.addEventListener("submit", (e) => {
    e.preventDefault();
    submitting(f, async () => {
      await api("PUT", "/api/overrides", { user_id: userId, day: dayStr(n), shift: chosen || null, hold: Boolean(chosen) && hold, hours: chosen === "L" && hold && $('[name="partial"]', dlg) && Number(partial) > 0 ? Number(partial) : null, note: f.elements.note.value });
      await loadData(); dlg.close(); renderShell(); toast("Turno actualizado");
    });
  });
}

// Cuánto movería reorganizar, en palabras.
function impactText(im) {
  if (!im) return "";
  return im.cells
    ? ` <strong class="impact">Movería ${im.cells} turno${im.cells === 1 ? "" : "s"} de ${im.people} persona${im.people === 1 ? "" : "s"}</strong> en las próximas 8 semanas.`
    : " Por ahora no movería otros turnos.";
}

// Qué pasa con el turno que la persona no hará: dejarlo sin cubrir o que el sistema reorganice.
function holdChoice(planned, hold, plural = false, im = null) {
  const auto = state.data.ctx.mode === "auto";
  const turno = plural ? "sus turnos" : planned === "D" ? "el turno de día" : "el turno de noche";
  return `<div class="field"><span>¿Qué pasa con ${turno}?</span>
    <div class="choice" role="radiogroup">
      <label><input type="radio" name="hold" value="1" ${hold ? "checked" : ""}><b>Dejar${plural ? "los" : "lo"} sin cubrir</b><span>El resto del calendario queda igual. Si alguien ${plural ? "los toma" : "lo toma"}, cámbiale ese día a esa persona.</span></label>
      <label><input type="radio" name="hold" value="0" ${hold ? "" : "checked"}><b>${auto ? "Reorganizar el calendario" : `Que ${plural ? "los cubra" : "lo cubra"} otra persona`}</b><span>${auto
        ? "El sistema busca a alguien disponible y vuelve a repartir los días siguientes." + impactText(im)
        : "Queda marcado en rojo hasta que se lo asignes a alguien."}</span></label>
    </div></div>`;
}

// Un cambio de día o noche: sólo ese día, o reorganizar todo lo que viene.
function reorgChoice(hold, im, intro = "") {
  return `${intro ? `<p class="small muted">${intro}</p>` : ""}<div class="field"><span>¿Reorganizar el resto del calendario?</span>
    <div class="choice" role="radiogroup">
      <label><input type="radio" name="hold" value="1" ${hold ? "checked" : ""}><b>No, cambiar sólo este día</b><span>El resto del calendario queda igual. Lo normal cuando dos personas se cambian turnos entre ellas.</span></label>
      <label><input type="radio" name="hold" value="0" ${hold ? "" : "checked"}><b>Sí, reorganizar desde este día</b><span>El sistema vuelve a repartir los días siguientes para emparejar.${impactText(im)}</span></label>
    </div></div>`;
}

// Quiénes del equipo están ese día y si podrían tomar un turno sin romper el descanso.
function coverHelp(u, n) {
  const ctx = state.data.ctx;
  const others = state.data.team.filter((x) => x.active && x.in_rotation && x.id !== u.id);
  if (!others.length) return "";
  const rows = others.map((x) => {
    const { shift: s, override } = shiftOf(x, n, ctx);
    const can = (sh) => !ruleIssues(x, n, sh, ctx).length;
    const state_ = s === "D" ? "de día" : s === "N" ? "de noche" : "libre";
    let right = "";
    if (s !== "D" && s !== "N") {
      if (override) right = `<span class="muted">libre por cambio manual${override.note ? ": " + esc(override.note) : ""}</span>`;
      else {
        const opts = [can("D") && "día", can("N") && "noche"].filter(Boolean).join(" o ");
        right = opts ? `<span>puede cubrir ${opts}</span>` : '<span class="muted">debe descansar</span>';
      }
    }
    return `<div><span>${esc(x.name)} <span class="muted">· ${state_}</span></span>${right}</div>`;
  }).join("");
  return `<div class="field"><span>El resto del equipo ese día</span><div class="lines small">${rows}</div></div>`;
}

// ---------- Ajustes ----------
const AJ_TABS = [["cuenta", "Mi cuenta"], ["calendario", "Calendario"], ["remuneraciones", "Remuneraciones"], ["feriados", "Feriados"]];

function setRow(label, help, control) {
  return `<div class="set-row"><div class="set-label"><b>${label}</b>${help ? `<small>${help}</small>` : ""}</div><div class="set-ctl">${control}</div></div>`;
}

function card(id, title, desc, body, foot) {
  return `<form class="card" id="${id}" novalidate>
    <div class="card-head"><h2>${title}</h2>${desc ? `<p>${desc}</p>` : ""}</div>
    <div class="card-body">${body}</div>
    ${foot ? `<div class="card-foot"><p class="error" role="alert"></p>${foot}</div>` : ""}
  </form>`;
}

function viewAjustes(root) {
  const me = state.data.byId.get(state.data.me.id);
  const admin = isAdmin();
  if (!admin || !AJ_TABS.some(([k]) => k === state.ajTab)) state.ajTab = "cuenta";
  const tab = state.ajTab;

  root.innerHTML = `
    <div class="page-head"><div><h1>Ajustes</h1>
      <p>${esc(me.name)} · @${esc(me.username)} · ${personal() ? "Uso personal" : `${admin ? "Administrador" : "Integrante"} de ${esc(state.data.settings.team_name)}`}</p></div></div>
    ${admin ? `<div class="subtabs" role="tablist" aria-label="Secciones de ajustes">${AJ_TABS.map(([k, l]) =>
      `<button type="button" role="tab" data-ajtab="${k}" aria-selected="${k === tab}" aria-current="${k === tab}">${l}</button>`).join("")}</div>` : ""}
    <div class="form" id="aj-body"></div>`;

  $$("[data-ajtab]", root).forEach((b) => (b.onclick = () => { state.ajTab = b.dataset.ajtab; viewAjustes(root); }));
  const body = $("#aj-body", root);
  ({ cuenta: ajCuenta, calendario: ajCalendario, remuneraciones: ajRemuneraciones, feriados: ajFeriados })[tab](body, me);
}

function ajCuenta(root, me) {
  const isIOS = /iphone|ipad|ipod/i.test(navigator.userAgent);
  const standalone = matchMedia("(display-mode: standalone)").matches || navigator.standalone;
  const solo = personal();
  root.innerHTML = `
    ${solo ? card("my-rates", "Lo que ganas", "Con esto se calcula cuánto ganas cada mes y cuánto te deben.",
      `<div class="set-list">
        ${setRow(office() ? "Te pagan" : "Valor de tus turnos", "", `<b>${esc(rateLabel(me))}</b>`)}
        ${setRow("Llevar la cuenta desde", "Desde aquí se cuentan tus turnos y lo que te deben", `<b>${esc(fmtDay(dayNum(me.start_date || todayStr()), { year: true }))}</b>`)}
      </div>`,
      '<button class="btn primary" type="button" id="my-rates-edit">Editar</button>') : ""}

    ${card("me-pay", "Mi forma de pago", "Con esto se calcula tu líquido estimado en Resumen.",
      `${payFieldsHTML(me, "mp")}<div id="mp-preview"></div>`,
      '<button class="btn primary" type="submit">Guardar forma de pago</button>')}

    ${card("me-pw", "Contraseña", "Mínimo 8 caracteres. Al cambiarla sigues conectado en este dispositivo.",
      `<div class="form-grid">
        <label class="field"><span>Contraseña actual</span><input type="password" id="pw-cur" name="current" autocomplete="current-password" required></label>
        <label class="field"><span>Nueva contraseña</span><input type="password" id="pw-new" name="next" autocomplete="new-password" minlength="8" required></label>
      </div>`,
      '<button class="btn" type="submit">Cambiar contraseña</button>')}

    ${solo ? card("to-team", "¿Quieres sumar a más personas?", "Pasa a equipo para agregar integrantes, repartir turnos y registrar los pagos de cada uno. Tus turnos y pagos se mantienen.",
      `<div class="set-list">${setRow("Nombre del equipo", "", '<input type="text" id="tt-name" name="team_name" maxlength="60" required placeholder="Ej: Urgencias Clínica Norte">')}</div>`,
      '<button class="btn" type="submit">Pasar a equipo</button>') : ""}

    ${card("tour-card-aj", "Tutorial", "Un recorrido corto por las funciones principales de la app.",
      '<div><button class="btn" type="button" id="aj-tour">Ver tutorial</button></div>', "")}

    ${standalone ? "" : card("install-card", "Instalar en el teléfono", "Ábrela desde la pantalla de inicio, como cualquier aplicación.",
      state.installPrompt ? '<div><button class="btn primary" type="button" id="install">Instalar app</button></div>'
        : isIOS ? '<p class="small">En iPhone: abre esta página en <b>Safari</b>, toca <b>Compartir</b> y elige <b>Agregar a pantalla de inicio</b>.</p>'
        : '<p class="small">En Android: abre esta página en <b>Chrome</b>, toca el menú <b>⋮</b> y elige <b>Instalar aplicación</b> o <b>Agregar a pantalla principal</b>.</p>', "")}`;

  $("#aj-tour", root).onclick = () => runTour();
  const re = $("#my-rates-edit", root);
  if (re) re.onclick = () => openMemberDialog(me);
  const tt = $("#to-team", root);
  if (tt) tt.addEventListener("submit", (e) => {
    e.preventDefault();
    submitting(tt, async () => {
      await api("PUT", "/api/settings", { team_kind: "equipo", team_name: formData(tt).team_name });
      await loadData(); state.view = "equipo"; history.replaceState(null, "", "#equipo"); renderShell();
      toast("Listo: ahora es un equipo. Agrega a los integrantes.");
    });
  });
  const mp = $("#me-pay", root);
  bindPayFields(mp);
  const preview = () => {
    const tmp = { ...me, ...formData(mp) };
    const now = dayStr(TODAY());
    const y = Number(now.slice(0, 4)), m = Number(now.slice(5, 7));
    const f0 = dayNum(`${now.slice(0, 7)}-01`);
    const g = grossByDay(tmp, f0, f0 + daysInMonth(y, m) - 1, state.data.ctx).gross;
    const ded = monthlyDeductions(tmp, g, state.data.ctx);
    const total = Object.values(ded).reduce((a, b) => a + b, 0);
    $("#mp-preview", root).innerHTML = g
      ? `<div class="notice">Con esta forma de pago, en ${esc(monthName(m))} recibirías <b>${clp(g - total)}</b> líquido de ${clp(g)} bruto (descuentos ${clp(total)}).</div>`
      : "";
  };
  mp.addEventListener("input", preview);
  mp.addEventListener("change", preview);
  preview();
  mp.addEventListener("submit", (e) => {
    e.preventDefault();
    submitting(mp, async () => { await api("PUT", "/api/me", formData(mp)); await loadData(); renderShell(); toast("Forma de pago guardada"); });
  });

  const pw = $("#me-pw", root);
  pw.addEventListener("submit", (e) => {
    e.preventDefault();
    if (!pw.reportValidity()) return;
    submitting(pw, async () => { await api("POST", "/api/me/password", formData(pw)); pw.reset(); toast("Contraseña actualizada"); });
  });

  const inst = $("#install", root);
  if (inst) inst.onclick = async () => { state.installPrompt.prompt(); await state.installPrompt.userChoice; state.installPrompt = null; renderShell(); };
}

function saveSettingsForm(form, msg) {
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    if (!form.reportValidity()) return;
    submitting(form, async () => { await api("PUT", "/api/settings", formData(form)); await loadData(); renderShell(); toast(msg); });
  });
}

function numInput(id, name, value, attrs, unit) {
  const input = `<input type="number" id="${id}" name="${name}" value="${esc(value)}" ${attrs}>`;
  return unit ? `<div class="input-unit">${input}<span>${unit}</span></div>` : input;
}

function ajCalendario(root) {
  const s = state.data.settings;
  const mode = ["patron", "semanal"].includes(s.schedule_mode) ? s.schedule_mode : "auto";
  const patron = mode === "patron";
  const vis = (modes) => (modes.split(" ").includes(mode) ? "" : "hidden");
  const solo = personal();
  root.innerHTML = `
    ${solo ? "" : card("st-team-form", "Equipo", "Aparece en la cabecera y en el calendario que se imprime.",
      `<div class="set-list">${setRow("Nombre del equipo", "", `<input type="text" id="st-team" name="team_name" maxlength="60" required value="${esc(s.team_name)}">`)}</div>`,
      '<button class="btn primary" type="submit">Guardar</button>')}

    ${card("settings", solo ? "Cómo es tu calendario" : "Cómo se arma el calendario", "Turnos rotativos de día y noche, o un horario fijo de oficina.",
      `<div class="choice" role="radiogroup" aria-label="Forma de armar el calendario">
          ${solo ? "" : `<label><input type="radio" name="schedule_mode" value="auto" ${mode === "auto" ? "checked" : ""}><b>4to turno automático</b><span>Día y noche todos los días; respeta el descanso y reparte parejo</span></label>`}
          <label><input type="radio" name="schedule_mode" value="patron" ${patron || (solo && mode === "auto") ? "checked" : ""}><b>${solo ? "4to turno" : "4to turno con patrón fijo"}</b><span>${solo ? "Repites la misma secuencia de día, noche y libres" : "Todos repiten la misma secuencia, desfasados"}</span></label>
          <label><input type="radio" name="schedule_mode" value="semanal" ${mode === "semanal" ? "checked" : ""}><b>Horario semanal</b><span>Oficina: mismos días y horas cada semana; pago por hora o sueldo</span></label>
        </div>
        <div class="form" data-modes="semanal" ${vis("semanal")}>
          <div class="set-list">${setRow(solo ? "Tu horario" : "Horario del equipo", solo ? "Días y horas de trabajo." : "Días y horas de trabajo. Quien tenga otro horario se configura en su ficha de Equipo.", "")}</div>
          ${weekEditor(parseWeek(s.week_hours))}
          <input type="hidden" name="week_hours" value="${esc(s.week_hours)}">
          <div class="set-list">${setRow("Colación no pagada", "Se descuenta en jornadas de más de 5 horas. 0 si la colación es pagada.", numInput("st-break", "break_minutes", s.break_minutes ?? 60, 'min="0" max="180" step="5"', "min"))}</div>
        </div>
        <div class="set-list" data-modes="auto" ${vis("auto")}>
          ${setRow("Personas por turno de día", "", numInput("st-dslots", "day_slots", s.day_slots ?? 1, 'min="0" max="10" step="1"'))}
          ${setRow("Personas por turno de noche", "", numInput("st-nslots", "night_slots", s.night_slots ?? 1, 'min="0" max="10" step="1"'))}
          ${setRow("Descanso después de una noche", "Días libres obligatorios antes de volver a trabajar", numInput("st-rest", "rest_after_night", s.rest_after_night ?? 1, 'min="0" max="3" step="1"', "días"))}
        </div>
        <div class="set-list" data-modes="patron" ${vis("patron")}>
          ${setRow("Patrón del ciclo", "D = día, N = noche, L = libre", `<input type="text" id="st-pattern" name="pattern" value="${esc(s.pattern)}" pattern="[DNLdnl]{2,60}" style="text-transform:uppercase;letter-spacing:.08em">`)}
          <div class="row">${[["DDNNLLLL", "4x4"], ["DNL", "Día, noche, libre"], ["DNLL", "Día, noche, 2 libres"], ["DDNNLL", "2-2-2"], ["DDDDLLLL", "4x4 sólo día"]]
            .map(([p, l]) => `<button type="button" class="btn sm" data-preset="${p}">${l}</button>`).join("")}</div>
        </div>
        <div class="set-list" data-modes="auto patron" ${vis("auto patron")}>
          ${setRow(solo ? "Primer día del ciclo" : "Inicio de la planificación", solo ? "Un día en que empezó la secuencia (su primera letra)" : "Primer día en que se reparten turnos", `<input type="date" id="st-start" name="cycle_start" required value="${esc(s.cycle_start)}">`)}
          ${setRow("Inicio del turno de día", "El de noche parte cuando termina el de día", `<input type="time" id="st-daystart" name="day_start" required value="${esc(s.day_start || "08:00")}">`)}
          ${setRow("Duración de cada turno", "", numInput("st-hours", "shift_hours", s.shift_hours, 'min="1" max="24" step="1"', "horas"))}
        </div>
        <div class="notice warn" id="st-warn" hidden>Este cambio rehace ${solo ? "tu calendario" : "el calendario de todos"} y, con eso, los montos ganados. Los pagos ya registrados no cambian.</div>`,
      '<button class="btn primary" type="submit">Guardar</button>')}`;

  if (!solo) saveSettingsForm($("#st-team-form", root), "Nombre del equipo guardado");
  const st = $("#settings", root);
  const keys = ["pattern", "cycle_start", "schedule_mode", "day_slots", "night_slots", "rest_after_night", "week_hours", "break_minutes"];
  const snapshot = () => Object.fromEntries(keys.map((k) => [k, String(formData(st)[k]).toUpperCase()]));
  const updWeek = bindWeekEditor($(".week-ed", st), () => Number(st.elements.break_minutes.value) || 0, (w) => { st.elements.week_hours.value = JSON.stringify(w); });
  st.elements.break_minutes.addEventListener("input", () => updWeek());
  const initial = snapshot();
  const warn = () => {
    const now = snapshot();
    $("#st-warn", root).hidden = keys.every((k) => now[k] === initial[k]);
    const m = formData(st).schedule_mode;
    $$("[data-modes]", root).forEach((el) => (el.hidden = !el.dataset.modes.split(" ").includes(m)));
  };
  st.addEventListener("input", warn);
  st.addEventListener("change", warn);
  $$("[data-preset]", root).forEach((b) => (b.onclick = () => { st.elements.pattern.value = b.dataset.preset; warn(); }));
  saveSettingsForm(st, "Reglas guardadas");
}

function ajRemuneraciones(root) {
  const s = state.data.settings;
  root.innerHTML = card("st-pay", "Cálculo de remuneraciones", personal() ? "Valores que usa la app para estimar tu bruto y tu líquido. Lo que ganas (por turno, por hora o sueldo) se define en Mi cuenta." : "Valores que usa la app para estimar el bruto y el líquido de cada integrante. Lo que gana cada persona (por turno, por hora o sueldo) se define en su ficha de Equipo.",
    `<div class="set-list">
      ${setRow("Retención de honorarios", "2026: 15,25 % · 2027: 16 % · 2028: 17 %", numInput("st-ret", "retencion_pct", s.retencion_pct, 'step="0.01" min="0" max="40"', "%"))}
      ${setRow("Valor de la UTM", 'Para el impuesto único de quienes tienen contrato. Actualízalo cada mes en <a href="https://www.sii.cl/valores_y_fechas/utm/utm2026.htm" target="_blank" rel="noopener">sii.cl</a>.', numInput("st-utm", "utm", s.utm, 'min="0" step="1"', "$"))}
      ${setRow("Recargo por trabajar un feriado", office() ? "Se suma al valor de las horas trabajadas en feriado" : "Se suma al valor del turno", numInput("st-hol", "holiday_pct", s.holiday_pct, 'min="0" max="300" step="1"', "%"))}
      ${office() ? setRow("Recargo de horas extra", "Horas trabajadas por sobre el horario de ese día (en Chile, al menos 50 %). Con sueldo mensual se pagan al valor hora legal: sueldo ÷ 30 × 28 ÷ (horas semanales × 4).", numInput("st-ot", "overtime_pct", s.overtime_pct ?? 50, 'min="0" max="300" step="1"', "%")) : ""}
      ${setRow("Domingos con recargo", "Pagar los domingos igual que un feriado", `<label class="switch"><input type="checkbox" id="st-sun" name="sunday_is_holiday" ${s.sunday_is_holiday === "1" ? "checked" : ""}><span>${s.sunday_is_holiday === "1" ? "Sí" : "No"}</span></label>`)}
    </div>`,
    '<button class="btn primary" type="submit">Guardar</button>');
  const f = $("#st-pay", root);
  const sun = $("#st-sun", root);
  sun.onchange = () => { sun.nextElementSibling.textContent = sun.checked ? "Sí" : "No"; };
  saveSettingsForm(f, "Remuneraciones guardadas");
}

function ajFeriados(root) {
  let days = String(state.data.settings.holidays || "").split(/\s+/).filter(Boolean);
  const today = todayStr();
  root.innerHTML = card("st-hols", "Feriados", "Los turnos en estas fechas se pagan con el recargo de feriado y se marcan en el calendario. Vienen cargados los de Chile 2026–2027.",
    `<div class="hol-add">
        <input type="date" id="hol-new" aria-label="Fecha del feriado">
        <button type="button" class="btn" id="hol-add">Agregar feriado</button>
      </div>
      <div id="hol-list" class="form"></div>
      <input type="hidden" name="holidays">`,
    '<button class="btn primary" type="submit">Guardar feriados</button>');
  const f = $("#st-hols", root);
  const draw = () => {
    days = [...new Set(days)].sort();
    f.elements.holidays.value = days.join("\n");
    const years = [...new Set(days.map((d) => d.slice(0, 4)))];
    $("#hol-list", root).innerHTML = years.length ? years.map((y) => `
      <div class="hol-year"><h3>${y}</h3><div class="hol-list">${days.filter((d) => d.startsWith(y)).map((d) =>
        `<span class="hol-chip ${d < today ? "past" : ""}">${esc(fmtDay(dayNum(d), { dow: true }))}<button type="button" data-rm="${d}" aria-label="Quitar ${esc(fmtDay(dayNum(d), { year: true }))}">${ICON.close}</button></span>`).join("")}</div></div>`).join("")
      : '<p class="empty">No hay feriados cargados.</p>';
    $$("[data-rm]", root).forEach((b) => (b.onclick = () => { days = days.filter((d) => d !== b.dataset.rm); draw(); }));
  };
  $("#hol-add", root).onclick = () => {
    const v = $("#hol-new", root).value;
    if (!v) { $("#hol-new", root).focus(); return; }
    days.push(v); $("#hol-new", root).value = ""; draw();
  };
  draw();
  saveSettingsForm(f, "Feriados guardados");
}

// ---------- Inicio ----------
// La app es de una sola página: si queda abierta, nunca recarga el código. Se busca una versión nueva
// cada 30 minutos y al volver a la pestaña; cuando el service worker nuevo toma el control, se ofrece
// actualizar y se recarga sola en el siguiente cambio de sección.
var updateReady = false;
if ("serviceWorker" in navigator) {
  const hadController = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.addEventListener("controllerchange", () => {
    if (!hadController || updateReady) return; // la primera instalación no es una actualización
    updateReady = true;
    showUpdateBanner();
  });
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("/sw.js").then((reg) => {
      const check = () => reg.update().catch(() => {});
      setInterval(check, 30 * 60 * 1000);
      document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") check(); });
    }).catch(() => {});
  });
}
function showUpdateBanner() {
  if (document.getElementById("update-bar")) return;
  const bar = document.createElement("div");
  bar.id = "update-bar";
  bar.setAttribute("role", "status");
  bar.innerHTML = '<span>Hay una versión nueva de la app.</span><button type="button" class="btn sm">Actualizar</button>';
  bar.querySelector("button").onclick = () => location.reload();
  document.body.appendChild(bar);
}
initTooltips();
boot();

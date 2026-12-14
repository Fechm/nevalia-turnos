// Cálculos de turnos y remuneraciones (sin dependencias, usable en navegador y Node).

export const SHIFT_LABEL = { D: "Día", N: "Noche", L: "Libre", T: "Trabaja" };

// ---------- Horario semanal (oficina) ----------
// Semana como arreglo de 7 textos, lunes a domingo: "09:00-18:00" o "" si es libre.
export const DEFAULT_WEEK = ["09:00-18:00", "09:00-18:00", "09:00-18:00", "09:00-18:00", "09:00-18:00", "", ""];
export function parseWeek(v, fallback = DEFAULT_WEEK) {
  try {
    const w = typeof v === "string" ? (v ? JSON.parse(v) : null) : v;
    if (Array.isArray(w) && w.length === 7) return w.map((x) => (typeof x === "string" && /^\d\d:\d\d-\d\d:\d\d$/.test(x) ? x : ""));
  } catch { /* usa el respaldo */ }
  return fallback.slice();
}
const toMin = (t) => { const [h, m] = t.split(":").map(Number); return h * 60 + m; };
// Horas de un tramo "HH:MM-HH:MM". La colación se descuenta en jornadas de más de 5 horas.
export function spanHours(range, breakMin = 0) {
  if (!range) return 0;
  const [a, b] = range.split("-");
  let mins = toMin(b) - toMin(a);
  if (mins <= 0) mins += 24 * 60;
  if (mins > 300) mins -= breakMin;
  return Math.max(0, Math.round((mins / 60) * 100) / 100);
}
export const fmtHours = (h) => (Math.round(h * 100) / 100).toLocaleString("es-CL", { maximumFractionDigits: 2 });
// Semana que aplica a una persona: la suya si tiene horario propio, si no la del equipo.
export const weekOf = (user, ctx) => (user.week_hours ? parseWeek(user.week_hours, ctx.week) : ctx.week);
// Horas de trabajo de la persona ese día (0 si no trabaja).
export function hoursOf(user, n, ctx) {
  const { shift, override } = shiftOf(user, n, ctx);
  if (shift !== "T") return 0;
  if (override && override.hours !== null && override.hours !== undefined && override.hours !== "") return Number(override.hours) || 0;
  return spanHours(weekOf(user, ctx)[weekday(n)], ctx.breakMin) || 8;
}
// Resumen legible de una semana: "lun–jue 09:00–18:00 · vie 09:00–14:00"
export function weekSummary(week) {
  const D = ["lun", "mar", "mié", "jue", "vie", "sáb", "dom"];
  const out = [];
  for (let i = 0; i < 7; ) {
    let j = i;
    while (j + 1 < 7 && week[j + 1] === week[i]) j++;
    if (week[i]) out.push(`${D[i]}${j > i ? "–" + D[j] : ""} ${week[i].replace("-", "–")}`);
    i = j + 1;
  }
  return out.join(" · ") || "Sin días de trabajo";
}
// Forma de pago efectiva en modo semanal: por hora o sueldo mensual.
export const payBasis = (user, ctx) => (ctx.mode !== "semanal" ? "turno" : user.pay_basis === "mensual" ? "mensual" : "hora");
// Horas que el horario le asigna ese día, sin mirar cambios puntuales (0 si es libre o feriado).
export const plannedHours = (user, n, ctx) =>
  (plannedShift(user, n, ctx) === "T" ? spanHours(weekOf(user, ctx)[weekday(n)], ctx.breakMin) : 0);
export const weeklyHours = (user, ctx) => weekOf(user, ctx).reduce((a, r) => a + spanHours(r, ctx.breakMin), 0);
// Valor de la hora ordinaria. Con sueldo mensual se usa la fórmula chilena:
// sueldo ÷ 30 × 28 ÷ (jornada semanal × 4).
export function hourValue(user, ctx) {
  if (payBasis(user, ctx) === "hora") return Number(user.rate_hour) || 0;
  const w = weeklyHours(user, ctx);
  return w ? ((Number(user.salary) || 0) * 28) / (30 * 4 * w) : 0;
}

// Tabla del Impuesto Único de Segunda Categoría (mensual, en UTM): [hasta, factor, rebaja]
export const IUSC_TABLE = [
  [13.5, 0, 0],
  [30, 0.04, 0.54],
  [50, 0.08, 1.74],
  [70, 0.135, 4.49],
  [90, 0.23, 11.14],
  [120, 0.304, 17.8],
  [310, 0.35, 23.32],
  [Infinity, 0.4, 38.82],
];

// Comisiones AFP de referencia (% sobre la renta). Revisar en spensiones.cl.
export const AFPS = [
  ["Uno", 0.46], ["Modelo", 0.58], ["PlanVital", 1.16], ["Habitat", 1.27],
  ["Capital", 1.44], ["Cuprum", 1.44], ["Provida", 1.45],
];

// ---------- Fechas como número de día (UTC) ----------
export const dayNum = (s) => {
  const [y, m, d] = s.split("-").map(Number);
  return Math.round(Date.UTC(y, m - 1, d) / 86400000);
};
export const dayStr = (n) => new Date(n * 86400000).toISOString().slice(0, 10);
export const weekday = (n) => (new Date(n * 86400000).getUTCDay() + 6) % 7; // 0 = lunes
export const todayStr = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};
export const daysInMonth = (y, m) => new Date(Date.UTC(y, m, 0)).getUTCDate(); // m: 1-12

// ---------- Contexto ----------
// team: integrantes en el orden de la rotación (el servidor los entrega ordenados).
export function makeContext(settings, overrides, team = []) {
  const holidays = new Set(String(settings.holidays || "").split(/\s+/).filter(Boolean));
  const ov = new Map();
  const ovByDay = new Map();
  const weekly = settings.schedule_mode === "semanal";
  for (const o of overrides || []) {
    // Cada modo usa sus propios cambios: "T" (trabaja) es del horario semanal; "D"/"N" de los turnos.
    // Si un equipo cambia de modo, los cambios del otro modo quedan guardados pero no se aplican.
    if (weekly ? o.shift === "D" || o.shift === "N" : o.shift === "T") continue;
    ov.set(`${o.user_id}|${o.day}`, o);
    const n = dayNum(o.day);
    if (!ovByDay.has(n)) ovByDay.set(n, []);
    ovByDay.get(n).push(o);
  }
  const int = (v, def) => (Number.isFinite(Number(v)) && v !== "" ? Math.max(0, Math.round(Number(v))) : def);
  return {
    mode: ["patron", "semanal"].includes(settings.schedule_mode) ? settings.schedule_mode : "auto",
    week: parseWeek(settings.week_hours),
    breakMin: int(settings.break_minutes, 60),
    overtimePct: Number.isFinite(Number(settings.overtime_pct)) && settings.overtime_pct !== "" && settings.overtime_pct !== undefined ? Number(settings.overtime_pct) : 50,
    pattern: settings.pattern,
    cycleStart: dayNum(settings.cycle_start),
    shiftHours: Number(settings.shift_hours) > 0 ? Number(settings.shift_hours) : 12,
    daySlots: int(settings.day_slots, 1),
    nightSlots: int(settings.night_slots, 1),
    restAfterNight: int(settings.rest_after_night, 1),
    holidays,
    sundayHoliday: settings.sunday_is_holiday === "1",
    holidayPct: Number(settings.holiday_pct) || 0,
    retencionPct: Number(settings.retencion_pct) || 0,
    utm: Number(settings.utm) || 0,
    overrides: ov,
    ovByDay,
    members: team.filter((u) => u.active && u.in_rotation),
    sched: null,
  };
}

// Turno planificado (sin mirar el cambio puntual de ESE día; en modo automático
// los cambios de días anteriores sí influyen, porque el reparto se recalcula desde ellos).
export function plannedShift(user, n, ctx) {
  if (ctx.mode === "semanal") {
    if (user.start_date && n < dayNum(user.start_date)) return null;
    if (!user.active || !user.in_rotation) return null;
    if (ctx.holidays.has(dayStr(n))) return "L";
    return weekOf(user, ctx)[weekday(n)] ? "T" : "L";
  }
  if (ctx.mode === "auto") {
    if (n < ctx.cycleStart) return null;
    ensureSchedule(ctx, n);
    return ctx.sched.days.get(n)?.get(user.id) ?? null;
  }
  if (user.offset === null || user.offset === undefined) return null;
  if (user.start_date && n < dayNum(user.start_date)) return null;
  const L = ctx.pattern.length;
  const idx = (((n - ctx.cycleStart + user.offset) % L) + L) % L;
  return ctx.pattern[idx];
}

// Turno que le tocaba y que quedó sin cubrir a propósito ("D", "N" o null).
export function heldShift(user, n, ctx) {
  const o = ctx.overrides.get(`${user.id}|${dayStr(n)}`);
  if (!o || o.shift !== "L" || !Number(o.hold)) return null;
  const p = plannedShift(user, n, ctx);
  return p === "D" || p === "N" ? p : null;
}

// Cuántos turnos de otras personas movería guardar `change` reorganizando el calendario,
// comparado con guardarlo sin reorganizar, en los `days` días desde ese día.
export function reorgImpact(settings, overrides, team, change, days = 56) {
  if (settings.schedule_mode === "patron" || settings.schedule_mode === "semanal" || !change.shift) return { cells: 0, people: 0 };
  const key = (o) => `${o.user_id}|${o.day}`;
  const rest = overrides.filter((o) => key(o) !== key(change));
  const keep = makeContext(settings, [...rest, { ...change, hold: 1 }], team);
  const reorg = makeContext(settings, [...rest, { ...change, hold: 0 }], team);
  const from = dayNum(change.day);
  const people = new Set();
  let cells = 0;
  for (const u of keep.members) {
    for (let n = from; n < from + days; n++) {
      if (u.id === change.user_id && n === from) continue;
      if (shiftOf(u, n, keep).shift !== shiftOf(u, n, reorg).shift) { cells++; people.add(u.id); }
    }
  }
  return { cells, people: people.size };
}

// Días con turnos sin cubrir (sólo modo automático): Map<día, {D, N}>
export function scheduleGaps(ctx, from, to) {
  const out = [];
  if (ctx.mode !== "auto") return out;
  ensureSchedule(ctx, to);
  for (let n = Math.max(from, ctx.cycleStart); n <= to; n++) {
    const g = ctx.sched.gaps.get(n);
    if (g) out.push({ n, ...g });
  }
  return out;
}

// Reglas que rompería asignar `shift` a `user` el día n (para avisar en cambios manuales).
export function ruleIssues(user, n, shift, ctx) {
  const out = [];
  if (ctx.mode === "semanal" || (shift !== "D" && shift !== "N")) return out;
  for (let k = 1; k <= ctx.restAfterNight; k++) {
    if (shiftOf(user, n - k, ctx).shift === "N") {
      out.push(`Hizo noche el ${fmtDay(n - k, { dow: true })} y ese turno termina a la mañana siguiente: le corresponde descanso.`);
      break;
    }
  }
  if (shift === "N") {
    const next = ctx.overrides.get(`${user.id}|${dayStr(n + 1)}`);
    if (next && (next.shift === "D" || next.shift === "N"))
      out.push(`Ya tiene asignado ${SHIFT_LABEL[next.shift].toLowerCase()} el ${fmtDay(n + 1, { dow: true })}, sin descanso después de la noche.`);
  }
  let run = 0;
  for (let k = 1; k <= 7; k++) { const s = shiftOf(user, n - k, ctx).shift; if (s === "D" || s === "N") run++; else break; }
  if (run >= 2) out.push(`Quedaría con ${run + 1} días seguidos trabajando.`);
  return out;
}

// ¿El turno de este día rompe el descanso después de una noche?
export function breaksRest(user, n, ctx) {
  if (ctx.mode === "semanal") return false;
  const s = shiftOf(user, n, ctx).shift;
  if (s !== "D" && s !== "N") return false;
  for (let k = 1; k <= ctx.restAfterNight; k++) if (shiftOf(user, n - k, ctx).shift === "N") return true;
  return false;
}

// ---------- Generador por reglas ----------
// Cada día se cubren `daySlots` turnos de día y `nightSlots` de noche. Reglas:
//  1. Un solo turno por persona al día (nunca día y noche seguidos).
//  2. Quien hizo noche descansa los `restAfterNight` días siguientes
//     (la noche termina a la mañana siguiente, así no encadena dos turnos).
//  3. Ritmo antes que compensación: la noche va a quien hizo día ayer (día → noche → libre)
//     y el día a quien viene descansado. Así, después de un cambio manual el calendario
//     vuelve solo al ritmo en uno o dos días, en vez de cargarle días seguidos a alguien
//     para "emparejar" la cuenta.
//  4. Empates: menos turnos (o menos noches) en total, luego el orden de la lista.
// Los cambios puntuales se respetan y el resto del calendario se reacomoda a partir de ellos.
// Se calcula de forma determinista desde el inicio, así todos ven el mismo calendario.
function ensureSchedule(ctx, upTo) {
  if (!ctx.sched) {
    ctx.sched = {
      upTo: ctx.cycleStart - 1,
      days: new Map(),
      gaps: new Map(),
      st: new Map(), // id -> {days, nights, total, lastWork, lastNight}
    };
  }
  const S = ctx.sched;
  const members = ctx.members;
  const idx = new Map(members.map((u, i) => [u.id, i]));
  const startOf = new Map(members.map((u) => [u.id, u.start_date ? dayNum(u.start_date) : -Infinity]));

  for (let n = S.upTo + 1; n <= upTo; n++) {
    // Integrantes que entran hoy parten con el promedio del equipo, para no recargarlos.
    const present = members.filter((u) => startOf.get(u.id) <= n);
    const fresh = present.filter((u) => !S.st.has(u.id));
    if (fresh.length) {
      const known = present.filter((u) => S.st.has(u.id)).map((u) => S.st.get(u.id));
      const avg = (k) => (known.length ? Math.floor(known.reduce((a, s) => a + s[k], 0) / known.length) : 0);
      for (const u of fresh) S.st.set(u.id, { days: avg("days"), nights: avg("nights"), total: avg("total"), lastWork: -Infinity, lastNight: -Infinity, lastDay: -Infinity, streak: 0 });
    }

    const assigned = new Map();
    let needD = ctx.daySlots, needN = ctx.nightSlots;
    for (const o of ctx.ovByDay.get(n) || []) {
      // Cambio que no reorganiza el calendario (un cambio entre compañeros, o un turno que queda
      // sin cubrir): el reparto sigue como si no existiera, así el resto del calendario no cambia.
      if (Number(o.hold) && o.shift !== "T") continue;
      assigned.set(o.user_id, o.shift);
      if (o.shift === "D") needD--;
      else if (o.shift === "N") needN--;
    }

    const rested = (u) => {
      const s = S.st.get(u.id);
      return n - s.lastNight > ctx.restAfterNight;
    };
    let pool = present.filter((u) => !assigned.has(u.id) && rested(u));
    const workedYesterday = (u) => (S.st.get(u.id).lastWork === n - 1 ? 1 : 0);
    const notDayYesterday = (u) => (S.st.get(u.id).lastDay === n - 1 ? 0 : 1);
    const streak = (u) => (S.st.get(u.id).lastWork === n - 1 ? S.st.get(u.id).streak : 0);
    const by = (...keys) => (a, b) => {
      for (const k of keys) { const d = k(a) - k(b); if (d) return d; }
      return idx.get(a.id) - idx.get(b.id);
    };
    const st = (k) => (u) => S.st.get(u.id)[k];

    // 1) La noche va primero a quien hizo día ayer: mantiene el ritmo día → noche → libre.
    const rhythmN = pool.filter((u) => !notDayYesterday(u)).sort(by(streak, st("nights"), st("total"))).slice(0, Math.max(0, needN));
    for (const u of rhythmN) assigned.set(u.id, "N");
    pool = pool.filter((u) => !assigned.has(u.id));
    // 2) El día, a quien viene descansado; si nadie lo está, a quien lleve menos días seguidos.
    const takeD = pool.slice().sort(by(workedYesterday, streak, st("total"), st("days"))).slice(0, Math.max(0, needD));
    for (const u of takeD) assigned.set(u.id, "D");
    pool = pool.filter((u) => !assigned.has(u.id));
    // 3) Las noches que falten, a quien lleve menos noches.
    const restN = pool.slice().sort(by(streak, st("nights"), st("total"))).slice(0, Math.max(0, needN - rhythmN.length));
    for (const u of restN) assigned.set(u.id, "N");
    const takeN = [...rhythmN, ...restN];

    const missD = Math.max(0, needD - takeD.length), missN = Math.max(0, needN - takeN.length);
    if (missD || missN) S.gaps.set(n, { D: missD, N: missN });

    const day = new Map();
    for (const u of present) day.set(u.id, assigned.get(u.id) || "L");
    for (const [id, sh] of assigned) if (!day.has(id)) day.set(id, sh); // cambios a personas fuera de la rotación
    for (const [id, sh] of day) {
      const s = S.st.get(id);
      if (!s || sh === "L") continue;
      s.streak = s.lastWork === n - 1 ? s.streak + 1 : 1;
      s.total++;
      s.lastWork = n;
      if (sh === "D") { s.days++; s.lastDay = n; }
      else { s.nights++; s.lastNight = n; }
    }
    S.days.set(n, day);
  }
  S.upTo = Math.max(S.upTo, upTo);
}

// Turno efectivo (considera cambios puntuales). Devuelve {shift, override}
export function shiftOf(user, n, ctx) {
  const o = ctx.overrides.get(`${user.id}|${dayStr(n)}`);
  if (o) return { shift: o.shift, override: o };
  return { shift: plannedShift(user, n, ctx), override: null };
}

export function isHoliday(n, ctx) {
  return ctx.holidays.has(dayStr(n)) || (ctx.sundayHoliday && weekday(n) === 6);
}

// Bruto devengado día a día en [from, to] (números de día, inclusive)
export function grossByDay(user, from, to, ctx) {
  const out = { days: [], countD: 0, countN: 0, countWork: 0, hours: 0, countHoliday: 0, gross: 0,
    extraHours: 0, extraAmount: 0, unpaidDays: 0, unpaidAmount: 0, partialHours: 0, partialAmount: 0, countPartial: 0 };
  const basis = payBasis(user, ctx);
  if (basis !== "turno") {
    // Horario semanal. Horas extra = las trabajadas por sobre el horario de ese día
    // (un sábado o un feriado trabajado son extra completos), con recargo de horas extra.
    // Por hora: las horas normales en feriado llevan el recargo de feriado; si una hora es extra
    // y feriado a la vez, se aplica el mayor de los dos recargos (no se suman).
    // Sueldo mensual: se devenga por día calendario (sueldo ÷ días del mes), salvo los días
    // marcados sin goce; las horas extra se pagan aparte al valor hora legal.
    const start = user.start_date ? dayNum(user.start_date) : -Infinity;
    const hv = hourValue(user, ctx);
    const otPct = ctx.overtimePct;
    for (let n = Math.max(from, start); n <= to; n++) {
      const { shift, override } = shiftOf(user, n, ctx);
      const h = shift === "T" ? hoursOf(user, n, ctx) : 0;
      const planned = plannedHours(user, n, ctx);
      const extra = Math.max(0, h - planned);
      const hol = h > 0 && isHoliday(n, ctx);
      let amount, extraAmount, unpaid = 0;
      if (basis === "mensual") {
        const s = dayStr(n);
        const daily = (Number(user.salary) || 0) / daysInMonth(Number(s.slice(0, 4)), Number(s.slice(5, 7)));
        unpaid = override && override.shift === "L" && Number(override.unpaid) && planned > 0 ? daily : 0;
        extraAmount = extra * hv * (1 + otPct / 100);
        amount = daily - unpaid + extraAmount;
      } else {
        extraAmount = extra * hv * (1 + Math.max(otPct, hol ? ctx.holidayPct : 0) / 100);
        amount = (h - extra) * hv * (hol ? 1 + ctx.holidayPct / 100 : 1) + extraAmount;
      }
      if (!h && !amount && !unpaid) continue;
      out.days.push({ n, shift: h ? "T" : shift, hours: h, extra, holiday: hol, amount, unpaid });
      if (h) { out.countWork++; out.hours += h; }
      if (hol) out.countHoliday++;
      if (unpaid) { out.unpaidDays++; out.unpaidAmount += unpaid; }
      out.extraHours += extra;
      out.extraAmount += extraAmount;
      out.gross += amount;
    }
    out.gross = Math.round(out.gross);
    out.hours = Math.round(out.hours * 100) / 100;
    out.extraHours = Math.round(out.extraHours * 100) / 100;
    out.extraAmount = Math.round(out.extraAmount);
    out.unpaidAmount = Math.round(out.unpaidAmount);
    return out;
  }
  for (let n = from; n <= to; n++) {
    const { shift, override } = shiftOf(user, n, ctx);
    // Turno que quedó sin cubrir, pero en el que alcanzó a estar unas horas: se pagan
    // en proporción al valor del turno (valor ÷ horas del turno × horas que estuvo).
    const held = override && Number(override.hours) > 0 ? heldShift(user, n, ctx) : null;
    if (held) {
      const hol = isHoliday(n, ctx);
      const h = Math.min(Number(override.hours), ctx.shiftHours);
      const rate = held === "D" ? Number(user.rate_day) || 0 : Number(user.rate_night) || 0;
      const amount = Math.round((rate * h / ctx.shiftHours) * (hol ? 1 + ctx.holidayPct / 100 : 1));
      out.days.push({ n, shift: held, partial: true, hours: h, holiday: hol, amount });
      out.countPartial++;
      out.partialHours += h;
      out.partialAmount += amount;
      if (hol) out.countHoliday++;
      out.gross += amount;
      continue;
    }
    if (shift !== "D" && shift !== "N") continue;
    const hol = isHoliday(n, ctx);
    const base = shift === "D" ? Number(user.rate_day) || 0 : Number(user.rate_night) || 0;
    const amount = Math.round(base * (hol ? 1 + ctx.holidayPct / 100 : 1));
    out.days.push({ n, shift, holiday: hol, amount });
    if (shift === "D") out.countD++; else out.countN++;
    out.countWork++;
    if (hol) out.countHoliday++;
    out.gross += amount;
  }
  return out;
}

export function impuestoUnico(baseCLP, utm) {
  if (!utm || baseCLP <= 0) return 0;
  const inUtm = baseCLP / utm;
  const row = IUSC_TABLE.find(([max]) => inUtm <= max);
  return Math.max(0, Math.round(baseCLP * row[1] - row[2] * utm));
}

// Descuentos de un mes completo según forma de pago
export function monthlyDeductions(user, gross, ctx) {
  if (user.pay_type === "contrato") {
    const afp = Math.round((gross * (Number(user.afp_pct) || 0)) / 100);
    const salud = Math.round((gross * (Number(user.health_pct) || 0)) / 100);
    const cesantia = user.contract_kind === "indefinido" ? Math.round(gross * 0.006) : 0;
    const impuesto = impuestoUnico(gross - afp - salud - cesantia, ctx.utm);
    return { afp, salud, cesantia, impuesto };
  }
  return { retencion: Math.round((gross * ctx.retencionPct) / 100) };
}

// Resumen de un período: el impuesto y los descuentos se calculan por mes
// calendario completo y se prorratean según el bruto que cae dentro del período.
export function periodSummary(user, from, to, ctx) {
  const detail = grossByDay(user, from, to, ctx);
  const deductions = {};
  let net = 0;
  const byMonth = new Map();
  for (const d of detail.days) {
    const key = dayStr(d.n).slice(0, 7);
    byMonth.set(key, (byMonth.get(key) || 0) + d.amount);
  }
  for (const [key, grossIn] of byMonth) {
    const [y, m] = key.split("-").map(Number);
    const mFrom = dayNum(`${key}-01`);
    const mTo = mFrom + daysInMonth(y, m) - 1;
    const monthGross = grossByDay(user, mFrom, mTo, ctx).gross;
    const ded = monthlyDeductions(user, monthGross, ctx);
    const share = monthGross ? grossIn / monthGross : 0;
    let dedSum = 0;
    for (const [k, v] of Object.entries(ded)) {
      const part = Math.round(v * share);
      deductions[k] = (deductions[k] || 0) + part;
      dedSum += part;
    }
    net += grossIn - dedSum;
  }
  if (user.pay_type === "contrato") {
    for (const k of ["afp", "salud", "cesantia", "impuesto"]) deductions[k] ??= 0;
  } else deductions.retencion ??= 0;
  return { ...detail, deductions, net: Math.round(net), from, to };
}

// ---------- Rangos de período ----------
export const PERIODS = [
  ["dia", "Día"], ["semana", "Semana"], ["quincena", "Quincena"], ["mes", "Mes"], ["anio", "Año"],
];

export function periodRange(type, anchor) {
  const s = dayStr(anchor);
  const y = Number(s.slice(0, 4)), m = Number(s.slice(5, 7)), d = Number(s.slice(8, 10));
  switch (type) {
    case "dia": return [anchor, anchor];
    case "semana": { const f = anchor - weekday(anchor); return [f, f + 6]; }
    case "quincena": {
      const first = dayNum(`${s.slice(0, 7)}-01`);
      return d <= 15 ? [first, first + 14] : [first + 15, first + daysInMonth(y, m) - 1];
    }
    case "anio": return [dayNum(`${y}-01-01`), dayNum(`${y}-12-31`)];
    default: { const first = dayNum(`${s.slice(0, 7)}-01`); return [first, first + daysInMonth(y, m) - 1]; }
  }
}

export function shiftPeriod(type, anchor, dir) {
  const [from, to] = periodRange(type, anchor);
  return dir > 0 ? to + 1 : from - 1;
}

const MONTHS = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];
const MONTHS_SHORT = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];
const DOW = ["lun", "mar", "mié", "jue", "vie", "sáb", "dom"];
export const monthName = (m) => MONTHS[m - 1];
export const dowShort = (i) => DOW[i];

export function fmtDay(n, opts = {}) {
  const s = dayStr(n);
  const txt = `${Number(s.slice(8, 10))} ${MONTHS_SHORT[Number(s.slice(5, 7)) - 1]}`;
  return opts.year ? `${txt} ${s.slice(0, 4)}` : opts.dow ? `${DOW[weekday(n)]} ${txt}` : txt;
}

export function periodLabel(type, from, to) {
  const s = dayStr(from);
  const y = s.slice(0, 4), m = Number(s.slice(5, 7));
  switch (type) {
    case "dia": return fmtDay(from, { dow: true }) + " " + y;
    case "mes": return `${MONTHS[m - 1]} ${y}`;
    case "anio": return y;
    case "quincena": return `${Number(s.slice(8, 10)) === 1 ? "1ª" : "2ª"} quincena de ${MONTHS[m - 1]} ${y}`;
    default: return `${fmtDay(from)} – ${fmtDay(to, { year: true })}`;
  }
}

export const clp = (n) => "$" + Math.round(n || 0).toLocaleString("es-CL");

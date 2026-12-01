// Cálculos de turnos y remuneraciones (sin dependencias, usable en navegador y Node).

export const SHIFT_LABEL = { D: "Día", N: "Noche", L: "Libre" };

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
export function makeContext(settings, overrides) {
  const holidays = new Set(String(settings.holidays || "").split(/\s+/).filter(Boolean));
  const ov = new Map();
  for (const o of overrides || []) ov.set(`${o.user_id}|${o.day}`, o);
  return {
    pattern: settings.pattern,
    cycleStart: dayNum(settings.cycle_start),
    holidays,
    sundayHoliday: settings.sunday_is_holiday === "1",
    holidayPct: Number(settings.holiday_pct) || 0,
    retencionPct: Number(settings.retencion_pct) || 0,
    utm: Number(settings.utm) || 0,
    overrides: ov,
  };
}

// Turno planificado según el patrón (sin cambios puntuales)
export function plannedShift(user, n, ctx) {
  if (user.offset === null || user.offset === undefined) return null;
  if (user.start_date && n < dayNum(user.start_date)) return null;
  const L = ctx.pattern.length;
  const idx = (((n - ctx.cycleStart + user.offset) % L) + L) % L;
  return ctx.pattern[idx];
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
  const out = { days: [], countD: 0, countN: 0, countHoliday: 0, gross: 0 };
  for (let n = from; n <= to; n++) {
    const { shift } = shiftOf(user, n, ctx);
    if (shift !== "D" && shift !== "N") continue;
    const hol = isHoliday(n, ctx);
    const base = shift === "D" ? Number(user.rate_day) || 0 : Number(user.rate_night) || 0;
    const amount = Math.round(base * (hol ? 1 + ctx.holidayPct / 100 : 1));
    out.days.push({ n, shift, holiday: hol, amount });
    if (shift === "D") out.countD++; else out.countN++;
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
  return { ...detail, deductions, net, from, to };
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

import { ClienteSii, ErrorSii, ClaveSiiRechazada, RETENCIONES, parseRut, comunaSiiPorCodigo, aLatin1, LARGO_GLOSA } from "./sii.js";
// Nevalia Turnos — API (Cloudflare Worker + D1)
// Los archivos estáticos de /public los sirve Cloudflare; aquí sólo llegan /api/*.

const SESSION_COOKIE = "ct_session";
const SESSION_DAYS = 30;
const PBKDF2_ITERATIONS = 100000; // máximo permitido en Workers

export const DEFAULT_SETTINGS = {
  team_name: "Nevalia Turnos",
  team_kind: "equipo",          // equipo · personal (una sola persona que lleva sus propios turnos y pagos)
  schedule_mode: "auto",        // auto = generador por reglas · patron = patrón fijo · semanal = horario de oficina
  week_hours: JSON.stringify(["09:00-18:00", "09:00-18:00", "09:00-18:00", "09:00-18:00", "09:00-18:00", "", ""]),
  break_minutes: "60",          // colación no pagada en jornadas de más de 5 horas
  overtime_pct: "50",           // recargo de horas extra (horario semanal)
  day_slots: "1",               // personas en cada turno de día
  night_slots: "1",             // personas en cada turno de noche
  rest_after_night: "1",        // días libres obligatorios después de una noche
  day_start: "08:00",           // hora de inicio del turno de día
  pattern: "DDNNLLLL",          // modo patrón: D = día, N = noche, L = libre
  cycle_start: "2026-01-01",    // inicio de la planificación
  shift_hours: "12",
  retencion_pct: "15.25",       // retención honorarios 2026
  utm: "70000",                 // valor UTM para impuesto único (actualizar mensualmente)
  holiday_pct: "50",            // recargo por trabajar en feriado
  sunday_is_holiday: "0",
  holidays: [
    "2026-01-01", "2026-04-03", "2026-04-04", "2026-05-01", "2026-05-21", "2026-06-21",
    "2026-06-29", "2026-07-16", "2026-08-15", "2026-09-18", "2026-09-19", "2026-10-12",
    "2026-10-31", "2026-11-01", "2026-12-08", "2026-12-25",
    "2027-01-01", "2027-03-26", "2027-03-27", "2027-05-01", "2027-05-21", "2027-06-21",
    "2027-06-28", "2027-07-16", "2027-08-15", "2027-09-18", "2027-09-19", "2027-10-11",
    "2027-10-31", "2027-11-01", "2027-12-08", "2027-12-25",
  ].join("\n"),
};

const USER_PUBLIC_FIELDS =
  "id, team_id, username, name, role, in_rotation, orden, active, start_date, rate_day, rate_night, " +
  "pay_type, afp_name, afp_pct, health_pct, contract_kind, pay_basis, rate_hour, salary, week_hours, must_change_pw, tour_seen, rut, sii_rechazos";

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    // Siempre por HTTPS: la cookie de sesión es Secure y por http:// el navegador no la guarda
    // (se creaba la cuenta pero quedaba "sesión expirada"). 308 conserva el método (POST incluido).
    // En `wrangler dev` la URL llega reescrita al dominio real: se reconoce por LOCAL_DEV (archivo .dev.vars, no se sube).
    const local = env.LOCAL_DEV === "1" || url.hostname === "localhost" || url.hostname === "127.0.0.1";
    if (url.protocol === "http:" && !local) {
      url.protocol = "https:";
      return Response.redirect(url.toString(), 308);
    }
    if (!url.pathname.startsWith("/api/")) {
      const res = await env.ASSETS.fetch(request);
      if (local) return res;
      const out = new Response(res.body, res);
      out.headers.set("strict-transport-security", "max-age=31536000");
      return out;
    }
    try {
      return await route(request, env, url);
    } catch (err) {
      if (err instanceof HttpError) return json({ error: err.message }, err.status);
      console.error(err);
      return json({ error: "Error interno del servidor." }, 500);
    }
  },
};

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...headers },
  });
}

async function body(request) {
  try { return await request.json(); } catch { throw new HttpError(400, "Solicitud inválida."); }
}

// ---------- Rutas ----------

async function route(request, env, url) {
  const path = url.pathname.replace(/\/+$/, "");
  const method = request.method;
  const db = env.DB;

  // Cualquiera puede crear su propio equipo (y queda como su administrador) o usar la app sólo para sí.
  // El uso personal es un "equipo" de una persona: mismas tablas, la interfaz esconde lo del equipo.
  if (path === "/api/signup" && method === "POST") {
    const b = await body(request);
    const { username, name, password } = cleanCredentials(b, true);
    const personal = b.kind === "personal";
    const teamName = personal ? name : str(b.team_name, 60);
    if (!teamName) throw new HttpError(400, "Ponle un nombre al equipo.");
    await usernameFree(db, username);
    const team = await db.prepare("INSERT INTO teams DEFAULT VALUES").run();
    const teamId = team.meta.last_row_id;
    const { hash, salt } = await hashPassword(password);
    const res = await db.prepare(
      `INSERT INTO users (team_id, username, name, pass_hash, salt, role, in_rotation, start_date)
       VALUES (?, ?, ?, ?, ?, 'admin', ?, ?)`
    ).bind(teamId, username, name, hash, salt, personal || b.in_rotation ? 1 : 0, today()).run();
    const initial = { team_name: teamName, cycle_start: today() };
    if (personal) {
      initial.team_kind = "personal";
      // Una persona sola no se reparte turnos: sigue un patrón propio o un horario de oficina.
      initial.schedule_mode = b.work === "oficina" ? "semanal" : "patron";
    }
    await saveSettings(db, teamId, initial);
    return createSession(db, res.meta.last_row_id, json({ ok: true }));
  }

  if (path === "/api/login" && method === "POST") {
    const b = await body(request);
    const username = str(b.username, 40).toLowerCase();
    const password = typeof b.password === "string" ? b.password : "";
    const user = await db.prepare("SELECT id, pass_hash, salt, active FROM users WHERE username = ?")
      .bind(username).first();
    const ok = user && user.active && (await verifyPassword(password, user.salt, user.pass_hash));
    if (!ok) throw new HttpError(401, "Usuario o contraseña incorrectos.");
    return createSession(db, user.id, json({ ok: true }));
  }

  if (path === "/api/logout" && method === "POST") {
    const token = getCookie(request, SESSION_COOKIE);
    if (token) await db.prepare("DELETE FROM sessions WHERE token_hash = ?").bind(await sha256(token)).run();
    return json({ ok: true }, 200, { "set-cookie": cookie("", 0) });
  }

  // ---- Todo lo siguiente requiere sesión ----
  const me = await currentUser(request, db);
  if (!me) throw new HttpError(401, "Tu sesión expiró. Vuelve a ingresar.");
  const isAdmin = me.role === "admin";
  const teamId = me.team_id;
  // Verifica que la persona pertenezca al equipo de quien hace la solicitud.
  const ownUser = async (id) => {
    const row = await db.prepare("SELECT id FROM users WHERE id = ? AND team_id = ?").bind(Number(id), teamId).first();
    if (!row) throw new HttpError(404, "Esa persona no está en tu equipo.");
    return row.id;
  };

  if (path === "/api/bootstrap" && method === "GET") {
    const settings = await loadSettings(db, teamId);
    const users = (await db.prepare(
      `SELECT ${USER_PUBLIC_FIELDS} FROM users WHERE team_id = ? ORDER BY orden, id`
    ).bind(teamId).all()).results;
    const offsets = rotationOffsets(users, settings.pattern.length);
    const team = users
      .filter((u) => isAdmin || u.active)
      .map((u) => isAdmin || u.id === me.id
        ? { ...u, offset: offsets[u.id] ?? null }
        : { id: u.id, name: u.name, in_rotation: u.in_rotation, active: u.active, start_date: u.start_date, week_hours: u.week_hours, offset: offsets[u.id] ?? null });
    const payments = (isAdmin
      ? await db.prepare(
        `SELECT p.* FROM payments p JOIN users u ON u.id = p.user_id WHERE u.team_id = ? ORDER BY p.pay_date DESC, p.id DESC`
      ).bind(teamId).all()
      : await db.prepare("SELECT * FROM payments WHERE user_id = ? ORDER BY pay_date DESC, id DESC").bind(me.id).all()
    ).results;
    const overrides = (await db.prepare(
      "SELECT o.user_id, o.day, o.shift, o.hours, o.unpaid, o.hold, o.note FROM overrides o JOIN users u ON u.id = o.user_id WHERE u.team_id = ?"
    ).bind(teamId).all()).results;
    const receptores = (await db.prepare("SELECT id, rut, nombre, domicilio, comuna, retiene FROM receptores WHERE user_id = ? ORDER BY nombre").bind(me.id).all()).results;
    const boletas = (await db.prepare(
      `SELECT id, folio, codigo_barras, fecha_boleta, fecha_emision, receptor_rut, receptor_nombre, glosa, monto, retencion, retiene, desde, hasta,
              pdf IS NOT NULL AS tiene_pdf FROM boletas WHERE user_id = ? ORDER BY fecha_boleta DESC, id DESC`
    ).bind(me.id).all()).results;
    return json({ me: { ...me, offset: offsets[me.id] ?? null }, settings, team, payments, overrides, receptores, boletas });
  }

  if (path === "/api/me" && method === "PUT") {
    const b = await body(request);
    const p = payFields(b);
    await db.prepare(
      `UPDATE users SET pay_type = ?, afp_name = ?, afp_pct = ?, health_pct = ?, contract_kind = ? WHERE id = ?`
    ).bind(p.pay_type, p.afp_name, p.afp_pct, p.health_pct, p.contract_kind, me.id).run();
    return json({ ok: true });
  }

  if (path === "/api/me/password" && method === "POST") {
    const b = await body(request);
    const row = await db.prepare("SELECT pass_hash, salt FROM users WHERE id = ?").bind(me.id).first();
    if (!(await verifyPassword(String(b.current || ""), row.salt, row.pass_hash)))
      throw new HttpError(400, "La contraseña actual no coincide.");
    const next = String(b.next || "");
    if (next.length < 8) throw new HttpError(400, "La nueva contraseña debe tener al menos 8 caracteres.");
    const { hash, salt } = await hashPassword(next);
    await db.prepare("UPDATE users SET pass_hash = ?, salt = ?, must_change_pw = 0 WHERE id = ?")
      .bind(hash, salt, me.id).run();
    return json({ ok: true });
  }

  // Tutorial: se marca visto al terminarlo u omitirlo, para que no vuelva a aparecer solo en otro dispositivo.
  if (path === "/api/me/tour" && method === "POST") {
    await db.prepare("UPDATE users SET tour_seen = 1 WHERE id = ?").bind(me.id).run();
    return json({ ok: true });
  }

  // ---- Boletas de honorarios (cada persona emite las suyas, con su propia Clave Tributaria) ----
  if (path === "/api/receptores" && method === "POST") {
    const r = cleanReceptor(await body(request));
    const res = await db.prepare("INSERT INTO receptores (user_id, rut, nombre, domicilio, comuna, retiene) VALUES (?, ?, ?, ?, ?, ?)")
      .bind(me.id, r.rut, r.nombre, r.domicilio, r.comuna, r.retiene).run();
    return json({ ok: true, id: res.meta.last_row_id });
  }
  const recMatch = path.match(/^\/api\/receptores\/(\d+)$/);
  if (recMatch) {
    const id = Number(recMatch[1]);
    const own = await db.prepare("SELECT id FROM receptores WHERE id = ? AND user_id = ?").bind(id, me.id).first();
    if (!own) throw new HttpError(404, "No encontramos a quien te paga.");
    if (method === "PUT") {
      const r = cleanReceptor(await body(request));
      await db.prepare("UPDATE receptores SET rut = ?, nombre = ?, domicilio = ?, comuna = ?, retiene = ? WHERE id = ?")
        .bind(r.rut, r.nombre, r.domicilio, r.comuna, r.retiene, id).run();
      return json({ ok: true });
    }
    if (method === "DELETE") {
      await db.prepare("DELETE FROM receptores WHERE id = ?").bind(id).run();
      return json({ ok: true });
    }
  }
  const pdfMatch = path.match(/^\/api\/boletas\/(\d+)\/pdf$/);
  if (pdfMatch && method === "GET") {
    const row = await db.prepare("SELECT folio, pdf FROM boletas WHERE id = ? AND user_id = ?").bind(Number(pdfMatch[1]), me.id).first();
    if (!row || !row.pdf) throw new HttpError(404, "No tenemos el PDF de esa boleta. Puedes bajarlo desde sii.cl.");
    return new Response(new Uint8Array(row.pdf), {
      headers: { "content-type": "application/pdf", "content-disposition": `inline; filename="boleta-${row.folio}.pdf"`, "cache-control": "private, no-store" },
    });
  }
  if ((path === "/api/boletas/revisar" || path === "/api/boletas/emitir") && method === "POST") {
    return boletaSii(db, me, await body(request), path.endsWith("emitir"));
  }

  // ---- Administración ----
  if (!isAdmin) throw new HttpError(403, "Sólo un administrador puede hacer esto.");

  if (path === "/api/users" && method === "POST") {
    if ((await loadSettings(db, teamId)).team_kind === "personal")
      throw new HttpError(400, "Estás en uso personal. Para sumar personas, pásate a equipo en Ajustes.");
    const b = await body(request);
    const { username, name, password } = cleanCredentials(b, true);
    await usernameFree(db, username);
    const f = userFields(b);
    const p = payFields(b);
    const { hash, salt } = await hashPassword(password);
    const max = await db.prepare("SELECT COALESCE(MAX(orden), -1) AS m FROM users WHERE team_id = ?").bind(teamId).first();
    await db.prepare(
      `INSERT INTO users (team_id, username, name, pass_hash, salt, role, in_rotation, orden, active, start_date,
         rate_day, rate_night, pay_type, afp_name, afp_pct, health_pct, contract_kind,
         pay_basis, rate_hour, salary, week_hours, must_change_pw)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`
    ).bind(teamId, username, name, hash, salt, f.role, f.in_rotation, max.m + 1, f.start_date,
      f.rate_day, f.rate_night, p.pay_type, p.afp_name, p.afp_pct, p.health_pct, p.contract_kind,
      f.pay_basis, f.rate_hour, f.salary, f.week_hours).run();
    return json({ ok: true });
  }

  if (path === "/api/users/order" && method === "POST") {
    const b = await body(request);
    if (!Array.isArray(b.ids)) throw new HttpError(400, "Orden inválido.");
    const stmts = b.ids.map((id, i) => db.prepare("UPDATE users SET orden = ? WHERE id = ? AND team_id = ?").bind(i, Number(id), teamId));
    if (stmts.length) await db.batch(stmts);
    return json({ ok: true });
  }

  let m = path.match(/^\/api\/users\/(\d+)$/);
  if (m && method === "PUT") {
    const id = await ownUser(m[1]);
    const b = await body(request);
    const name = str(b.name, 80);
    if (!name) throw new HttpError(400, "El nombre es obligatorio.");
    const f = userFields(b);
    const p = payFields(b);
    if (id === me.id && f.role !== "admin") throw new HttpError(400, "No puedes quitarte el rol de administrador.");
    const active = b.active === false || b.active === 0 ? 0 : 1;
    if (id === me.id && !active) throw new HttpError(400, "No puedes desactivar tu propia cuenta.");
    await db.prepare(
      `UPDATE users SET name = ?, role = ?, in_rotation = ?, active = ?, start_date = ?, rate_day = ?, rate_night = ?,
         pay_type = ?, afp_name = ?, afp_pct = ?, health_pct = ?, contract_kind = ?,
         pay_basis = ?, rate_hour = ?, salary = ?, week_hours = ? WHERE id = ?`
    ).bind(name, f.role, f.in_rotation, active, f.start_date, f.rate_day, f.rate_night,
      p.pay_type, p.afp_name, p.afp_pct, p.health_pct, p.contract_kind,
      f.pay_basis, f.rate_hour, f.salary, f.week_hours, id).run();
    if (b.password) {
      const pw = String(b.password);
      if (pw.length < 8) throw new HttpError(400, "La contraseña debe tener al menos 8 caracteres.");
      const { hash, salt } = await hashPassword(pw);
      await db.prepare("UPDATE users SET pass_hash = ?, salt = ?, must_change_pw = 1 WHERE id = ?").bind(hash, salt, id).run();
      await db.prepare("DELETE FROM sessions WHERE user_id = ?").bind(id).run();
    }
    if (!active) await db.prepare("DELETE FROM sessions WHERE user_id = ?").bind(id).run();
    return json({ ok: true });
  }

  if (m && method === "DELETE") {
    const id = await ownUser(m[1]);
    if (id === me.id) throw new HttpError(400, "No puedes eliminar tu propia cuenta.");
    await db.batch([
      db.prepare("DELETE FROM sessions WHERE user_id = ?").bind(id),
      db.prepare("DELETE FROM payments WHERE user_id = ?").bind(id),
      db.prepare("DELETE FROM overrides WHERE user_id = ?").bind(id),
      db.prepare("DELETE FROM users WHERE id = ?").bind(id),
    ]);
    return json({ ok: true });
  }

  if (path === "/api/settings" && method === "PUT") {
    const b = await body(request);
    const s = {};
    if (b.team_name !== undefined) s.team_name = str(b.team_name, 60) || DEFAULT_SETTINGS.team_name;
    const current = await loadSettings(db, teamId);
    if (b.team_kind !== undefined) {
      s.team_kind = b.team_kind === "personal" ? "personal" : "equipo";
      if (s.team_kind === "personal") {
        const n = await db.prepare("SELECT COUNT(*) n FROM users WHERE team_id = ?").bind(teamId).first();
        if (n.n > 1) throw new HttpError(400, "Para volver a uso personal no puede haber otras personas en el equipo.");
      } else if (current.team_kind === "personal" && !str(b.team_name, 60)) {
        throw new HttpError(400, "Ponle un nombre al equipo.");
      }
    }
    if (b.pattern !== undefined && b.pattern !== "") {
      const pat = String(b.pattern).toUpperCase().replace(/[^DNL]/g, "");
      if (pat.length < 2 || pat.length > 60) throw new HttpError(400, "El patrón debe tener entre 2 y 60 letras D, N o L.");
      if (!/[DN]/.test(pat)) throw new HttpError(400, "El patrón debe incluir al menos un turno de día o de noche.");
      s.pattern = pat;
    }
    if (b.cycle_start !== undefined) s.cycle_start = dateOrThrow(b.cycle_start, "Fecha de inicio inválida.");
    if (b.schedule_mode !== undefined) s.schedule_mode = ["patron", "semanal"].includes(b.schedule_mode) ? b.schedule_mode : "auto";
    // En uso personal no hay a quién repartir turnos: el modo automático pasa a patrón fijo.
    if ((s.team_kind ?? current.team_kind) === "personal" && (s.schedule_mode ?? current.schedule_mode) === "auto") s.schedule_mode = "patron";
    if (b.week_hours !== undefined) {
      s.week_hours = cleanWeek(b.week_hours);
      if (!JSON.parse(s.week_hours).some(Boolean)) throw new HttpError(400, "El horario semanal debe tener al menos un día de trabajo.");
    }
    for (const [k, max] of [["day_slots", 10], ["night_slots", 10], ["rest_after_night", 3], ["break_minutes", 180]]) {
      if (b[k] !== undefined) {
        const n = Number(b[k]);
        if (!Number.isInteger(n) || n < 0 || n > max) throw new HttpError(400, `El valor de ${k} debe ser un entero entre 0 y ${max}.`);
        s[k] = String(n);
      }
    }
    if ((s.day_slots ?? "1") === "0" && (s.night_slots ?? "1") === "0")
      throw new HttpError(400, "Debe haber al menos una persona por turno de día o de noche.");
    if (b.day_start !== undefined) {
      if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(String(b.day_start))) throw new HttpError(400, "Hora de inicio inválida (usa HH:MM).");
      s.day_start = String(b.day_start);
    }
    for (const k of ["shift_hours", "retencion_pct", "utm", "holiday_pct", "overtime_pct"]) {
      if (b[k] !== undefined) {
        const n = Number(b[k]);
        if (!Number.isFinite(n) || n < 0) throw new HttpError(400, `Valor inválido en ${k}.`);
        s[k] = String(n);
      }
    }
    if (b.sunday_is_holiday !== undefined) s.sunday_is_holiday = b.sunday_is_holiday ? "1" : "0";
    if (b.holidays !== undefined) {
      const days = String(b.holidays).split(/[\s,;]+/).filter(Boolean);
      for (const d of days) if (!isDate(d)) throw new HttpError(400, `Feriado con fecha inválida: ${d}`);
      s.holidays = [...new Set(days)].sort().join("\n");
    }
    await saveSettings(db, teamId, s);
    return json({ ok: true });
  }

  if (path === "/api/payments" && method === "POST") {
    const b = await body(request);
    if (!Number(b.user_id)) throw new HttpError(400, "Selecciona a quién se le pagó.");
    const userId = await ownUser(b.user_id);
    const amount = Math.round(Number(b.amount));
    if (!Number.isFinite(amount) || amount <= 0) throw new HttpError(400, "El monto debe ser mayor a cero.");
    const day = dateOrThrow(b.pay_date, "Fecha de pago inválida.");
    await db.prepare("INSERT INTO payments (user_id, pay_date, amount, note, created_by) VALUES (?, ?, ?, ?, ?)")
      .bind(userId, day, amount, str(b.note, 200), me.id).run();
    return json({ ok: true });
  }

  m = path.match(/^\/api\/payments\/(\d+)$/);
  if (m && method === "DELETE") {
    await db.prepare(
      "DELETE FROM payments WHERE id = ? AND user_id IN (SELECT id FROM users WHERE team_id = ?)"
    ).bind(Number(m[1]), teamId).run();
    return json({ ok: true });
  }

  if (path === "/api/overrides" && method === "PUT") {
    const b = await body(request);
    const userId = await ownUser(b.user_id);
    const day = dateOrThrow(b.day, "Fecha inválida.");
    if (!b.shift) {
      await db.prepare("DELETE FROM overrides WHERE user_id = ? AND day = ?").bind(userId, day).run();
    } else {
      const shift = String(b.shift).toUpperCase();
      if (!["D", "N", "L", "T"].includes(shift)) throw new HttpError(400, "Turno inválido.");
      let hours = null;
      // Horas: las de un día de horario semanal, o las que alcanzó a estar en un turno que quedó sin cubrir.
      if ((shift === "T" || (shift === "L" && b.hold)) && b.hours !== undefined && b.hours !== null && b.hours !== "") {
        hours = Number(b.hours);
        if (!Number.isFinite(hours) || hours <= 0 || hours > 24) throw new HttpError(400, "Las horas deben estar entre 0 y 24.");
        hours = Math.round(hours * 100) / 100;
      }
      const unpaid = shift === "L" && b.unpaid ? 1 : 0;
      // hold: el cambio no reorganiza el resto del calendario (en un libre, el turno queda sin cubrir).
      const hold = shift !== "T" && b.hold ? 1 : 0;
      await db.prepare(
        `INSERT INTO overrides (user_id, day, shift, hours, unpaid, hold, note) VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(user_id, day) DO UPDATE SET shift = excluded.shift, hours = excluded.hours, unpaid = excluded.unpaid, hold = excluded.hold, note = excluded.note`
      ).bind(userId, day, shift, hours, unpaid, hold, str(b.note, 120)).run();
    }
    return json({ ok: true });
  }

  // Ausencia por rango (vacaciones, permisos, licencias): marca libres los días indicados,
  // o borra todos los cambios de la persona entre dos fechas.
  if (path === "/api/overrides/range" && method === "POST") {
    const b = await body(request);
    const userId = await ownUser(b.user_id);
    const from = dateOrThrow(b.from, "Fecha de inicio inválida.");
    const to = dateOrThrow(b.to, "Fecha de término inválida.");
    if (to < from) throw new HttpError(400, "La fecha de término es anterior a la de inicio.");
    if ((Date.parse(to) - Date.parse(from)) / 86400000 > 366) throw new HttpError(400, "El rango no puede superar un año.");
    if (b.clear) {
      const r = await db.prepare("DELETE FROM overrides WHERE user_id = ? AND day BETWEEN ? AND ?").bind(userId, from, to).run();
      return json({ ok: true, changed: r.meta.changes });
    }
    const days = Array.isArray(b.days) ? [...new Set(b.days)] : [];
    for (const d of days) if (!isDate(d) || d < from || d > to) throw new HttpError(400, `Día fuera del rango: ${d}`);
    if (!days.length) throw new HttpError(400, "No hay días que marcar en ese rango.");
    const unpaid = b.unpaid ? 1 : 0;
    const hold = b.hold ? 1 : 0;
    const note = str(b.note, 120);
    await db.batch(days.map((d) => db.prepare(
      `INSERT INTO overrides (user_id, day, shift, hours, unpaid, hold, note) VALUES (?, ?, 'L', NULL, ?, ?, ?)
       ON CONFLICT(user_id, day) DO UPDATE SET shift = 'L', hours = NULL, unpaid = excluded.unpaid, hold = excluded.hold, note = excluded.note`
    ).bind(userId, d, unpaid, hold, note)));
    return json({ ok: true, changed: days.length });
  }

  throw new HttpError(404, "Ruta no encontrada.");
}

// ---------- Reparto justo ----------
// Todos usan el mismo patrón; cada integrante de la rotación parte desfasado
// en partes iguales del ciclo: desfase_i = round(i * largo / N).
export function rotationOffsets(users, cycleLength) {
  const members = users.filter((u) => u.active && u.in_rotation);
  const n = members.length;
  const out = {};
  members.forEach((u, i) => { out[u.id] = Math.round((i * cycleLength) / n) % cycleLength; });
  return out;
}

// ---------- Validación ----------

function cleanReceptor(b) {
  const rut = parseRut(b.rut);
  if (!rut) throw new HttpError(400, "El RUT de quien te paga no es válido. Revisa el dígito verificador.");
  const nombre = str(b.nombre, 50), domicilio = str(b.domicilio, 100);
  if (!nombre) throw new HttpError(400, "Escribe el nombre o razón social de quien te paga.");
  if (!domicilio) throw new HttpError(400, "Escribe el domicilio de quien te paga: el SII lo exige.");
  if (!comunaSiiPorCodigo(b.comuna)) throw new HttpError(400, "Elige la comuna de quien te paga.");
  return { rut: `${rut.cuerpo}-${rut.dv}`, nombre, domicilio, comuna: Number(b.comuna), retiene: b.retiene === false || b.retiene === 0 || b.retiene === "0" ? 0 : 1 };
}

// Revisa (vista previa del SII, sin emitir) o emite una boleta. La clave llega en el pedido, se usa
// para entrar al SII y se descarta: no se guarda ni se escribe en ningún registro.
async function boletaSii(db, me, b, emitir) {
  const rutEmisor = parseRut(b.rut);
  if (!rutEmisor) throw new HttpError(400, "Tu RUT no es válido. Revisa el dígito verificador.");
  const clave = typeof b.clave === "string" ? b.clave : "";
  if (!clave) throw new HttpError(400, "Escribe tu Clave Tributaria del SII.");
  const rec = await db.prepare("SELECT * FROM receptores WHERE id = ? AND user_id = ?").bind(Number(b.receptor_id), me.id).first();
  if (!rec) throw new HttpError(400, "Elige quién te paga.");
  const [cuerpo, dv] = rec.rut.split("-");
  const fecha = dateOrThrow(b.fecha, "Fecha de la boleta inválida.");
  const monto = Number(b.monto);
  const glosa = aLatin1(str(b.glosa, 200));
  if (glosa.length > LARGO_GLOSA) throw new HttpError(400, `El detalle de la boleta puede tener hasta ${LARGO_GLOSA} caracteres.`);
  const datos = {
    fechaBoleta: fecha, monto, glosa,
    receptor: { rut: { cuerpo, dv }, nombre: rec.nombre, domicilio: rec.domicilio, comuna: comunaSiiPorCodigo(rec.comuna) },
    retencion: rec.retiene ? RETENCIONES.receptor : RETENCIONES.emisor,
    mostrarDescripcion: Boolean(b.mostrar_descripcion),
  };
  const rutTexto = `${rutEmisor.cuerpo}-${rutEmisor.dv}`;
  if (emitir) {
    // Evita emitir dos veces lo mismo por un doble toque o un reintento.
    const dup = await db.prepare(
      "SELECT folio FROM boletas WHERE user_id = ? AND fecha_boleta = ? AND monto = ? AND receptor_rut = ? AND created_at > datetime('now', '-15 minutes')"
    ).bind(me.id, fecha, monto, rec.rut).first();
    if (dup && !b.repetir) throw new HttpError(409, `Hace un momento ya emitiste una boleta igual (folio ${dup.folio}). Si de verdad quieres otra, confírmalo.`);
  }
  const cliente = new ClienteSii();
  let sesion;
  try {
    sesion = await cliente.iniciarSesion(rutEmisor, clave);
  } catch (e) {
    if (e instanceof ClaveSiiRechazada) {
      await db.prepare("UPDATE users SET sii_rechazos = sii_rechazos + 1, rut = ? WHERE id = ?").bind(rutTexto, me.id).run();
      const n = (await db.prepare("SELECT sii_rechazos FROM users WHERE id = ?").bind(me.id).first()).sii_rechazos;
      return json({ error: n >= 2 ? `El SII rechazó la clave ${n} veces seguidas. Un intento fallido más puede bloquearla por una hora: revísala en sii.cl antes de seguir.` : e.message, code: "clave", rechazos: n }, 400);
    }
    return siiError(e);
  }
  await db.prepare("UPDATE users SET sii_rechazos = 0, rut = ? WHERE id = ?").bind(rutTexto, me.id).run();
  try {
    const vista = await cliente.vistaPrevia(sesion, datos);
    if (!emitir) return json({ ok: true, emisor: vista.emisor, borrador: vista.borrador });
    const e = b.esperado || {};
    if (vista.borrador.total !== Number(e.total) || vista.borrador.liquido !== Number(e.liquido) || vista.borrador.retencion !== Number(e.retencion))
      return json({ error: "La vista previa del SII cambió desde que la revisaste. Revísala de nuevo antes de emitir.", code: "vista_previa" }, 409);
    const boleta = await cliente.emitir(sesion, vista);
    // La boleta ya existe en el SII: se guarda antes de intentar bajar el PDF.
    const res = await db.prepare(
      `INSERT INTO boletas (user_id, folio, codigo_barras, fecha_boleta, fecha_emision, receptor_rut, receptor_nombre, glosa, monto, retencion, retiene, desde, hasta)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).bind(me.id, boleta.folio, boleta.codigoBarras, fecha, boleta.fechaEmision, rec.rut, vista.borrador.receptor || rec.nombre, glosa, monto,
      vista.borrador.retencion, vista.borrador.retiene, isDate(b.desde) ? b.desde : null, isDate(b.hasta) ? b.hasta : null).run();
    const id = res.meta.last_row_id;
    let pdf = false;
    try {
      const bytes = await cliente.bajarPdf(sesion, boleta.codigoBarras);
      await db.prepare("UPDATE boletas SET pdf = ? WHERE id = ?").bind(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength), id).run();
      pdf = true;
    } catch { /* la boleta está emitida igual; el PDF se baja desde sii.cl */ }
    return json({ ok: true, boleta: { id, ...boleta, pdf } });
  } catch (e) {
    return siiError(e);
  }
}

function siiError(e) {
  if (e instanceof ErrorSii) return json({ error: e.message, code: e.codigo }, e.codigo === "no_responde" ? 503 : 400);
  console.error(e);
  return json({ error: "No se pudo completar la operación con el SII. No se emitió ninguna boleta.", code: "interno" }, 500);
}

function str(v, max) { return typeof v === "string" ? v.trim().slice(0, max) : ""; }
function isDate(s) { return typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s) && !isNaN(Date.parse(s + "T00:00:00Z")); }
function dateOrThrow(s, msg) { if (!isDate(s)) throw new HttpError(400, msg); return s; }
function today() { return new Date().toISOString().slice(0, 10); }

function cleanCredentials(b, requirePassword) {
  const username = str(b.username, 40).toLowerCase();
  const name = str(b.name, 80);
  const password = typeof b.password === "string" ? b.password : "";
  if (!/^[a-z0-9._-]{3,40}$/.test(username))
    throw new HttpError(400, "El usuario debe tener 3 a 40 caracteres: letras, números, punto, guion o guion bajo.");
  if (!name) throw new HttpError(400, "El nombre es obligatorio.");
  if (requirePassword && password.length < 8) throw new HttpError(400, "La contraseña debe tener al menos 8 caracteres.");
  return { username, name, password };
}

function userFields(b) {
  const rate = (v) => { const n = Math.round(Number(v)); return Number.isFinite(n) && n >= 0 ? n : 0; };
  return {
    role: b.role === "admin" ? "admin" : "worker",
    in_rotation: b.in_rotation === false || b.in_rotation === 0 ? 0 : 1,
    start_date: isDate(b.start_date) ? b.start_date : today(),
    rate_day: rate(b.rate_day),
    rate_night: rate(b.rate_night),
    pay_basis: ["hora", "mensual"].includes(b.pay_basis) ? b.pay_basis : "turno",
    rate_hour: rate(b.rate_hour),
    salary: rate(b.salary),
    week_hours: b.week_hours ? cleanWeek(b.week_hours) : "",
  };
}

// Semana de 7 tramos "HH:MM-HH:MM" (o "" si ese día no se trabaja), lunes a domingo.
function cleanWeek(v) {
  let w;
  try { w = typeof v === "string" ? JSON.parse(v) : v; } catch { throw new HttpError(400, "Horario semanal inválido."); }
  if (!Array.isArray(w) || w.length !== 7) throw new HttpError(400, "Horario semanal inválido.");
  const hhmm = /^([01]\d|2[0-3]):[0-5]\d$/;
  return JSON.stringify(w.map((x) => {
    if (!x) return "";
    const [a, b2] = String(x).split("-");
    if (!hhmm.test(a || "") || !hhmm.test(b2 || "") || a === b2) throw new HttpError(400, `Tramo horario inválido: ${x}`);
    return `${a}-${b2}`;
  }));
}

function payFields(b) {
  const pct = (v, def) => { const n = Number(v); return Number.isFinite(n) && n >= 0 && n <= 40 ? n : def; };
  return {
    pay_type: b.pay_type === "contrato" ? "contrato" : "honorarios",
    afp_name: str(b.afp_name, 40) || "Modelo",
    afp_pct: pct(b.afp_pct, 10.58),
    health_pct: pct(b.health_pct, 7),
    contract_kind: b.contract_kind === "plazo_fijo" ? "plazo_fijo" : "indefinido",
  };
}

// ---------- Settings ----------

async function loadSettings(db, teamId) {
  const rows = (await db.prepare("SELECT key, value FROM settings WHERE team_id = ?").bind(teamId).all()).results;
  const s = { ...DEFAULT_SETTINGS };
  for (const r of rows) s[r.key] = r.value;
  return s;
}

async function saveSettings(db, teamId, s) {
  const stmts = Object.entries(s).map(([k, v]) =>
    db.prepare(
      "INSERT INTO settings (team_id, key, value) VALUES (?, ?, ?) ON CONFLICT(team_id, key) DO UPDATE SET value = excluded.value"
    ).bind(teamId, k, String(v)));
  if (stmts.length) await db.batch(stmts);
}

async function usernameFree(db, username) {
  const exists = await db.prepare("SELECT 1 FROM users WHERE username = ?").bind(username).first();
  if (exists) throw new HttpError(409, `El usuario "${username}" ya está en uso. Elige otro.`);
}

// ---------- Sesiones y contraseñas ----------

async function currentUser(request, db) {
  const token = getCookie(request, SESSION_COOKIE);
  if (!token) return null;
  const th = await sha256(token);
  const row = await db.prepare(
    `SELECT ${USER_PUBLIC_FIELDS.split(", ").map((f) => "u." + f).join(", ")}, s.expires_at
     FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ?`
  ).bind(th).first();
  if (!row || !row.active || row.expires_at < Date.now()) {
    if (row) await db.prepare("DELETE FROM sessions WHERE token_hash = ?").bind(th).run();
    return null;
  }
  delete row.expires_at;
  return row;
}

async function createSession(db, userId, response) {
  const token = b64url(crypto.getRandomValues(new Uint8Array(32)));
  const maxAge = SESSION_DAYS * 86400;
  await db.batch([
    db.prepare("DELETE FROM sessions WHERE expires_at < ?").bind(Date.now()),
    db.prepare("INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)")
      .bind(await sha256(token), userId, Date.now() + maxAge * 1000),
  ]);
  response.headers.append("set-cookie", cookie(token, maxAge));
  return response;
}

function cookie(value, maxAge) {
  return `${SESSION_COOKIE}=${value}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAge}`;
}

function getCookie(request, name) {
  const header = request.headers.get("cookie") || "";
  for (const part of header.split(";")) {
    const [k, ...v] = part.trim().split("=");
    if (k === name) return v.join("=");
  }
  return null;
}

async function hashPassword(password, saltB64) {
  const salt = saltB64 ? fromB64url(saltB64) : crypto.getRandomValues(new Uint8Array(16));
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt, iterations: PBKDF2_ITERATIONS }, key, 256);
  return { hash: b64url(new Uint8Array(bits)), salt: b64url(salt) };
}

async function verifyPassword(password, salt, expected) {
  const { hash } = await hashPassword(password, salt);
  if (hash.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < hash.length; i++) diff |= hash.charCodeAt(i) ^ expected.charCodeAt(i);
  return diff === 0;
}

async function sha256(text) {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return b64url(new Uint8Array(d));
}

function b64url(bytes) {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromB64url(s) {
  const bin = atob(s.replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

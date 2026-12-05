// Cliente del portal del SII para emitir boletas de honorarios electrónicas (BHE).
//
// Port del robot de la plataforma Nevalia (telemed-backend, src/modules/boletas/sii/), que va por la
// VÍA DEL CONTRIBUYENTE con la Clave Tributaria del propio profesional: se escribe al emitir y no se
// guarda nunca. El SII no tiene API para BHE; esto opera el formulario web con pedidos HTTP, sin
// navegador. Si el SII cambia el portal, cada lectura lo detecta (PortalSiiCambio) en vez de seguir
// a ciegas: nunca se emite sin haber leído y revisado la vista previa del propio SII.
//
// Diferencias con el de Nevalia:
// - la retención se elige: la clínica u hospital que paga los turnos suele retener (RETRECEPTOR);
//   Nevalia siempre usa la del emisor (RETCONTRIBUYENTE), porque allá el receptor es un paciente;
// - se lee y se deja elegir la «descripción de actividades» que el SII ofrece mostrar junto a los
//   giros de segunda categoría (Nevalia la deja siempre en «no»);
// - Uint8Array en vez de Buffer y la tabla windows-1252 escrita a mano (el Worker no trae ese
//   decodificador).

import { COMUNAS_SII } from "../public/comunas-sii.js";

// ---------- Direcciones ----------
const MENU_DE_BOLETAS = "https://www.sii.cl/servicios_online/1040-1287.html";
const IMT = "https://loa.sii.cl/cgi_IMT/";
export const SII = {
  INGRESO: `https://zeusr.sii.cl/AUT2000/InicioAutenticacion/IngresoRutClave.html?${MENU_DE_BOLETAS}`,
  INICIO_DE_SESION: "https://zeusr.sii.cl/cgi_AUT2000/CAutInicio.cgi",
  RETENCION: `${IMT}TMBECN_ValidaTimbrajeContrib.cgi?modo=1`,
  DATOS: `${IMT}TMBECN_PresentaDatosBoleta.cgi`,
  VISTA_PREVIA: `${IMT}TMBECN_ConfirmaTimbrajeContrib.cgi`,
  EMISION: `${IMT}TMBECN_BoletaHonorariosElectronica.cgi`,
  MARCOS: "https://loa.sii.cl/IMT/pdf/",
  PDF: `${IMT}TMBCOT_ConsultaBoletaPdf.cgi`,
};

const PAUSA_ENTRE_PEDIDOS_MS = 500;
const TIMEOUT_MS = 20_000;
export const LARGO_GLOSA = 100;
export const LARGO_NOMBRE_RECEPTOR = 50;
export const LARGO_DOMICILIO = 100;

// ---------- Errores ----------
export class ErrorSii extends Error {
  constructor(codigo, mensaje) { super(mensaje); this.codigo = codigo; }
}
export class ClaveSiiRechazada extends ErrorSii {
  constructor() { super("clave", "El SII rechazó el RUT o la Clave Tributaria."); }
}
export class SiiNoResponde extends ErrorSii {
  constructor() { super("no_responde", "El SII no está respondiendo. Intenta de nuevo en unos minutos."); }
}
export class SesionSiiVencida extends ErrorSii {
  constructor() { super("sesion", "La sesión del SII se cerró antes de terminar. Intenta de nuevo."); }
}
export class PortalSiiCambio extends ErrorSii {
  constructor(paso) {
    super("portal", `El portal del SII cambió en el paso «${paso}». Por seguridad no se emitió nada; emítela directamente en sii.cl.`);
    this.paso = paso;
  }
}
export class VistaPreviaNoCalza extends ErrorSii {
  constructor(diferencias) {
    super("vista_previa", `La vista previa del SII no calza con lo pedido: ${diferencias.join("; ")}. No se emitió nada.`);
    this.diferencias = diferencias;
  }
}
export class DatosInvalidos extends ErrorSii {
  constructor(problemas) { super("datos", `Revisa los datos de la boleta: ${problemas.join("; ")}.`); }
}

const exigir = (condicion, paso) => { if (!condicion) throw new PortalSiiCambio(paso); };

// ---------- windows-1252 ----------
// 0x80–0x9F son distintos de latin-1; el resto coincide con el código del carácter.
const ALTOS_1252 = [0x20ac, null, 0x201a, 0x0192, 0x201e, 0x2026, 0x2020, 0x2021, 0x02c6, 0x2030, 0x0160, 0x2039, 0x0152, null, 0x017d, null,
  null, 0x2018, 0x2019, 0x201c, 0x201d, 0x2022, 0x2013, 0x2014, 0x02dc, 0x2122, 0x0161, 0x203a, 0x0153, null, 0x017e, 0x0178];
const DE_BYTE = Array.from({ length: 256 }, (_, b) =>
  b >= 0x80 && b <= 0x9f ? (ALTOS_1252[b - 0x80] === null ? String.fromCharCode(b) : String.fromCharCode(ALTOS_1252[b - 0x80])) : String.fromCharCode(b));
const A_BYTE = new Map(DE_BYTE.map((c, b) => [c, b]));
const SEGUROS = /^[A-Za-z0-9\-_.*]$/;

export function decodificar(bytes) {
  let s = "";
  for (let i = 0; i < bytes.length; i += 1) s += DE_BYTE[bytes[i]];
  return s;
}
export const codificable = (texto) => [...texto].every((c) => A_BYTE.has(c));

function codificarCampo(texto, paso) {
  let salida = "";
  for (const c of texto) {
    const byte = A_BYTE.get(c);
    if (c === " ") salida += "+";
    else if (SEGUROS.test(c)) salida += c;
    else if (byte !== undefined) salida += `%${byte.toString(16).toUpperCase().padStart(2, "0")}`;
    else throw new PortalSiiCambio(paso);
  }
  return salida;
}
export const codificarFormulario = (campos, paso = "formulario") =>
  campos.map(([n, v]) => `${codificarCampo(n, paso)}=${codificarCampo(v, paso)}`).join("&");

// ---------- Cookies y pedidos ----------
const enDominio = (host, dominio) => host === dominio || host.endsWith(`.${dominio}`);

export class FrascoSii {
  constructor() { this.cookies = new Map(); }
  guardar(url, lineas) {
    const host = new URL(url).hostname;
    for (const linea of lineas) {
      const [par, ...resto] = linea.split(";");
      const igual = par.indexOf("=");
      if (igual <= 0) continue;
      const nombre = par.slice(0, igual).trim();
      const valor = par.slice(igual + 1).trim();
      const atr = resto.map((a) => a.trim());
      const dom = atr.find((a) => /^domain=/i.test(a));
      const expira = atr.find((a) => /^expires=/i.test(a));
      const dominio = dom ? dom.slice(7).replace(/^\./, "").toLowerCase() : host;
      if (!enDominio(host, dominio)) continue;
      const clave = `${dominio}|${nombre}`;
      const vencida = valor === "" || atr.some((a) => /^max-age=0$/i.test(a)) || (expira !== undefined && Date.parse(expira.slice(8)) < Date.now());
      if (vencida) this.cookies.delete(clave); else this.cookies.set(clave, { dominio, nombre, valor });
    }
  }
  encabezado(url) {
    const host = new URL(url).hostname;
    return [...this.cookies.values()].filter((c) => enDominio(host, c.dominio)).map((c) => `${c.nombre}=${c.valor}`).join("; ");
  }
  tiene(nombre) { return [...this.cookies.values()].some((c) => c.nombre === nombre); }
}

const AGENTE = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36";

function getSetCookie(headers) {
  if (typeof headers.getSetCookie === "function") return headers.getSetCookie();
  const v = headers.get("set-cookie");
  return v ? v.split(/,(?=\s*[^;,=\s]+=)/) : [];
}

export async function pedirSii(transporte, frasco, url, { metodo = "GET", campos, paso = "pedido" } = {}) {
  let actual = new URL(url);
  let cuerpo = campos ? codificarFormulario(campos, paso) : undefined;
  for (let salto = 0; salto <= 10; salto += 1) {
    const h = { "User-Agent": AGENTE, Accept: "text/html,application/xhtml+xml,application/pdf", "Accept-Language": "es-CL,es;q=0.9" };
    const cookie = frasco.encabezado(actual.href);
    if (cookie) h.Cookie = cookie;
    if (cuerpo !== undefined) h["Content-Type"] = "application/x-www-form-urlencoded";
    let r;
    try {
      r = await transporte(actual, { method: metodo, headers: h, body: cuerpo, redirect: "manual", signal: AbortSignal.timeout(TIMEOUT_MS) });
    } catch { throw new SiiNoResponde(); }
    frasco.guardar(actual.href, getSetCookie(r.headers));
    const destino = r.headers.get("location");
    if (r.status >= 300 && r.status < 400 && destino) {
      let sig;
      try { sig = new URL(destino, actual); } catch { sig = null; }
      if (!sig || sig.protocol !== "https:" || !enDominio(sig.hostname, "sii.cl")) throw new PortalSiiCambio("redirección");
      actual = sig; metodo = "GET"; cuerpo = undefined;
      continue;
    }
    let datos;
    try { datos = new Uint8Array(await r.arrayBuffer()); } catch { throw new SiiNoResponde(); }
    return { url: actual.href, estado: r.status, tipo: r.headers.get("content-type"), cuerpo: datos, html: decodificar(datos) };
  }
  throw new PortalSiiCambio("redirecciones");
}

// ---------- Lectura de las páginas (el SII arma todo con document.write y xml_values) ----------
const ATRIBUTO = /([^\s=/>"']+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g;
function atributos(texto) {
  const r = {};
  for (const m of texto.matchAll(ATRIBUTO)) r[m[1].toLowerCase()] = m[2] ?? m[3] ?? m[4] ?? "";
  return r;
}
function textoPlano(html) {
  return html.replace(/<script\b[\s\S]*?<\/script>/gi, " ").replace(/<style\b[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ").replace(/&nbsp;/gi, " ").replace(/&amp;/gi, "&").replace(/\s+/g, " ").trim();
}
export function formularioPorNombre(html, nombre) {
  for (const m of html.matchAll(/<form\b([^>]*)>/gi)) {
    if (atributos(m[1]).name !== nombre) continue;
    const desde = m.index + m[0].length;
    const fin = html.slice(desde).search(/<\\?\/form>/i);
    return fin < 0 ? null : html.slice(desde, desde + fin);
  }
  return null;
}
function radioPorTexto(html, patron) {
  for (const m of html.matchAll(/<input\b([^>]*)>(?=([\s\S]{0,400}))/gi)) {
    const a = atributos(m[1]);
    if ((a.type ?? "").toLowerCase() !== "radio" || !a.name) continue;
    if (patron.test(textoPlano(m[2].split(/<input\b/i)[0]))) return { nombre: a.name, valor: a.value ?? "on" };
  }
  return null;
}
function campoDeEntrada(html, nombre) {
  for (const m of html.matchAll(/<input\b([^>]*)>/gi)) {
    const a = atributos(m[1].replace(/\\'/g, "'"));
    if (a.name === nombre) return a;
  }
  return null;
}
const largoMaximo = (html, nombre) => { const x = campoDeEntrada(html, nombre)?.maxlength; return x ? Number(x) : null; };

const ASIGNACION = /\b(xml_values|arr_\w+)\[\s*'([^']+)'\s*\]\s*=(?!=)\s*/g;
const CAMPO_OCULTO = /CampoOculto\(\s*(["'])([^"']*)\1\s*(\+\s*i\s*)?,\s*/g;

export function variableNumerica(html, nombre) {
  const m = new RegExp(`(?:^|[\\s;{])(?:var\\s+)?${nombre}\\s*=\\s*(\\d+)`).exec(html);
  return m ? Number(m[1]) : null;
}
function leerLiteral(t, desde) {
  const q = t[desde];
  if (q !== '"' && q !== "'") return null;
  let v = "";
  for (let i = desde + 1; i < t.length; i += 1) {
    const c = t[i];
    if (c === "\\") { v += t[i + 1] ?? ""; i += 1; }
    else if (c === q) return { valor: v, fin: i + 1 };
    else if (c === "\n") return null;
    else v += c;
  }
  return null;
}
function leerTermino(t, desde, xml, html) {
  const lit = leerLiteral(t, desde);
  if (lit) return lit;
  const resto = t.slice(desde, desde + 120);
  const ref = /^xml_values\[\s*'([^']+)'\s*\]/.exec(resto);
  if (ref) { const v = xml[ref[1]]; return v === undefined ? null : { valor: v, fin: desde + ref[0].length }; }
  const llamada = /^(uppercase|formatMiles)\(\s*/.exec(resto);
  if (llamada) {
    const interior = leerLiteral(t, desde + llamada[0].length);
    if (!interior) return null;
    const cierre = /^\s*(?:,\s*(['"])[^'"]*\1\s*)?\)/.exec(t.slice(interior.fin, interior.fin + 40));
    if (!cierre) return null;
    return { valor: llamada[1] === "uppercase" ? interior.valor.toUpperCase() : interior.valor, fin: interior.fin + cierre[0].length };
  }
  const variable = /^([A-Za-z_]\w*)\b(?!\s*[[(])/.exec(resto);
  if (variable) { const v = variableNumerica(html, variable[1]); return v === null ? null : { valor: String(v), fin: desde + variable[0].length }; }
  return null;
}
function leerExpresion(t, desde, xml, html) {
  let term = leerTermino(t, desde, xml, html);
  let v = "";
  while (term) {
    v += term.valor;
    const mas = /^\s*\+\s*/.exec(t.slice(term.fin, term.fin + 20));
    if (!mas) return v;
    term = leerTermino(t, term.fin + mas[0].length, xml, html);
  }
  return null;
}
export function asignaciones(html, arreglo = "xml_values") {
  const xml = {};
  const propios = arreglo === "xml_values" ? xml : {};
  for (const m of html.matchAll(ASIGNACION)) {
    const destino = m[1] === "xml_values" ? xml : m[1] === arreglo ? propios : null;
    if (!destino || m[2] in destino) continue;
    const v = leerExpresion(html, m.index + m[0].length, xml, html);
    if (v !== null) destino[m[2]] = v;
  }
  return propios;
}
export const valoresXml = (html) => asignaciones(html, "xml_values");

function filasEscritas(html, nombre, expresion) {
  const m = /^(arr_\w+)\[\s*'([^']*)'\s*\+\s*i\s*\]/.exec(expresion);
  if (!m) return [];
  const filas = variableNumerica(html, "CantidadFilas") ?? 0;
  const valores = asignaciones(html, m[1]);
  const out = [];
  for (let i = 1; i <= filas; i += 1) { const v = valores[`${m[2]}${i}`]; if (v) out.push([`${nombre}${i}`, v]); }
  return out;
}
export function camposOcultosEscritos(html, formulario) {
  const xml = valoresXml(html);
  const frag = formulario === undefined ? html : (formularioPorNombre(html, formulario) ?? "");
  const campos = [];
  for (const m of frag.matchAll(CAMPO_OCULTO)) {
    const desde = m.index + m[0].length;
    if (m[3]) { campos.push(...filasEscritas(html, m[2], frag.slice(desde, desde + 120))); continue; }
    const v = leerExpresion(frag, desde, xml, html);
    if (v) campos.push([m[2], v]);
  }
  return campos;
}

const MARCAS = /[\u0300-\u036f]/g;
export function aLatin1(texto) {
  let s = "";
  for (const c of String(texto).normalize("NFC")) {
    const k = c.codePointAt(0) ?? 0;
    if (k === 0x2013 || k === 0x2014) s += "-";
    else if (k === 0x2018 || k === 0x2019) s += "'";
    else if (k === 0x201c || k === 0x201d) s += '"';
    else if (/\s/.test(c)) s += " ";
    else if (k >= 0x20 && k !== 0x7f && (k < 0x80 || k > 0x9f) && k <= 0xff) s += c;
  }
  return s.replace(/ {2,}/g, " ").trim();
}
export const textoParaSii = (t, largo) => aLatin1(t).slice(0, largo).trim();
const comparable = (t) => String(t).normalize("NFD").replace(MARCAS, "").toUpperCase().replace(/\s+/g, " ").trim();
const valor = (campos, nombre) => campos.find(([n]) => n === nombre)?.[1] ?? null;
const numero = (t) => Number(String(t ?? "").replace(/\./g, ""));

function fechaHoraDeEmision(html) {
  const m = /Fecha\s*\/\s*Hora\s+Emisi.n:\s*(\d{2})\/(\d{2})\/(\d{4})\s+(\d{2}):(\d{2})/.exec(html);
  return m ? `${m[3]}-${m[2]}-${m[1]} ${m[4]}:${m[5]}` : null; // hora de Chile, tal como la imprime el SII
}

// ---------- Comunas ----------
const POR_CODIGO = new Map(COMUNAS_SII.map(([codigo, region, nombre]) => [codigo, { codigo, region, nombre }]));
export const comunaSiiPorCodigo = (codigo) => POR_CODIGO.get(Number(codigo)) ?? null;

// ---------- RUT ----------
export function parseRut(texto) {
  const limpio = String(texto ?? "").replace(/[.\s]/g, "").toUpperCase();
  const m = /^(\d{1,8})-?([\dK])$/.exec(limpio);
  if (!m) return null;
  const cuerpo = String(Number(m[1]));
  let suma = 0, mul = 2;
  for (let i = cuerpo.length - 1; i >= 0; i -= 1) { suma += Number(cuerpo[i]) * mul; mul = mul === 7 ? 2 : mul + 1; }
  const r = 11 - (suma % 11);
  const dv = r === 11 ? "0" : r === 10 ? "K" : String(r);
  return dv === m[2] ? { cuerpo, dv } : null;
}
export const formatoRut = (r) => `${Number(r.cuerpo).toLocaleString("es-CL")}-${r.dv}`;

// ---------- Cliente ----------
const CLAVE_RECHAZADA = "La Clave Tributaria ingresada no es correcta";
const I024 = /\bI024\b|host no definido/i;
const SESION_VENCIDA = /IngresoRutClave|CAutInicio/i;
const FORMULARIO_DE_INGRESO = /cgi_AUT2000\/CAutInicio\.cgi/i;
const CODIGO_DE_BARRAS = /^(\d{8})(\d{5})[0-9A-F]{7}$/i;
const CAMPOS_DE_LOS_DATOS = ["cbo_domicilio", "cbo_dia_boleta", "cbo_mes_boleta", "cbo_anio_boleta", "txt_rut_destinatario", "txt_dv_destinatario",
  "txt_nombres_destinatario", "txt_domicilio_destinatario", "cod_region", "cbo_comuna", "txt_comuna_destinatario", "desc_prestacion_1", "valor_prestacion_1"];
const LARGOS_DE_LOS_DATOS = [["txt_rut_destinatario", 8], ["txt_nombres_destinatario", LARGO_NOMBRE_RECEPTOR], ["txt_domicilio_destinatario", LARGO_DOMICILIO],
  ["desc_prestacion_1", LARGO_GLOSA], ["valor_prestacion_1", 8]];
export const RETENCIONES = { receptor: "RETRECEPTOR", emisor: "RETCONTRIBUYENTE" };

export class ClienteSii {
  constructor(transporte = (url, init) => fetch(url, init), esperar = (ms) => new Promise((r) => setTimeout(r, ms))) {
    this.transporte = transporte;
    this.esperar = esperar;
    this.usados = new WeakSet();
  }

  async pedir(frasco, url, pedido) {
    if (this.usados.has(frasco)) await this.esperar(PAUSA_ENTRE_PEDIDOS_MS);
    this.usados.add(frasco);
    return pedirSii(this.transporte, frasco, url, pedido);
  }
  disponible(r) { if (r.estado >= 500 || I024.test(r.html)) throw new SiiNoResponde(); }
  esIngreso(r) { return SESION_VENCIDA.test(r.url) || FORMULARIO_DE_INGRESO.test(r.html); }
  async enSesion(sesion, url, pedido) {
    const r = await this.pedir(sesion.frasco, url, pedido);
    this.disponible(r);
    if (this.esIngreso(r)) throw new SesionSiiVencida();
    if (r.estado !== 200) throw new PortalSiiCambio(pedido.paso);
    return r;
  }

  // El ingreso NUNCA se reintenta: el SII bloquea la clave tras varios rechazos seguidos.
  async iniciarSesion(rut, clave) {
    if (!codificable(clave)) throw new ClaveSiiRechazada();
    const frasco = new FrascoSii();
    const ingreso = await this.pedir(frasco, SII.INGRESO, { paso: "ingreso" });
    this.disponible(ingreso);
    exigir(ingreso.estado === 200 && FORMULARIO_DE_INGRESO.test(ingreso.html), "ingreso");
    const r = await this.pedir(frasco, SII.INICIO_DE_SESION, {
      paso: "ingreso", metodo: "POST",
      campos: [["rut", rut.cuerpo], ["dv", rut.dv], ["referencia", MENU_DE_BOLETAS], ["411", ""], ["rutcntr", `${rut.cuerpo}-${rut.dv}`], ["clave", clave]],
    });
    this.disponible(r);
    if (r.html.includes(CLAVE_RECHAZADA)) throw new ClaveSiiRechazada();
    exigir(frasco.tiene("RUT_NS"), "ingreso");
    return { frasco, rut: { ...rut } };
  }

  validar(datos) {
    const p = [];
    if (!/^\d{4}-\d{2}-\d{2}$/.test(datos.fechaBoleta)) p.push("la fecha no es válida");
    if (!Number.isInteger(datos.monto) || datos.monto <= 0 || datos.monto > 99_999_999) p.push("el monto debe ser un entero entre 1 y 99.999.999");
    const glosa = aLatin1(datos.glosa);
    if (glosa === "" || glosa.length > LARGO_GLOSA) p.push(`el detalle debe tener entre 1 y ${LARGO_GLOSA} caracteres`);
    if (textoParaSii(datos.receptor.nombre, LARGO_NOMBRE_RECEPTOR) === "") p.push("falta el nombre de quien te paga");
    if (textoParaSii(datos.receptor.domicilio, LARGO_DOMICILIO) === "") p.push("falta el domicilio de quien te paga");
    if (!Object.values(RETENCIONES).includes(datos.retencion)) p.push("falta elegir quién retiene");
    if (![datos.receptor.rut.cuerpo, datos.receptor.rut.dv, datos.receptor.comuna.nombre].every(codificable)) p.push("los datos de quien te paga tienen un carácter que el SII no acepta");
    if (p.length) throw new DatosInvalidos(p);
  }

  // Paso 1 del SII: quién retiene. Devuelve el formulario de datos, que trae los giros del emisor.
  async formularioDeDatos(sesion, retencion) {
    const pag = await this.enSesion(sesion, SII.RETENCION, { paso: "retención" });
    const html = pag.html;
    const ocultos = camposOcultosEscritos(html, "formulario");
    const radio = radioPorTexto(html, retencion === RETENCIONES.emisor ? /contribuyente emisor/i : /receptor de la boleta/i);
    exigir(formularioPorNombre(html, "formulario") !== null && /<form\b[^>]*action="TMBECN_PresentaDatosBoleta\.cgi"/i.test(html) &&
      radio?.nombre === "OptTipoRetencion" && radio.valor === retencion && valor(ocultos, "rut_arrastre") === sesion.rut.cuerpo, "retención");
    const datos = await this.enSesion(sesion, SII.DATOS, { paso: "retención", metodo: "POST", campos: [...ocultos, ["OptTipoRetencion", retencion]] });
    return datos.html;
  }

  // Lo que el SII pondrá en el encabezado: nombre, RUT, giros de 2ª categoría y la descripción opcional.
  emisor(html) {
    const xml = valoresXml(html);
    const descripcion = (xml.glosa_actividad ?? "").trim();
    const conDescripcion = !["", ".", " "].includes(descripcion);
    const ultima = (xml.glosa_ult_boleta ?? "").trim();
    return {
      nombre: (xml.razon_social ?? "").trim(),
      rut: (xml.rut_contribuyente ?? "").trim(),
      giros: (xml.actividades_sda_categoria ?? "").replace(/,\s*$/, "").trim(),
      descripcion: conDescripcion ? descripcion : "",
      // Lo mismo que hace el SII: propone lo que se usó en la boleta anterior.
      mostrarDescripcion: conDescripcion && Number(xml.num_ult_boleta) > 0 && ultima !== "" && ultima !== ".",
      ultimaBoleta: Number(xml.num_ult_boleta) > 0 ? { folio: Number(xml.num_ult_boleta), fecha: (xml.fecha_ult_boleta ?? "").trim() } : null,
    };
  }

  camposDeDatos(html, sesion, datos) {
    const xml = valoresXml(html);
    const direcciones = asignaciones(html, "arr_direcciones");
    const ocultos = camposOcultosEscritos(html, "formulario");
    const filas = Number(campoDeEntrada(html, "cantidad_filas_ingreso")?.value);
    const comunaEmisor = comunaSiiPorCodigo(Number(direcciones.cod_comuna1));
    exigir(comunaEmisor !== null && formularioPorNombre(html, "formulario") !== null && html.includes("presionaBoton('validar')") &&
      CAMPOS_DE_LOS_DATOS.every((n) => html.includes(`name="${n}"`)) && LARGOS_DE_LOS_DATOS.every(([n, l]) => largoMaximo(html, n) === l) &&
      xml.tipo_retencion === datos.retencion && valor(ocultos, "rut_arrastre") === sesion.rut.cuerpo &&
      (variableNumerica(html, "CantidadDirecciones") ?? 0) >= 1 && Boolean(direcciones.iddir1) && filas >= 1, "datos de la boleta");
    const [anio, mes, dia] = datos.fechaBoleta.split("-");
    const { rut, comuna } = datos.receptor;
    const conDescripcion = !["", " ", "."].includes(xml.glosa_actividad ?? "");
    const marca = conDescripcion && datos.mostrarDescripcion ? "si" : "no";
    const campos = [...ocultos.filter(([n]) => n !== "hdn_muestra_glosa"), ["hdn_muestra_glosa", marca], ["cantidad_filas_ingreso", String(filas)]];
    if (conDescripcion) { exigir(html.includes('name="rdb_glosa"'), "datos de la boleta"); campos.push(["rdb_glosa", marca]); }
    campos.push(
      ["cbo_domicilio", direcciones.iddir1], ["txt_comuna", comunaEmisor.nombre], ["txt_telefono", direcciones.fono1 ?? ""], ["txt_fax", direcciones.fax1 ?? ""],
      ["cbo_dia_boleta", dia], ["cbo_mes_boleta", mes], ["cbo_anio_boleta", anio],
      ["txt_rut_destinatario", rut.cuerpo], ["txt_dv_destinatario", rut.dv.toUpperCase()],
      ["txt_nombres_destinatario", textoParaSii(datos.receptor.nombre, LARGO_NOMBRE_RECEPTOR)],
      ["txt_domicilio_destinatario", textoParaSii(datos.receptor.domicilio, LARGO_DOMICILIO)],
      ["cod_region", String(comuna.region)], ["cbo_comuna", String(comuna.codigo)], ["txt_comuna_destinatario", comuna.nombre],
    );
    for (let f = 1; f <= filas; f += 1) campos.push([`desc_prestacion_${f}`, f === 1 ? aLatin1(datos.glosa) : ""], [`valor_prestacion_${f}`, f === 1 ? String(datos.monto) : ""]);
    return campos;
  }

  // Recorre hasta la vista previa del SII (un borrador sin validez) y la revisa contra lo pedido.
  async vistaPrevia(sesion, datos) {
    this.validar(datos);
    const html = await this.formularioDeDatos(sesion, datos.retencion);
    const emisor = this.emisor(html);
    const vista = await this.enSesion(sesion, SII.VISTA_PREVIA, { paso: "datos de la boleta", metodo: "POST", campos: this.camposDeDatos(html, sesion, datos) });
    const campos = camposOcultosEscritos(vista.html, "formulario");
    exigir(vista.html.includes("presionaBoton('confirmar')") && vista.html.includes("xml_values['tipo_retencion']=='RETRECEPTOR'") &&
      ["OptTipoRetencion", "txt_rut_destinatario", "desc_prestacion_1", "valor_prestacion_1"].every((n) => valor(campos, n) !== null) &&
      campos.every(([n, v]) => codificable(n) && codificable(v)), "vista previa");
    const { diferencias, borrador } = revisarVistaPrevia(vista.html, datos);
    if (diferencias.length) throw new VistaPreviaNoCalza(diferencias);
    return { emisor, borrador, campos };
  }

  async emitir(sesion, vista) {
    const r = await this.pedir(sesion.frasco, SII.EMISION, { paso: "emisión", metodo: "POST", campos: vista.campos });
    const xml = valoresXml(r.html);
    if (xml.nombre_archivo === undefined && xml.cod_barras === undefined) {
      this.disponible(r);
      if (this.esIngreso(r)) throw new SiiNoResponde();
      throw new PortalSiiCambio("emisión");
    }
    const archivo = /^bhe_\d+-(\d+)$/.exec(xml.nombre_archivo ?? "");
    const codigo = CODIGO_DE_BARRAS.exec(xml.cod_barras ?? "");
    exigir(archivo && codigo, "emisión");
    const folio = Number(archivo[1]);
    exigir(Number(codigo[2]) === folio && codigo[1] === sesion.rut.cuerpo.padStart(8, "0"), "emisión");
    // Desde aquí la boleta YA EXISTE en el SII: lo que falle después no debe ocultar el folio.
    let fechaEmision = null;
    try {
      const marco = await this.enSesion(sesion, `${SII.MARCOS}${xml.nombre_archivo}.html`, { paso: "emisión" });
      fechaEmision = fechaHoraDeEmision(marco.html);
    } catch { /* el folio y el código de barras bastan para encontrarla */ }
    return { folio, fechaEmision, codigoBarras: xml.cod_barras.toUpperCase() };
  }

  async bajarPdf(sesion, codigoBarras) {
    const q = new URLSearchParams({ txt_codigobarras: codigoBarras, veroriginal: "si", origen: "SEPTIMO", enviar: "si" });
    const r = await this.enSesion(sesion, `${SII.PDF}?${q}`, { paso: "pdf", metodo: "POST", campos: [["origen", "SEPTIMO"], ["txt_codigo_barra", codigoBarras]] });
    exigir(decodificar(r.cuerpo.subarray(0, 5)) === "%PDF-", "pdf");
    return r.cuerpo;
  }
}

const ROTULO_DE_BORRADOR = "ESTE ES UN BORRADOR, NO TIENE NINGUNA VALIDEZ";
const PIE_DE_RETENCION_DEL_EMISOR = "encargado de declarar y enterar el PPM de Segunda Categor";

export function revisarVistaPrevia(html, datos) {
  const xml = valoresXml(html);
  const detalle = asignaciones(html, "arr_detalle_boleta");
  const [anio, mes, dia] = datos.fechaBoleta.split("-").map(Number);
  const { rut, domicilio, comuna } = datos.receptor;
  const d = [];
  const revisar = (ok, texto) => { if (!ok) d.push(texto); };
  revisar(html.includes(ROTULO_DE_BORRADOR), "falta el rótulo de borrador");
  revisar(Number(xml.dia) === dia && Number(xml.mes) === mes && Number(xml.ano) === anio, "la fecha no calza");
  revisar(xml.rut_destinatario === rut.cuerpo && (xml.dv_destinatario ?? "").toUpperCase() === rut.dv.toUpperCase(), "el RUT de quien te paga no calza");
  revisar(comparable(xml.domicilio_destinatario ?? "") === comparable(textoParaSii(domicilio, LARGO_DOMICILIO)), "el domicilio de quien te paga no calza");
  revisar(xml.comuna_destinatario === comuna.nombre, "la comuna de quien te paga no calza");
  revisar(variableNumerica(html, "CantidadFilas") === 1 && detalle.desc_prestacion_2 === undefined, "la boleta no tiene una sola línea");
  revisar(comparable(detalle.desc_prestacion_1 ?? "") === comparable(aLatin1(datos.glosa)), "el texto de la línea no calza");
  revisar(Number(detalle.valor_prestacion_1) === datos.monto, "el monto de la línea no calza");
  revisar(numero(xml.Monto_Boleta) === datos.monto, "el total no calza");
  revisar(xml.sin_destinatario === "NO", "la boleta no lleva destinatario");
  const total = numero(xml.Monto_Boleta), retenido = numero(xml.Monto_Retencion), liquido = numero(xml.Monto_Liquido);
  if (datos.retencion === RETENCIONES.emisor) {
    revisar(xml.tipo_retencion === "RETCONTRIBUYENTE" && xml.es_sociedad_profesionales !== "SI" && html.includes(PIE_DE_RETENCION_DEL_EMISOR), "el pie no es el de la retención del emisor");
  } else {
    revisar(xml.tipo_retencion === "RETRECEPTOR", "la retención no quedó a cargo de quien te paga");
    revisar(Number.isFinite(retenido) && Number.isFinite(liquido) && retenido > 0 && retenido + liquido === total, "la retención y el líquido no suman el total");
  }
  return {
    diferencias: d,
    borrador: {
      receptor: (xml.nombres_apellidos_destinatario ?? xml.nombres_destinatario ?? "").replace(/\s+/g, " ").trim(),
      total,
      retencion: datos.retencion === RETENCIONES.receptor ? retenido : 0,
      liquido: datos.retencion === RETENCIONES.receptor ? liquido : total,
      porcentaje: Number(xml.PorcentajeRetencion) || null,
      retiene: datos.retencion === RETENCIONES.receptor ? "receptor" : "emisor",
    },
  };
}

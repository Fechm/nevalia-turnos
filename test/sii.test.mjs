// Prueba del cliente SII con páginas guardadas del portal (test/paginas-sii, las mismas de telemed-backend).
// No toca el SII. Uso: node test/sii.test.mjs
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import {
  ClienteSii, SII, RETENCIONES, parseRut, ClaveSiiRechazada, VistaPreviaNoCalza, PortalSiiCambio, SiiNoResponde, comunaSiiPorCodigo,
} from "../src/sii.js";

const pagina = (n) => readFileSync(new URL(`./paginas-sii/${n}`, import.meta.url), "utf8");
const a1252 = (s) => Uint8Array.from([...s].map((c) => { const k = c.codePointAt(0); return k <= 0xff ? k : k === 0x2013 ? 0x96 : 0x3f; }));

function transporte(respuestas) {
  const pedidos = [];
  let i = 0;
  const fn = async (url, init) => {
    const esperada = respuestas[i++];
    pedidos.push({ url: url.href, metodo: init.method, cuerpo: init.body ?? "" });
    if (!esperada || esperada.metodo !== init.method || !(typeof esperada.url === "string" ? esperada.url === url.href : esperada.url.test(url.href)))
      throw new Error(`pedido inesperado ${i}: ${init.method} ${url.href}`);
    const h = new Headers();
    for (const [k, v] of esperada.encabezados ?? []) h.append(k, v);
    return new Response(esperada.cuerpo ?? a1252(esperada.html ?? ""), { status: esperada.estado ?? 200, headers: h });
  };
  return { fn, pedidos };
}
const sinEspera = async () => {};
const campos = (cuerpo) => Object.fromEntries(cuerpo.split("&").map((p) => p.split("=").map((x) => decodeURIComponent(x.replace(/\+/g, " ")))));

const INGRESO = [
  { metodo: "GET", url: SII.INGRESO, html: pagina("ingreso.html"), encabezados: [["set-cookie", "TS0161cd2b=f5; path=/"]] },
  { metodo: "POST", url: SII.INICIO_DE_SESION, html: pagina("inicio-aceptado.html"), encabezados: [["set-cookie", "RUT_NS=11111111; domain=.sii.cl; path=/"], ["set-cookie", "TOKEN=t; domain=.sii.cl; path=/"]] },
];
const HASTA_VISTA = (vista = pagina("vista-previa.html")) => [
  { metodo: "GET", url: SII.RETENCION, html: pagina("retencion.html") },
  { metodo: "POST", url: SII.DATOS, html: pagina("datos.html") },
  { metodo: "POST", url: SII.VISTA_PREVIA, html: vista },
];
const RUT = { cuerpo: "11111111", dv: "1" };
const datos = (c = {}) => ({
  fechaBoleta: "2026-11-22",
  receptor: { rut: { cuerpo: "22222222", dv: "2" }, nombre: "Receptor de Prueba", domicilio: "Calle Falsa 123", comuna: { codigo: 13101, region: 13, nombre: "SANTIAGO" } },
  glosa: "Servicios psicologicos", monto: 1000, retencion: RETENCIONES.emisor, mostrarDescripcion: false, ...c,
});

let ok = 0;
async function prueba(nombre, fn) { await fn(); ok += 1; console.log("✔", nombre); }

await prueba("RUT con dígito verificador", () => {
  assert.deepEqual(parseRut("11.111.111-1"), { cuerpo: "11111111", dv: "1" });
  assert.equal(parseRut("11111111-2"), null);
  assert.deepEqual(parseRut("76.086.428-5"), { cuerpo: "76086428", dv: "5" });
  assert.equal(comunaSiiPorCodigo(13101).nombre, "SANTIAGO");
});

await prueba("ingresa con RUT y clave y guarda la sesión", async () => {
  const t = transporte(INGRESO);
  const s = await new ClienteSii(t.fn, sinEspera).iniciarSesion(RUT, "clave");
  assert.ok(s.frasco.tiene("RUT_NS"));
  assert.equal(campos(t.pedidos[1].cuerpo).rutcntr, "11111111-1");
});

await prueba("clave rechazada no se reintenta", async () => {
  const t = transporte([INGRESO[0], { metodo: "POST", url: SII.INICIO_DE_SESION, html: pagina("inicio-rechazado.html") }]);
  await assert.rejects(new ClienteSii(t.fn, sinEspera).iniciarSesion(RUT, "mala"), ClaveSiiRechazada);
  assert.equal(t.pedidos.length, 2);
});

await prueba("I024 = el SII no responde", async () => {
  const t = transporte([{ metodo: "GET", url: SII.INGRESO, html: pagina("i024.html") }]);
  await assert.rejects(new ClienteSii(t.fn, sinEspera).iniciarSesion(RUT, "c"), SiiNoResponde);
});

async function hastaLaVista(c = {}, vista) {
  const t = transporte([...INGRESO, ...HASTA_VISTA(vista)]);
  const cli = new ClienteSii(t.fn, sinEspera);
  const s = await cli.iniciarSesion(RUT, "clave");
  return { t, cli, s, v: await cli.vistaPrevia(s, datos(c)) };
}

await prueba("vista previa: lee los giros y la descripción de actividades", async () => {
  const { v } = await hastaLaVista();
  assert.equal(v.emisor.nombre, "PROFESIONAL DE PRUEBA");
  assert.equal(v.emisor.giros, "OTRAS ACTIVIDADES DE SERVICIOS PERSONALES N.C.P.");
  assert.equal(v.emisor.descripcion, "PSICOLOGO");
  assert.equal(v.emisor.mostrarDescripcion, true);
  assert.equal(v.borrador.total, 1000);
  assert.equal(v.borrador.retiene, "emisor");
});

await prueba("la elección de la descripción viaja al SII", async () => {
  for (const mostrar of [true, false]) {
    const { t } = await hastaLaVista({ mostrarDescripcion: mostrar });
    const enviados = campos(t.pedidos[4].cuerpo);
    assert.equal(enviados.rdb_glosa, mostrar ? "si" : "no");
    assert.equal(enviados.hdn_muestra_glosa, mostrar ? "si" : "no");
    assert.equal(enviados.desc_prestacion_1, "Servicios psicologicos");
    assert.equal(enviados.valor_prestacion_1, "1000");
  }
});

await prueba("elige la retención del receptor en el paso 1", async () => {
  // La página de ejemplo de datos dice RETCONTRIBUYENTE: pedir RETRECEPTOR debe detenerse antes de enviar datos.
  const t = transporte([...INGRESO, ...HASTA_VISTA()]);
  const cli = new ClienteSii(t.fn, sinEspera);
  const s = await cli.iniciarSesion(RUT, "clave");
  await assert.rejects(cli.vistaPrevia(s, datos({ retencion: RETENCIONES.receptor })), PortalSiiCambio);
  assert.equal(campos(t.pedidos[3].cuerpo).OptTipoRetencion, "RETRECEPTOR");
  assert.equal(t.pedidos.length, 4);
});

await prueba("vista previa del receptor que retiene: suma retención + líquido", async () => {
  const datosHtml = pagina("datos.html").replace(`xml_values['tipo_retencion']        = "RETCONTRIBUYENTE";`, `xml_values['tipo_retencion']        = "RETRECEPTOR";`);
  const vista = pagina("vista-previa.html").replace(/xml_values\['tipo_retencion'\]\s*=\s*"RETCONTRIBUYENTE";/, `xml_values['tipo_retencion'] = "RETRECEPTOR";`);
  const t = transporte([...INGRESO, { metodo: "GET", url: SII.RETENCION, html: pagina("retencion.html") }, { metodo: "POST", url: SII.DATOS, html: datosHtml }, { metodo: "POST", url: SII.VISTA_PREVIA, html: vista }]);
  const cli = new ClienteSii(t.fn, sinEspera);
  const s = await cli.iniciarSesion(RUT, "clave");
  const v = await cli.vistaPrevia(s, datos({ retencion: RETENCIONES.receptor }));
  assert.deepEqual([v.borrador.total, v.borrador.retencion, v.borrador.liquido, v.borrador.retiene], [1000, 153, 847, "receptor"]);
});

await prueba("vista previa que no calza no se emite", async () => {
  await assert.rejects(hastaLaVista({ monto: 2000 }), VistaPreviaNoCalza);
});

await prueba("emite: folio, código de barras, hora y PDF", async () => {
  const folioUrl = "https://loa.sii.cl/IMT/pdf/bhe_11111111-123.html";
  const t = transporte([...INGRESO, ...HASTA_VISTA(),
    { metodo: "POST", url: SII.EMISION, html: pagina("boleta-emitida.html") },
    { metodo: "GET", url: folioUrl, html: pagina("boleta-emitida-marco.html") },
    { metodo: "POST", url: /TMBCOT_ConsultaBoletaPdf\.cgi/, cuerpo: a1252("%PDF-1.4 prueba") }]);
  const cli = new ClienteSii(t.fn, sinEspera);
  const s = await cli.iniciarSesion(RUT, "clave");
  const v = await cli.vistaPrevia(s, datos());
  const b = await cli.emitir(s, v);
  assert.deepEqual(b, { folio: 123, fechaEmision: "2026-11-22 14:06", codigoBarras: "1111111100123ABC1234" });
  const pdf = await cli.bajarPdf(s, b.codigoBarras);
  assert.equal(pdf.length, 15);
});

console.log(`\n${ok} pruebas OK`);

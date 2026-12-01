# nevalia-turnos

Sistema de **4to turno**: calendario rotativo justo, c??lculo de remuneraciones bruto/l??quido (honorarios o contrato) y registro de pagos. App web instalable en el tel??fono (PWA).

**En producci??n:** https://turnos.nevalia.cl

## Qu?? hace

- **Equipo:** el administrador agrega integrantes con usuario y contrase??a temporal, valor del turno de d??a y de noche, y fecha de ingreso.
- **Calendario autom??tico:** todos siguen el mismo patr??n (ej. `DDNNLLLL`) y parten desfasados en partes iguales del ciclo (`desfase = round(i ?? largo / N)`), as?? todos hacen la misma cantidad de d??as, noches y libres. Muestra la cobertura por d??a y avisa si hay d??as sin cubrir. Los cambios puntuales de turno se registran tocando la celda.
- **Remuneraciones por per??odo** (d??a, semana, quincena, mes, a??o):
  - Honorarios: bruto ??? retenci??n (15,25 % en 2026, configurable).
  - Contrato: bruto ??? AFP ??? salud ??? seguro de cesant??a (0,6 % si es indefinido) ??? impuesto ??nico de segunda categor??a (tabla en UTM). Los descuentos se calculan sobre el mes completo y se prorratean.
  - Recargo configurable en feriados (feriados de Chile 2026???2027 precargados).
- **Pagos:** el administrador registra los pagos y la app muestra el saldo por pagar a la fecha (l??quido ganado ??? pagado).
- **Acceso:** cada integrante s??lo ve sus propios montos y pagos; ve el calendario del equipo sin montos.

## Arquitectura

- `src/worker.js` ??? API en Cloudflare Workers (sesiones con cookie HttpOnly, contrase??as con PBKDF2).
- `schema.sql` ??? tablas de Cloudflare D1 (SQLite).
- `public/` ??? interfaz (HTML/CSS/JS sin build), `calc.js` con todos los c??lculos, `sw.js` y `manifest.webmanifest` para instalarla.

## Desarrollo local

```powershell
npm install
npm run db:local
npm run dev
```

Abre http://127.0.0.1:8787

## Desplegar

```powershell
npx wrangler login
npm run deploy
```

Si cambia `schema.sql`, apl??calo antes con `npm run db:remote`.

## Notas

- El l??quido es una estimaci??n: no considera topes imponibles, bonos ni otros descuentos.
- Actualiza el valor UTM cada mes en **Ajustes** (sii.cl).

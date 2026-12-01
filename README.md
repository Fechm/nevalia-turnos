# nevalia-turnos

Sistema de **4to turno**: calendario rotativo justo, cálculo de remuneraciones bruto/líquido (honorarios o contrato) y registro de pagos. App web instalable en el teléfono (PWA).

**En producción:** https://nevalia-turnos.fch-manriquez.workers.dev

## Qué hace

- **Equipo:** el administrador agrega integrantes con usuario y contraseña temporal, valor del turno de día y de noche, y fecha de ingreso.
- **Calendario automático:** todos siguen el mismo patrón (ej. `DDNNLLLL`) y parten desfasados en partes iguales del ciclo (`desfase = round(i × largo / N)`), así todos hacen la misma cantidad de días, noches y libres. Muestra la cobertura por día y avisa si hay días sin cubrir. Los cambios puntuales de turno se registran tocando la celda.
- **Remuneraciones por período** (día, semana, quincena, mes, año):
  - Honorarios: bruto − retención (15,25 % en 2026, configurable).
  - Contrato: bruto − AFP − salud − seguro de cesantía (0,6 % si es indefinido) − impuesto único de segunda categoría (tabla en UTM). Los descuentos se calculan sobre el mes completo y se prorratean.
  - Recargo configurable en feriados (feriados de Chile 2026–2027 precargados).
- **Pagos:** el administrador registra los pagos y la app muestra el saldo por pagar a la fecha (líquido ganado − pagado).
- **Acceso:** cada integrante sólo ve sus propios montos y pagos; ve el calendario del equipo sin montos.

## Arquitectura

- `src/worker.js` — API en Cloudflare Workers (sesiones con cookie HttpOnly, contraseñas con PBKDF2).
- `schema.sql` — tablas de Cloudflare D1 (SQLite).
- `public/` — interfaz (HTML/CSS/JS sin build), `calc.js` con todos los cálculos, `sw.js` y `manifest.webmanifest` para instalarla.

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

Si cambia `schema.sql`, aplícalo antes con `npm run db:remote`.

## Notas

- El líquido es una estimación: no considera topes imponibles, bonos ni otros descuentos.
- Actualiza el valor UTM cada mes en **Ajustes** (sii.cl).

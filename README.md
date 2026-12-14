# nevalia-turnos

Sistema de **4to turno**: calendario rotativo justo, cálculo de remuneraciones bruto/líquido (honorarios o contrato) y registro de pagos. App web instalable en el teléfono (PWA).

**En producción:** https://turnos.nevalia.cl

## Qué hace

- **Uso personal o en equipo:** al crear la cuenta se elige «Sólo para mí» (una persona lleva sus propios turnos u horario, lo que gana y lo que le pagan; no ve nada de equipo y no puede haber reparto automático) o «Para un equipo». El uso personal se guarda como un equipo de una persona (`settings.team_kind = personal`) y se puede pasar a equipo desde Ajustes → Mi cuenta sin perder datos.
- **Varios equipos:** cualquiera crea su equipo desde «Crear una cuenta» → «Para un equipo» en el ingreso y queda como administrador. Cada equipo tiene sus integrantes, parámetros y pagos, aislados de los demás, y puede tener varios administradores (rol en Equipo → Editar integrante).
- **Equipo:** el administrador agrega integrantes con usuario y contraseña temporal, valor del turno de día y de noche, y fecha de ingreso.
- **Calendario automático por reglas:** cubre todos los turnos de día y de noche, da descanso después de una noche y reparte parejo. También existe el modo de patrón fijo (ej. `DDNNLLLL`). Los cambios puntuales de turno se registran tocando la celda, y la app avisa si rompen el descanso.
- **Horario semanal (oficina):** para equipos de lunes a viernes u otro horario fijo. Se define el horario por día (con días más cortos), la colación no pagada y, si alguien trabaja distinto, su horario propio. Feriados libres; permisos, vacaciones o días con otras horas se marcan tocando la celda. Pago por hora trabajada o sueldo mensual fijo.
  - Horas extra: las que pasan el horario del día se pagan con recargo (50 % por defecto). Con sueldo mensual, al valor hora legal: sueldo ÷ 30 × 28 ÷ (horas semanales × 4).
  - Permisos sin goce: se descuenta el día del sueldo mensual (sueldo ÷ días del mes).
- **Ausencias por rango:** en Calendario → Equipo, «Registrar ausencia» marca vacaciones, permisos o licencias de varios días de una vez (en horario semanal, sólo los días hábiles de su horario) y también permite quitar los cambios de un rango.
- **Cambios sin reorganizar:** en reparto automático, cada cambio de turno pregunta si cambia sólo ese día (por defecto) o si se reorganiza el calendario desde ahí, y muestra cuántos turnos de otras personas movería reorganizar en las próximas 8 semanas (`reorgImpact` en calc.js). Un cambio sin reorganizar se guarda con `overrides.hold = 1` y el reparto lo ignora, así el resto del calendario queda igual. Los cambios guardados antes siguen reorganizando como siempre.
- **Turnos sin cubrir a propósito:** al marcar «Libre» un día en que a alguien le tocaba turno (o en «Registrar ausencia»), se elige si otra persona lo cubre (el reparto automático reacomoda los días siguientes) o si queda sin cubrir: el turno no se reparte, el resto del calendario no cambia y la celda queda con borde punteado en vez de rojo (columna `overrides.hold`). Si la persona alcanzó a estar un rato, se anotan las horas (`overrides.hours`) y se pagan en proporción al valor del turno: valor ÷ horas del turno × horas que estuvo.
- **Remuneraciones por período** (día, semana, quincena, mes, año):
  - Honorarios: bruto − retención (15,25 % en 2026, configurable).
  - Contrato: bruto − AFP − salud − seguro de cesantía (0,6 % si es indefinido) − impuesto único de segunda categoría (tabla en UTM). Los descuentos se calculan sobre el mes completo y se prorratean.
  - Recargo configurable en feriados (feriados de Chile 2026–2027 precargados).
- **Pagos:** el administrador registra los pagos y la app muestra el saldo por pagar a la fecha (líquido ganado − pagado).
- **Acceso:** cada integrante sólo ve sus propios montos y pagos; ve el calendario del equipo sin montos.
- **Boletas de honorarios electrónicas** (`src/sii.js`): quien trabaja a honorarios emite su BHE desde Resumen («Emitir boleta») o Pagos → Mis boletas. La app propone el monto bruto y el detalle del período; la persona elige «quién te paga» (el receptor de la boleta: clínica u hospital guardado, con quién retiene), escribe su RUT y su **Clave Tributaria, que se usa sólo para ese pedido y no se guarda**, revisa la vista previa del propio SII —con los giros de 2ª categoría que el SII imprime y la opción de mostrar además la descripción de actividades— y emite. Se guardan el folio, el código de barras y el PDF.
  - Es un port del robot de la plataforma Nevalia (telemed-backend, `src/modules/boletas/sii/`), por la vía del contribuyente y sin navegador. A diferencia de Nevalia, permite que retenga el receptor (lo normal cuando paga una clínica).
  - El ingreso al SII nunca se reintenta solo (la clave se bloquea tras varios rechazos); tras 2 rechazos seguidos se avisa.
  - No se emite nada sin leer y revisar la vista previa del SII; si el portal cambia, se detiene con «El portal del SII cambió».
  - Pruebas con páginas guardadas del portal: `node test/sii.test.mjs` (no contacta al SII).
- **Tutorial guiado** (`public/tour.js`): la primera vez que alguien entra, un recorrido resalta cada sección y la explica, con Omitir, Anterior y Siguiente (también flechas del teclado, Esc y deslizar en el teléfono). Los pasos cambian según el rol y el tipo de horario. Después sólo se repite si la persona lo pide: botón «?» de la cabecera o Ajustes → Cuenta → Ver tutorial. Que ya se vio se guarda en la cuenta (`users.tour_seen`), así que no vuelve a aparecer solo en otro teléfono o computador; para mostrarlo de nuevo a todos tras un cambio grande: `UPDATE users SET tour_seen = 0`.

## Arquitectura

- `src/worker.js` — API en Cloudflare Workers (sesiones con cookie HttpOnly, contraseñas con PBKDF2).
- `src/sii.js` — cliente del portal del SII para emitir boletas de honorarios.
- `schema.sql` — tablas de Cloudflare D1 (SQLite).
- `public/` — interfaz (HTML/CSS/JS sin build), `calc.js` con todos los cálculos, `sw.js` y `manifest.webmanifest` para instalarla.

## Desarrollo local

```powershell
npm install
npm run db:local
"LOCAL_DEV=1" | Out-File -Encoding ascii .dev.vars
npm run dev
```

Abre http://127.0.0.1:8787. El archivo `.dev.vars` (no se sube) evita que el Worker redirija a https:// en local: en producción todo lo que llega por http:// se redirige, porque la cookie de sesión sólo viaja por HTTPS.

## Desplegar

```powershell
npx wrangler login
npm run deploy
```

`schema.sql` crea una base nueva. Para una base existente, los cambios van en `migrations/` y se corren una sola vez con `npx wrangler d1 execute nevalia-turnos --remote --file migrations/<archivo>.sql` (antes, un respaldo: `npx wrangler d1 export nevalia-turnos --remote --output backups/<fecha>.sql`).

El diseño sigue el brandbook de la plataforma Nevalia (`telemed-webapp/docs/BRANDBOOK.md`).

## Notas

- El líquido es una estimación: no considera topes imponibles, bonos ni otros descuentos.
- Actualiza el valor UTM cada mes en **Ajustes** (sii.cl).

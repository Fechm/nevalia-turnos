// Tutorial guiado: oscurece la pantalla, deja a la vista una parte de la app y la explica en una tarjeta
// con Omitir, Anterior y Siguiente. En el teléfono la tarjeta queda abajo o arriba, donde no tape lo resaltado.
//
// startTour(steps, { go, onEnd })
//   steps: [{ title, text, target?, mobileTarget?, view?, prepare?, fixed? }]
//     target: selector CSS; sin target, la tarjeta aparece al centro. mobileTarget: otro más chico para el teléfono.
//     view/prepare: lo que hay que mostrar antes (lo resuelve `go`).
//     fixed: el elemento no se mueve con el scroll (barra de navegación, cabecera).
//   go(step): muestra la sección del paso (puede ser async).
//   onEnd(completed): al terminar u omitir.

const PAD = 6;
const GAP = 12;

let active = null;

export function tourActive() { return !!active; }

export function startTour(steps, { go, onEnd } = {}) {
  if (active) active.close(false);
  if (!steps.length) return;

  const root = document.createElement("div");
  root.className = "tour";
  root.innerHTML = `
    <div class="tour-hole" aria-hidden="true"></div>
    <div class="tour-card" role="dialog" aria-modal="true" aria-labelledby="tour-title" aria-describedby="tour-text" tabindex="-1">
      <div class="tour-top">
        <span class="tour-count"></span>
        <button type="button" class="tour-skip" data-tour="skip">Omitir</button>
      </div>
      <h2 id="tour-title"></h2>
      <p id="tour-text"></p>
      <div class="tour-foot">
        <div class="tour-dots" aria-hidden="true">${steps.map(() => "<i></i>").join("")}</div>
        <div class="tour-btns">
          <button type="button" class="btn" data-tour="prev">Anterior</button>
          <button type="button" class="btn primary" data-tour="next">Siguiente</button>
        </div>
      </div>
    </div>`;
  document.body.appendChild(root);
  document.body.classList.add("tour-open");

  const hole = root.querySelector(".tour-hole");
  const card = root.querySelector(".tour-card");
  const prevBtn = root.querySelector('[data-tour="prev"]');
  const nextBtn = root.querySelector('[data-tour="next"]');
  const dots = [...root.querySelectorAll(".tour-dots i")];
  let i = 0, target = null, token = 0;

  const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;

  async function show(n) {
    const my = ++token;
    i = n;
    const step = steps[i];
    root.classList.add("busy");
    try { if (go) await go(step); } catch { /* si la sección falla, igual explicamos */ }
    if (my !== token) return;
    const sel = (innerWidth < 640 && step.mobileTarget) || step.target;
    target = sel ? await waitFor(sel) : null;
    if (my !== token) return;

    card.querySelector(".tour-count").textContent = `${i + 1} de ${steps.length}`;
    card.querySelector("#tour-title").textContent = step.title;
    card.querySelector("#tour-text").textContent = step.text;
    dots.forEach((d, k) => d.classList.toggle("on", k === i));
    prevBtn.hidden = i === 0;
    nextBtn.textContent = i === steps.length - 1 ? "Terminar" : i === 0 ? "Empezar" : "Siguiente";
    root.classList.toggle("centered", !target);

    if (target && !step.fixed) scrollToTarget(target);
    await frame(); await frame();
    if (my !== token) return;
    place();
    root.classList.remove("busy");
    card.focus({ preventScroll: true });
  }

  function scrollToTarget(el) {
    const r = el.getBoundingClientRect();
    const vh = innerHeight;
    const top = topOffset();
    const mobile = innerWidth < 640;
    let y;
    if (mobile || r.height > vh * 0.55) y = scrollY + r.top - top - 12;       // arriba, deja espacio para la tarjeta
    else y = scrollY + r.top - (vh - r.height) / 2;                             // al centro
    window.scrollTo({ top: Math.max(0, y), behavior: "auto" });
  }

  function place() {
    const vw = document.documentElement.clientWidth, vh = innerHeight;
    const mobile = vw < 640;
    if (!target || !target.isConnected) {
      hole.style.cssText = `top:${vh / 2}px;left:${vw / 2}px;width:0;height:0`;
      card.style.cssText = "";
      return;
    }
    const r = visibleRect(target);
    // Recorta el hueco a la pantalla visible
    const t = Math.max(r.top - PAD, 4), l = Math.max(r.left - PAD, 4);
    const b = Math.min(r.bottom + PAD, vh - 4), rt = Math.min(r.right + PAD, vw - 4);
    hole.style.cssText = `top:${t}px;left:${l}px;width:${Math.max(rt - l, 0)}px;height:${Math.max(b - t, 0)}px`;

    const cw = card.offsetWidth, ch = card.offsetHeight;
    const below = vh - b - GAP, above = t - GAP;
    if (mobile) {
      // Hoja inferior o superior, de lado a lado
      const atTop = below < ch + 8 && above > below;
      card.style.cssText = atTop ? "top:calc(env(safe-area-inset-top) + 12px);bottom:auto" : "";
      return;
    }
    let top, left;
    if (below >= ch) top = b + GAP;
    else if (above >= ch) top = t - GAP - ch;
    else if (vw - rt - GAP >= cw + 8) { top = Math.min(Math.max(t, 12), vh - ch - 12); left = rt + GAP; }
    else top = vh - ch - 16;                                       // no cabe: abajo, encima de lo resaltado
    if (left === undefined) left = Math.min(Math.max(l + (rt - l) / 2 - cw / 2, 16), vw - cw - 16);
    card.style.cssText = `top:${Math.round(top)}px;left:${Math.round(left)}px`;
  }

  function close(completed) {
    if (!active) return;
    active = null;
    token++;
    removeEventListener("resize", onMove);
    removeEventListener("scroll", onMove, true);
    removeEventListener("keydown", onKey, true);
    document.body.classList.remove("tour-open");
    root.classList.add("leaving");
    setTimeout(() => root.remove(), reduced ? 0 : 180);
    if (onEnd) onEnd(completed);
  }

  let raf = 0;
  function onMove() { cancelAnimationFrame(raf); raf = requestAnimationFrame(place); }
  function onKey(e) {
    if (e.key === "Escape") { e.preventDefault(); close(false); }
    else if (e.key === "ArrowRight") { e.preventDefault(); next(); }
    else if (e.key === "ArrowLeft") { e.preventDefault(); if (i > 0) show(i - 1); }
    else if (e.key === "Tab") {
      // Mantiene el foco dentro de la tarjeta
      const f = [...card.querySelectorAll("button:not([hidden])")];
      const idx = f.indexOf(document.activeElement);
      e.preventDefault();
      f[(idx + (e.shiftKey ? -1 : 1) + f.length) % f.length]?.focus();
    }
  }
  function next() { if (i < steps.length - 1) show(i + 1); else close(true); }

  root.addEventListener("click", (e) => {
    const a = e.target.closest("[data-tour]")?.dataset.tour;
    if (a === "skip") close(false);
    else if (a === "prev" && i > 0) show(i - 1);
    else if (a === "next") next();
  });
  addEventListener("resize", onMove);
  addEventListener("scroll", onMove, true);
  addEventListener("keydown", onKey, true);

  // Deslizar la tarjeta a los lados en el teléfono
  let sx = null, sy = 0;
  card.addEventListener("touchstart", (e) => { sx = e.touches[0].clientX; sy = e.touches[0].clientY; }, { passive: true });
  card.addEventListener("touchend", (e) => {
    if (sx === null) return;
    const dx = e.changedTouches[0].clientX - sx, dy = e.changedTouches[0].clientY - sy;
    sx = null;
    if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.5) { if (dx < 0) next(); else if (i > 0) show(i - 1); }
  });

  active = { close };
  show(0);
}

// Parte visible del elemento: recorta por los contenedores con scroll (p. ej. la tabla del equipo).
function visibleRect(el) {
  const r = el.getBoundingClientRect();
  let { top, left, bottom, right } = r;
  for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
    const cs = getComputedStyle(p);
    if (cs.overflowX !== "visible" || cs.overflowY !== "visible") {
      const q = p.getBoundingClientRect();
      if (cs.overflowX !== "visible") { left = Math.max(left, q.left); right = Math.min(right, q.right); }
      if (cs.overflowY !== "visible") { top = Math.max(top, q.top); bottom = Math.min(bottom, q.bottom); }
    }
  }
  return { top, left, bottom, right };
}

function topOffset() {
  const bar = document.querySelector(".topbar");
  return bar ? bar.getBoundingClientRect().bottom : 0;
}

// requestAnimationFrame no corre con la pestaña en segundo plano: el temporizador evita quedarse esperando.
const frame = () => new Promise((r) => { requestAnimationFrame(() => r()); setTimeout(r, 50); });

async function waitFor(sel, ms = 1500) {
  const t0 = performance.now();
  for (;;) {
    const el = document.querySelector(sel);
    if (el && el.getClientRects().length) return el;
    if (performance.now() - t0 > ms) return null;
    await frame();
  }
}

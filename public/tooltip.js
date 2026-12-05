// Tooltips con la marca, en vez del cartel gris del navegador (atributo title).
// Uso: data-tip="texto" en cualquier elemento.
// - Con mouse: aparece al pasar por encima, tras un instante.
// - Con teclado: aparece al enfocar el elemento.
// - En el teléfono: un toque lo muestra unos segundos, salvo en botones y enlaces (su toque ya hace algo).
// Es un único elemento flotante en <body>, así no lo recortan las tablas con scroll.

const DELAY = 350;
let tip, timer, hideTimer, current = null;

function ensure() {
  if (tip) return tip;
  tip = document.createElement("div");
  tip.className = "tip";
  tip.setAttribute("role", "tooltip");
  tip.id = "app-tip";
  tip.hidden = true;
  document.body.appendChild(tip);
  return tip;
}

function show(el) {
  const text = el.getAttribute("data-tip");
  if (!text) return;
  const t = ensure();
  current = el;
  t.textContent = text;
  t.hidden = false;
  t.classList.remove("on", "below");
  el.setAttribute("aria-describedby", "app-tip");
  const r = el.getBoundingClientRect();
  const vw = document.documentElement.clientWidth;
  const w = t.offsetWidth, h = t.offsetHeight;
  let top = r.top - h - 10;
  const below = top < 8;
  if (below) top = r.bottom + 10;
  const cx = r.left + r.width / 2;
  const left = Math.min(Math.max(cx - w / 2, 8), vw - w - 8);
  t.style.top = `${Math.round(top)}px`;
  t.style.left = `${Math.round(left)}px`;
  t.style.setProperty("--arrow", `${Math.round(cx - left)}px`);
  t.classList.toggle("below", below);
  requestAnimationFrame(() => t.classList.add("on"));
}

function hide() {
  clearTimeout(timer); clearTimeout(hideTimer);
  if (current) current.removeAttribute("aria-describedby");
  current = null;
  if (tip) { tip.classList.remove("on"); tip.hidden = true; }
}

const target = (e) => e.target instanceof Element ? e.target.closest("[data-tip]") : null;

export function initTooltips() {
  document.addEventListener("pointerover", (e) => {
    if (e.pointerType !== "mouse") return;
    const el = target(e);
    if (el === current) return;
    hide();
    if (el) timer = setTimeout(() => show(el), DELAY);
  });
  document.addEventListener("pointerout", (e) => {
    if (e.pointerType !== "mouse") return;
    const el = target(e);
    if (el && !el.contains(e.relatedTarget)) hide();
  });
  document.addEventListener("focusin", (e) => {
    const el = target(e);
    if (el && el.matches(":focus-visible")) show(el); else hide();
  });
  document.addEventListener("focusout", hide);
  document.addEventListener("pointerdown", (e) => {
    if (e.pointerType === "mouse") { hide(); return; }
    const el = target(e);
    hide();
    if (el && !el.closest("button, a, input, select, label, [role=button]")) {
      show(el);
      hideTimer = setTimeout(hide, 2500);
    }
  });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") hide(); });
  addEventListener("scroll", hide, true);
  addEventListener("resize", hide);
}

// Si la vista se vuelve a dibujar, el elemento con el tooltip desaparece: lo cerramos.
export function hideTooltip() { hide(); }

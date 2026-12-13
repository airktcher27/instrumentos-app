// Instrumentos · arranque, datos, sincronización, ajustes y vistas.
import { crearDocumento, ESTADOS } from "./comun/documento.js";
import { aplicarApariencia, estiloCompartido, temaDispositivo, guardarTema, opcionesEstilo } from "./estilos-app.js";
import * as D from "./datos.js";

const VERSION = "0.2.2";
// Capa común de movimiento (js/movimiento.js, script clásico con defer). Si no cargó, todo funciona igual sin animar.
const MV = () => window.Movimiento;
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const clonar = (x) => (typeof structuredClone === "function" ? structuredClone(x) : JSON.parse(JSON.stringify(x)));
const hoy = () => new Date().toISOString().slice(0, 10);
const urlSegura = (u) => (/^https?:\/\//i.test(String(u || "").trim()) ? String(u).trim() : null);
const numero = (n) => (n == null || n === "" ? "" : Number(n).toLocaleString("es-CO"));

function descargar(nombre, contenido, tipo) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([contenido], { type: tipo }));
  a.download = nombre;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1500);
}

// ---------- datos publicados (catálogo y candidatos del buscador) ----------
async function cargarJson(ruta, defecto) {
  try {
    const r = await fetch(ruta + "?t=" + Date.now(), { cache: "no-store" });
    if (!r.ok) throw new Error(r.status);
    return await r.json();
  } catch {
    try { const g = localStorage.getItem("instrumentos:cache:" + ruta); if (g) return JSON.parse(g); } catch {}
    return defecto;
  }
}
const publicado = {
  catalogo: await cargarJson("datos/catalogo.json", { instrumentos: [] }),
  candidatos: await cargarJson("datos/candidatos.json", { candidatos: [], fuentes: {} }),
};
try {
  localStorage.setItem("instrumentos:cache:datos/catalogo.json", JSON.stringify(publicado.catalogo));
  localStorage.setItem("instrumentos:cache:datos/candidatos.json", JSON.stringify(publicado.candidatos));
} catch {}

// ---------- tus datos (sincronizados y cifrados) ----------
const AJUSTES = () => ({ estilo: estiloCompartido(), avisoSyncOculto: false });
const inicial = () => ({ esquema: 1, ajustes: AJUSTES(), propios: [], marcas: [], descartados: [] });
const sin = (o, ...k) => { const c = { ...o }; for (const x of k) delete c[x]; return c; };
const COLS = ["propios", "marcas", "descartados"];
function aRegistros(d) {
  const r = [{ ...(d.ajustes || {}), col: "ajustes", id: "general" }];
  for (const col of COLS) (d[col] || []).forEach((x) => r.push({ ...sin(x, "id"), col, id: x.id }));
  return r;
}
function desdeRegistros(regs) {
  const de = (col) => regs.filter((r) => r.col === col && !r.deleted);
  const limpiar = (r, ...e) => sin(r, "col", "updatedAt", "dev", "deleted", "trash", ...e);
  const aj = de("ajustes").find((r) => r.id === "general");
  const d = { esquema: 1, ajustes: aj ? limpiar(aj, "id") : undefined };
  for (const col of COLS) d[col] = de(col).map((x) => limpiar(x));
  return d;
}
function normalizar(d) {
  if (!d || typeof d !== "object") return inicial();
  d.ajustes = { ...AJUSTES(), ...(d.ajustes || {}) };
  for (const c of COLS) if (!Array.isArray(d[c])) d[c] = [];
  d.esquema = 1;
  return d;
}

let datos = inicial();
let listo = false;
const sync = await crearDocumento({
  app: "instrumentos",
  version: VERSION,
  inicial,
  aRegistros,
  desdeRegistros,
  pedirContrasena,
  alCambiar: ({ estado: e, mensaje, datosCambiaron }) => {
    if (!listo) return;
    if (datosCambiaron) {
      datos = normalizar(clonar(sync.datos));
      datos.ajustes.estilo = aplicarApariencia(datos.ajustes.estilo);
      if (!document.activeElement?.closest?.("#editor, #mi-nota")) pintar();
    }
    pintarEstadoSync(e, mensaje);
  },
});
datos = normalizar(clonar(sync.datos));
datos.ajustes.estilo = aplicarApariencia(datos.ajustes.estilo);
const guardar = () => sync.guardar(clonar(datos));
matchMedia("(prefers-color-scheme: light)").addEventListener("change", () => aplicarApariencia(datos.ajustes.estilo));

const marcas = () => new Map(datos.marcas.map((m) => [m.id, m]));
const todos = () => D.combinar(publicado.catalogo.instrumentos || [], datos.propios);
const buscarInstrumento = (id) => todos().find((i) => i.id === id);
function marcar(id, cambios) {
  const i = datos.marcas.findIndex((m) => m.id === id);
  const m = { ...(i >= 0 ? datos.marcas[i] : { id }), ...cambios };
  if (i >= 0) datos.marcas[i] = m; else datos.marcas.push(m);
  guardar();
}

// ---------- navegación ----------
const VISTAS = ["catalogo", "ficha", "revisar", "editar"];
function ruta() {
  const [vista, ...resto] = decodeURIComponent(location.hash.slice(1)).split("/");
  return { vista: VISTAS.includes(vista) ? vista : "catalogo", id: resto.join("/") || null };
}
function pintar() {
  const { vista, id } = ruta();
  for (const s of $$(".vista")) s.hidden = s.id !== `vista-${vista}`;
  const pestana = vista === "ficha" ? "catalogo" : vista;
  for (const a of $$(".pestanas a")) {
    if (a.dataset.vista === pestana) a.setAttribute("aria-current", "page");
    else a.removeAttribute("aria-current");
  }
  pintarCuentaRevisar();
  if (vista === "catalogo") pintarCatalogo();
  else if (vista === "ficha") pintarFicha(id);
  else if (vista === "revisar") pintarRevisar();
  else if (vista === "editar") pintarEditor(id);
}
let anterior = null;
const ORDEN_VISTA = { catalogo: 0, ficha: 1, revisar: 2, editar: 3 };
window.addEventListener("hashchange", () => {
  const r = ruta();
  const clave = r.vista + "/" + (r.id || "");
  const antes = (anterior || "catalogo/").split("/")[0];
  const nueva = clave !== anterior;
  const cambio = () => {
    pintar();
    if (nueva && r.vista !== "catalogo") window.scrollTo({ top: 0, behavior: "instant" });
  };
  if (nueva && r.vista !== antes && MV()) {
    MV().transicion(cambio, { direccion: ORDEN_VISTA[r.vista] < ORDEN_VISTA[antes] ? "atras" : undefined });
  } else cambio();
  anterior = clave;
});

// ---------- catálogo ----------
const filtros = { texto: "", area: "", acceso: "", baremos: false, corte: false, favoritos: false, orden: "nombre" };
try { Object.assign(filtros, JSON.parse(sessionStorage.getItem("instrumentos:filtros") || "{}")); } catch {}
const guardarFiltros = () => { try { sessionStorage.setItem("instrumentos:filtros", JSON.stringify(filtros)); } catch {} };

function insigniaAcceso(acc) {
  return acc ? `<span class="insignia ${esc(acc)}">${esc(D.ACCESOS[acc] || acc)}</span>` : "";
}

function pintarCatalogo() {
  const lista = todos();
  $("#cifras").innerHTML = [
    [lista.length, "instrumentos"],
    [lista.reduce((s, i) => s + i.validaciones.length, 0), "validaciones con referencia"],
    [lista.filter(D.tieneBaremos).length, "con baremos colombianos"],
    [lista.filter((i) => i.acceso === "libre").length, "de uso libre comprobado"],
  ].map(([n, t]) => `<div class="cifra"><b>${n}</b><span>${t}</span></div>`).join("");

  const areas = D.AREAS.filter((a) => lista.some((i) => i.area === a.id));
  $("#chips-area").innerHTML = `<button class="chip" data-area="" aria-pressed="${!filtros.area}">Todas</button>` +
    areas.map((a) => `<button class="chip" data-area="${a.id}" aria-pressed="${filtros.area === a.id}">${esc(a.nombre)} <span class="contador">${lista.filter((i) => i.area === a.id).length}</span></button>`).join("");

  $("#buscar").value = filtros.texto;
  $("#orden").value = filtros.orden;
  $("#filtro-acceso").value = filtros.acceso;
  $("#filtro-baremos").checked = filtros.baremos;
  $("#filtro-corte").checked = filtros.corte;
  $("#filtro-favoritos").checked = filtros.favoritos;
  pintarLista();
}

// Repinta la lista; si ya está a la vista, las tarjetas se acomodan con movimiento (efecto 9).
function viva(contenedor, cambio) {
  if (MV() && contenedor.offsetParent !== null && contenedor.children.length) MV().reordenar(contenedor, cambio);
  else cambio();
}
function pintarLista() {
  const m = marcas();
  const lista = D.ordenar(D.filtrar(todos(), filtros, m), filtros.orden);
  $("#resultado-cuenta").textContent = lista.length === 1 ? "1 instrumento" : `${lista.length} instrumentos`;
  if (!lista.length) {
    $("#lista").innerHTML = `<p class="vacio">Nada coincide. Prueba con otra palabra o quita algún filtro. Si te falta una prueba, <a href="#editar">agrégala</a>.</p>`;
    return;
  }
  viva($("#lista"), () => { $("#lista").innerHTML = lista.map((i) => {
    const vals = i.validaciones || [];
    const anio = D.ultimoAnio(i);
    const fav = m.get(i.id)?.favorito;
    return `<a class="tarjeta instrumento mv-vivo mv-aparece" data-mv-id="${esc(i.id)}" href="#ficha/${encodeURIComponent(i.id)}">
      <div class="fila-sup"><span class="sigla">${esc(i.sigla || i.nombre)}</span>
        <button class="estrella" data-favorito="${esc(i.id)}" aria-pressed="${!!fav}" title="${fav ? "Quitar de favoritos" : "Marcar como favorito"}">${fav ? "★" : "☆"}</button></div>
      ${i.sigla ? `<span class="nombre">${esc(i.nombre)}</span>` : ""}
      <span class="constructo">${esc(i.constructo || "")}</span>
      <div class="pie">
        <span class="insignia">${esc(D.nombreArea(i.area))}</span>
        <span class="insignia">${vals.length ? `${vals.length} validaci${vals.length === 1 ? "ón" : "ones"}${anio ? ` · ${anio}` : ""}` : "Sin validación colombiana"}</span>
        ${D.tieneBaremos(i) ? `<span class="insignia libre">Baremos</span>` : ""}
        ${insigniaAcceso(i.acceso)}
        ${i.origen !== "catalogo" ? `<span class="insignia propio">${i.origen === "propio" ? "Agregado por ti" : "Editado por ti"}</span>` : ""}
      </div></a>`;
  }).join(""); });
}

$("#buscar").addEventListener("input", (e) => { filtros.texto = e.target.value; guardarFiltros(); pintarLista(); });
$("#orden").addEventListener("change", (e) => { filtros.orden = e.target.value; guardarFiltros(); pintarLista(); });
$("#filtro-acceso").addEventListener("change", (e) => { filtros.acceso = e.target.value; guardarFiltros(); pintarLista(); });
for (const k of ["baremos", "corte", "favoritos"]) $("#filtro-" + k).addEventListener("change", (e) => { filtros[k] = e.target.checked; guardarFiltros(); pintarLista(); });
$("#chips-area").addEventListener("click", (e) => {
  const b = e.target.closest("[data-area]");
  if (!b) return;
  filtros.area = b.dataset.area;
  guardarFiltros();
  pintarCatalogo();
});
document.addEventListener("click", (e) => {
  const b = e.target.closest("[data-favorito]");
  if (!b) return;
  e.preventDefault();
  e.stopPropagation();
  const id = b.dataset.favorito;
  marcar(id, { favorito: !marcas().get(id)?.favorito });
  pintar();
});

// ---------- ficha ----------
const dato = (v) => (v === null || v === undefined || v === "" ? `<span class="sin-dato">Sin comprobar</span>` : esc(v));

function pintarFicha(id) {
  const i = buscarInstrumento(id);
  if (!i) { $("#ficha").innerHTML = `<p class="vacio">No encuentro ese instrumento.</p>`; return; }
  const m = marcas().get(i.id) || {};
  const consulta = encodeURIComponent(`${i.sigla || i.nombre} Colombia validación`);
  const vals = (i.validaciones || []).map((v, n) => {
    const doi = D.enlaceDoi(v.doi);
    const url = urlSegura(v.url);
    const filas = [
      ["Ciudad o región", v.ciudad], ["Población", v.poblacion], ["Muestra", v.n != null ? `n = ${numero(v.n)}` : null], ["Edad", v.edad],
      ["Confiabilidad", v.confiabilidad], ["Validez", v.validez], ["Punto de corte", v.punto_corte], ["Baremos colombianos", v.baremos],
    ];
    return `<div class="tarjeta validacion mv-aparece">
      <h3>${esc(v.ciudad || "Colombia")}${v.anio ? ` · ${esc(v.anio)}` : ""}</h3>
      <p class="referencia">${esc(v.referencia || "Referencia sin completar")}${doi ? ` <a href="${esc(doi)}" target="_blank" rel="noopener">${esc(doi)}</a>` : ""}</p>
      <dl class="datos">${filas.map(([k, val]) => `<dt>${k}</dt><dd>${dato(val)}</dd>`).join("")}</dl>
      <div class="botones-fila" style="margin-top:12px">
        ${v.referencia ? `<button class="boton" data-copiar="${n}">Copiar cita APA</button>` : ""}
        ${url ? `<a class="boton" href="${esc(url)}" target="_blank" rel="noopener">Abrir la fuente ↗</a>` : ""}
      </div>
      <p class="nota-fuente">Cifras tomadas de: ${esc(v.fuente_datos || "sin indicar")}${v.verificado ? ` · comprobado el ${esc(v.verificado)}` : ""}</p>
    </div>`;
  }).join("");

  $("#ficha").innerHTML = `
    <div class="ficha-cabeza">
      <h1>${esc(i.sigla || i.nombre)}</h1>
      <button class="estrella" data-favorito="${esc(i.id)}" aria-pressed="${!!m.favorito}" style="font-size:26px" title="Favorito">${m.favorito ? "★" : "☆"}</button>
    </div>
    ${i.sigla ? `<p class="ficha-nombre">${esc(i.nombre)}</p>` : ""}
    <div class="ficha-columnas">
      <div class="validaciones">
        <div class="tarjeta">
          <dl class="datos">
            <dt>Constructo</dt><dd>${dato(i.constructo)}</dd>
            <dt>Área</dt><dd>${esc(D.nombreArea(i.area))}</dd>
            <dt>Ítems</dt><dd>${dato(i.items)}</dd>
            <dt>Autores originales</dt><dd>${dato(i.autores_originales)}</dd>
            <dt>Licencia</dt><dd>${i.acceso ? `${insigniaAcceso(i.acceso)}${urlSegura(i.acceso_fuente) ? ` <a href="${esc(urlSegura(i.acceso_fuente))}" target="_blank" rel="noopener">dónde lo dice ↗</a>` : ""}` : dato(null)}</dd>
          </dl>
          ${i.notas ? `<p class="nota-fuente" style="font-size:13.5px;color:var(--texto-2)">${esc(i.notas)}</p>` : ""}
        </div>
        <h2 class="subtitulo">Validaciones en Colombia</h2>
        ${vals || `<p class="vacio">Todavía no hay una validación colombiana comprobada. Si encuentras una, <a href="#editar/${encodeURIComponent(i.id)}">agrégala</a>.</p>`}
      </div>
      <aside class="lado">
        <div class="tarjeta">
          <h2>Tus notas</h2>
          <textarea id="mi-nota" placeholder="Para qué la usarías, en qué materia la viste, dónde conseguir el protocolo…">${esc(m.nota || "")}</textarea>
          <p class="ayuda">Se guardan solas.</p>
        </div>
        <div class="tarjeta">
          <h2>Buscar más</h2>
          <div class="botones-fila">
            <a class="boton" href="https://scholar.google.com/scholar?q=${consulta}" target="_blank" rel="noopener">Google Académico ↗</a>
            <a class="boton" href="https://search.scielo.org/?q=${consulta}&lang=es&filter%5Bin%5D%5B%5D=col" target="_blank" rel="noopener">SciELO Colombia ↗</a>
            <a class="boton" href="https://www.redalyc.org/busquedaArticuloFiltros.oa?q=${consulta}" target="_blank" rel="noopener">Redalyc ↗</a>
            <a class="boton" href="https://repositorio.unal.edu.co/discover?query=${consulta}" target="_blank" rel="noopener">Repositorio UNAL ↗</a>
          </div>
        </div>
        <div class="tarjeta">
          <h2>${i.origen === "catalogo" ? "¿Falta algo?" : "Tus cambios"}</h2>
          <div class="botones-fila">
            <a class="boton" href="#editar/${encodeURIComponent(i.id)}">${i.origen === "catalogo" ? "Completar o corregir" : "Editar"}</a>
            ${i.origen === "editado" ? `<button class="boton" data-deshacer="${esc(i.id)}">Volver a la versión publicada</button>` : ""}
            ${i.origen === "propio" ? `<button class="boton peligro" data-borrar="${esc(i.id)}">Borrar</button>` : ""}
          </div>
        </div>
      </aside>
    </div>`;

  let t;
  $("#mi-nota").addEventListener("input", (e) => {
    clearTimeout(t);
    const valor = e.target.value;
    t = setTimeout(() => marcar(i.id, { nota: valor.slice(0, 5000) }), 600);
  });
  for (const b of $$("[data-copiar]", $("#ficha"))) b.addEventListener("click", async () => {
    const cita = D.citaApa(i.validaciones[Number(b.dataset.copiar)]);
    try { await navigator.clipboard.writeText(cita); toast("Cita copiada"); } catch { prompt("Copia la cita:", cita); }
  });
  $("[data-deshacer]", $("#ficha"))?.addEventListener("click", () => {
    if (!confirm("¿Quitar tus cambios y volver a la ficha publicada?")) return;
    const antes = clonar(datos.propios);
    datos.propios = datos.propios.filter((p) => p.id !== i.id);
    guardar(); pintar();
    toast("Volviste a la versión publicada", { deshacer: () => { datos.propios = antes; guardar(); pintar(); } });
  });
  $("[data-borrar]", $("#ficha"))?.addEventListener("click", () => {
    if (!confirm(`¿Borrar ${i.sigla || i.nombre}?`)) return;
    const antes = clonar(datos.propios);
    datos.propios = datos.propios.filter((p) => p.id !== i.id);
    guardar();
    location.hash = "#catalogo";
    toast("Instrumento borrado", { deshacer: () => { datos.propios = antes; guardar(); location.hash = `#ficha/${i.id}`; } });
  });
}

// ---------- por revisar ----------
const pendientes = () => D.candidatosPendientes(publicado.candidatos.candidatos || [], todos(), new Set(datos.descartados.map((d) => d.id)));
function pintarCuentaRevisar() {
  const n = pendientes().length;
  $("#cuenta-revisar").textContent = n ? String(n) : "";
}
function pintarRevisar() {
  const c = publicado.candidatos;
  const fuentes = Object.entries(c.fuentes || {});
  $("#estado-fuentes").innerHTML = c.actualizado
    ? `<span class="insignia fuente">Última búsqueda: ${esc(c.actualizado)}</span>` + fuentes.map(([k, f]) =>
      `<span class="insignia ${f.ok ? "libre" : "comercial"}" title="${esc(f.ultimo_error || "")}">${esc({ openalex: "OpenAlex", scielo: "SciELO", unal: "UNAL" }[k] || k)}: ${f.ok ? `${f.hallados} hallazgos` : "no respondió"}</span>`).join("")
    : `<span class="insignia fuente">El buscador todavía no ha corrido. Corre solo cada lunes, o tócalo en GitHub con «Buscar ahora».</span>`;
  const lista = pendientes();
  if (!lista.length) {
    $("#candidatos").innerHTML = `<p class="vacio">${c.actualizado ? "No queda nada por revisar." : "Aquí aparecerán los artículos que encuentre el buscador."}</p>`;
    return;
  }
  const porId = new Map(todos().map((i) => [i.id, i]));
  viva($("#candidatos"), () => { $("#candidatos").innerHTML = lista.map((x) => {
    const ins = x.instrumento && porId.get(x.instrumento);
    const p = x.pistas || {};
    const url = urlSegura(x.url) || D.enlaceDoi(x.doi);
    const chips = [p.n && `n = ${numero(p.n)}`, p.alfa && `α ${p.alfa}`, p.omega && `ω ${p.omega}`, p.menciona_baremos && "menciona baremos"].filter(Boolean);
    return `<div class="tarjeta candidato mv-aparece" data-mv-id="${esc(x.id)}">
      <h3>${esc(x.titulo)}</h3>
      <div class="meta">${esc((x.autores || []).slice(0, 4).join(", "))}${(x.autores || []).length > 4 ? " y otros" : ""}${x.anio ? ` · ${esc(x.anio)}` : ""}${x.revista ? ` · ${esc(x.revista)}` : ""}</div>
      <div class="pie" style="display:flex;gap:6px;flex-wrap:wrap">
        <span class="insignia fuente">${esc(x.fuente)}</span>
        ${ins ? `<span class="insignia propio">Parece del ${esc(ins.sigla || ins.nombre)}</span>` : ""}
        ${chips.map((t) => `<span class="insignia pista">pista: ${esc(t)}</span>`).join("")}
        <span class="insignia">encontrado ${esc(x.encontrado)}</span>
      </div>
      ${x.resumen ? `<details><summary>Resumen</summary><p>${esc(x.resumen)}</p></details>` : ""}
      <div class="botones-fila">
        ${url ? `<a class="boton" href="${esc(url)}" target="_blank" rel="noopener">Abrir ↗</a>` : ""}
        <a class="boton primario" href="#editar/${encodeURIComponent(ins ? ins.id : "")}?candidato=${encodeURIComponent(x.id)}">${ins ? `Agregar al ${esc(ins.sigla || ins.nombre)}` : "Pasar al catálogo"}</a>
        <button class="boton fantasma" data-descartar="${esc(x.id)}">Descartar</button>
      </div></div>`;
  }).join(""); });
}
$("#candidatos").addEventListener("click", (e) => {
  const b = e.target.closest("[data-descartar]");
  if (!b) return;
  const id = b.dataset.descartar;
  datos.descartados.push({ id, fecha: hoy() });
  guardar();
  pintarRevisar(); pintarCuentaRevisar();
  toast("Descartado", { deshacer: () => { datos.descartados = datos.descartados.filter((d) => d.id !== id); guardar(); pintarRevisar(); pintarCuentaRevisar(); } });
});

// ---------- editor ----------
const CAMPOS_INSTRUMENTO = [
  ["nombre", "Nombre completo", "text", true], ["sigla", "Sigla", "text"], ["constructo", "Qué mide", "text"],
  ["items", "Número de ítems", "number"], ["autores_originales", "Autores originales (año)", "text"], ["acceso_fuente", "Página que dice la licencia", "url"],
];
const AYUDA_VAL = {
  confiabilidad: "Copia las cifras tal como están en el artículo (α, ω, test-retest).",
  baremos: "Escribe «No reporta» si el artículo lo dice. Vacío = sin comprobar.",
  fuente_datos: "Qué leíste: resumen, texto completo, manual…",
};
let borrador = null;

function pintarEditor(param) {
  const [idPlano, qs] = String(param || "").split("?");
  const id = idPlano || null;
  const candId = new URLSearchParams(qs || "").get("candidato");
  const clave = `${id}|${candId}`;
  if (!borrador || borrador.clave !== clave) {
    const base = id && buscarInstrumento(id);
    const ins = base ? clonar(sin(base, "origen")) : D.instrumentoVacio();
    const cand = candId && (publicado.candidatos.candidatos || []).find((c) => c.id === candId);
    let pistasCand = null;
    if (cand) {
      ins.validaciones.push({ ...D.validacionVacia(), referencia: D.referenciaDesdeCandidato(cand), doi: cand.doi, url: cand.url, anio: cand.anio,
        fuente_datos: null });
      pistasCand = { indice: ins.validaciones.length - 1, ...(cand.pistas || {}) };
      if (!base) ins.nombre = "";
    }
    if (!ins.validaciones.length) ins.validaciones.push(D.validacionVacia());
    borrador = { clave, nuevo: !base, ins, pistasCand, idCandidato: candId };
  }
  const { ins, nuevo, pistasCand } = borrador;
  const campo = ([k, etiqueta, tipo, req], valor, prefijo = "") =>
    `<label class="campo"><span>${etiqueta}${req ? " *" : ""}</span><input type="${tipo}" name="${prefijo}${k}" value="${esc(valor ?? "")}" ${req ? "required" : ""} ${tipo === "number" ? 'min="0" step="1"' : ""} autocomplete="off"></label>`;

  $("#editor").innerHTML = `
    <form id="form-editor">
      <div class="cabeza-vista">
        <h1>${nuevo ? "Agregar instrumento" : `Editar ${esc(ins.sigla || ins.nombre)}`}</h1>
      </div>
      <p class="ayuda-chica">Llena solo lo que hayas leído en la fuente. Lo que dejes vacío se muestra como «Sin comprobar». ${nuevo ? "" : "Tus cambios quedan en tu copia; la ficha publicada no se toca."}</p>
      <div class="tarjeta">
        <h2>El instrumento</h2>
        <div class="rejilla-campos">
          ${CAMPOS_INSTRUMENTO.map((c) => campo(c, ins[c[0]])).join("")}
          <label class="campo"><span>Área</span><select name="area">${D.AREAS.map((a) => `<option value="${a.id}" ${ins.area === a.id ? "selected" : ""}>${a.nombre}</option>`).join("")}</select></label>
          <label class="campo"><span>Licencia</span><select name="acceso"><option value="">Sin comprobar</option>${Object.entries(D.ACCESOS).map(([k, v]) => `<option value="${k}" ${ins.acceso === k ? "selected" : ""}>${v}</option>`).join("")}</select></label>
          <label class="campo ancho"><span>Notas</span><textarea name="notas">${esc(ins.notas || "")}</textarea></label>
        </div>
      </div>
      ${ins.validaciones.map((v, n) => {
        const p = pistasCand && pistasCand.indice === n ? pistasCand : null;
        const pista = (k) => p && ({ n: p.n && `pista del resumen: n = ${p.n}`, confiabilidad: [p.alfa && `α ${p.alfa}`, p.omega && `ω ${p.omega}`].filter(Boolean).join(" · ") && `pista del resumen: ${[p.alfa && `α ${p.alfa}`, p.omega && `ω ${p.omega}`].filter(Boolean).join(" · ")}`, baremos: p.menciona_baremos && "pista: el resumen menciona baremos" }[k]);
        return `<div class="tarjeta" data-validacion="${n}">
        <h2>Validación ${n + 1} <span class="espaciador"></span><button type="button" class="boton fantasma peligro" data-quitar="${n}">Quitar</button></h2>
        <div class="rejilla-campos">
          ${D.CAMPOS_VALIDACION.map(([k, etiqueta]) => {
            const largo = ["referencia", "validez", "confiabilidad", "punto_corte", "baremos"].includes(k);
            const tipo = k === "anio" || k === "n" ? "number" : k === "url" ? "url" : "text";
            const ayuda = [AYUDA_VAL[k], pista(k) && `<span class="pista">${esc(pista(k))}</span>`].filter(Boolean).join(" ");
            const control = largo
              ? `<textarea name="v${n}_${k}">${esc(v[k] ?? "")}</textarea>`
              : `<input type="${tipo}" name="v${n}_${k}" value="${esc(v[k] ?? "")}" ${tipo === "number" ? 'min="0" step="1"' : ""} autocomplete="off">`;
            return `<label class="campo ${largo ? "ancho" : ""}"><span>${etiqueta}</span>${control}${ayuda ? `<div class="ayuda">${ayuda}</div>` : ""}</label>`;
          }).join("")}
        </div></div>`;
      }).join("")}
      <button type="button" class="boton" id="mas-validacion">+ Otra validación</button>
      <div class="barra-guardar">
        <a class="boton" href="${nuevo ? "#catalogo" : `#ficha/${encodeURIComponent(ins.id)}`}" id="cancelar-editor">Cancelar</a>
        <button type="submit" class="boton primario">Guardar</button>
      </div>
    </form>`;

  const leer = () => {
    const f = $("#form-editor");
    const val = (nombre) => f.elements[nombre]?.value.trim() ?? "";
    const num = (s) => (s === "" ? null : Math.round(Number(s)));
    for (const [k, , tipo] of CAMPOS_INSTRUMENTO) ins[k] = tipo === "number" ? num(val(k)) : val(k) || null;
    ins.area = val("area");
    ins.acceso = val("acceso") || null;
    ins.notas = val("notas") || null;
    ins.validaciones.forEach((v, n) => {
      for (const [k] of D.CAMPOS_VALIDACION) {
        const s = val(`v${n}_${k}`);
        v[k] = k === "n" || k === "anio" ? num(s) : s || null;
      }
      if (v.doi) v.doi = v.doi.replace(/^https?:\/\/(dx\.)?doi\.org\//i, "");
    });
  };
  $("#mas-validacion").addEventListener("click", () => { leer(); ins.validaciones.push(D.validacionVacia()); pintarEditor(param); });
  for (const b of $$("[data-quitar]")) b.addEventListener("click", () => {
    leer();
    ins.validaciones.splice(Number(b.dataset.quitar), 1);
    if (borrador.pistasCand?.indice === Number(b.dataset.quitar)) borrador.pistasCand = null;
    pintarEditor(param);
  });
  $("#cancelar-editor").addEventListener("click", () => { borrador = null; });
  $("#form-editor").addEventListener("submit", (e) => {
    e.preventDefault();
    leer();
    ins.validaciones = ins.validaciones.filter((v) => Object.values(v).some((x) => x !== null && x !== ""));
    for (const v of ins.validaciones) if (v.referencia || v.n || v.confiabilidad) v.verificado = v.verificado || hoy();
    if (!ins.id) {
      let id = D.slug(ins.sigla || ins.nombre);
      const ocupados = new Set(todos().map((i) => i.id));
      for (let k = 2; ocupados.has(id); k++) id = `${D.slug(ins.sigla || ins.nombre)}-${k}`;
      ins.id = id;
    }
    ins.editado = hoy();
    const i = datos.propios.findIndex((p) => p.id === ins.id);
    if (i >= 0) datos.propios[i] = clonar(ins); else datos.propios.push(clonar(ins));
    guardar();
    borrador = null;
    toast("Guardado");
    location.hash = `#ficha/${encodeURIComponent(ins.id)}`;
  });
}

// ---------- estado de sincronización ----------
const TEXTO_SYNC = {
  [ESTADOS.SIN_CONFIGURAR]: "Sin conectar", [ESTADOS.BLOQUEADO]: "Falta contraseña", [ESTADOS.SINCRONIZADO]: "Sincronizado",
  [ESTADOS.PENDIENTE]: "Guardando…", [ESTADOS.SINCRONIZANDO]: "Sincronizando…", [ESTADOS.ERROR]: "Error", [ESTADOS.SIN_CONEXION]: "Sin conexión",
};
// Avisos arriba de la vista: entran y salen con movimiento (efecto 6); si el aviso no cambió, no se vuelve a pintar.
function ponerAvisos(html) {
  const caja = $("#avisos");
  if (caja.dataset.html === html) return;
  caja.dataset.html = html;
  const viejos = [...caja.children];
  if (MV()) viejos.forEach((el) => MV().quitar(el)); else viejos.forEach((el) => el.remove());
  if (html) caja.insertAdjacentHTML("beforeend", html);
}
// Al quedar sincronizado, el punto se vuelve un check que se dibuja (efecto 12).
const CHECK_SYNC = `<svg class="check-sync" viewBox="0 0 12 12" aria-hidden="true"><path class="mv-trazo" pathLength="1" d="M2.4 6.4l2.4 2.4 4.8-5.2"/></svg>`;
function pintarEstadoSync(e, mensaje) {
  const b = $("#boton-sync");
  const antes = b.dataset.estado;
  b.dataset.estado = e;
  const icono = $(".icono-sync", b);
  if (icono && e !== antes) icono.innerHTML = e === ESTADOS.SINCRONIZADO ? CHECK_SYNC : `<span class="punto"></span>`;
  $(".texto", b).textContent = TEXTO_SYNC[e] || e;
  b.title = mensaje || TEXTO_SYNC[e] || "";
  if (e === ESTADOS.ERROR) {
    ponerAvisos(`<div class="aviso alerta mv-aviso"><p><b>No se pudo sincronizar.</b> ${esc(mensaje)} Tus datos siguen guardados en este dispositivo.</p>
      <button class="boton" data-accion-app="reintentar">Reintentar</button></div>`);
  } else if (e === ESTADOS.BLOQUEADO) {
    ponerAvisos(`<div class="aviso alerta mv-aviso"><p>${esc(mensaje || "Escribe tu contraseña de cifrado para sincronizar en este dispositivo.")}</p>
      <button class="boton primario" data-accion-app="desbloquear">Escribir contraseña</button></div>`);
  } else if (e === ESTADOS.SIN_CONFIGURAR && !datos.ajustes.avisoSyncOculto && (datos.propios.length || datos.marcas.length)) {
    ponerAvisos(`<div class="aviso mv-aviso"><p>Tus favoritos, notas e instrumentos agregados están solo en este dispositivo. Conecta tu repo privado <code>instrumentos-datos</code> para tenerlos también en el PC o el celular.</p>
      <button class="boton primario" data-accion-app="conectar">Conectar</button>
      <button class="boton fantasma" data-accion-app="ocultar-aviso-sync">Después</button></div>`);
  } else ponerAvisos("");
  if ($("#dialogo-ajustes").open) pintarAjustesSync();
}

let temporizadorToast;
function toast(texto, { deshacer = null } = {}) {
  document.querySelector(".toast")?.remove();
  const t = document.createElement("div");
  t.className = "toast mv-aviso";
  const quitar = () => (MV() ? MV().quitar(t) : t.remove());
  t.setAttribute("role", "status");
  t.innerHTML = `<span>${esc(texto)}</span>${deshacer ? "<button>Deshacer</button>" : ""}`;
  if (deshacer) $("button", t).onclick = () => { deshacer(); quitar(); };
  (document.querySelector("dialog[open]") || document.body).append(t);
  clearTimeout(temporizadorToast);
  temporizadorToast = setTimeout(quitar, deshacer ? 6000 : 3000);
}

document.addEventListener("click", (e) => {
  const b = e.target.closest("[data-accion-app]");
  if (b) {
    switch (b.dataset.accionApp) {
      case "conectar": abrirConectar(); break;
      case "desbloquear": case "reintentar": case "sincronizar-ya": sync.sincronizar({ interactivo: true }); break;
      case "olvidar-clave": if (confirm("¿Olvidar la contraseña en este dispositivo? Se pedirá otra vez al sincronizar.")) sync.olvidarContrasena(); break;
      case "ocultar-aviso-sync": datos.ajustes.avisoSyncOculto = true; guardar(); ponerAvisos(""); break;
      case "desconectar": if (confirm("¿Desconectar este dispositivo de GitHub? Tus datos siguen aquí y en GitHub; solo deja de sincronizar.")) sync.desconectar(); break;
    }
  }
  if (e.target.matches("[data-cerrar]")) e.target.closest("dialog").close();
});
for (const d of $$("dialog")) d.addEventListener("click", (e) => {
  if (e.target !== d) return;
  const r = d.getBoundingClientRect();
  if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) d.close();
});

// ---------- ajustes ----------
$("#boton-ajustes").addEventListener("click", () => {
  $("#version").textContent = VERSION;
  $("#fecha-catalogo").textContent = publicado.catalogo.actualizado || "—";
  pintarAjustesApariencia();
  pintarAjustesSync();
  $("#dialogo-ajustes").showModal();
});
$("#boton-sync").addEventListener("click", () => (sync.estado === ESTADOS.SIN_CONFIGURAR ? abrirConectar() : sync.sincronizar({ interactivo: true })));
function pintarAjustesApariencia() {
  for (const b of $("#opciones-tema").children) b.setAttribute("aria-pressed", String(b.dataset.tema === temaDispositivo()));
  $("#opciones-estilo").innerHTML = opcionesEstilo(datos.ajustes.estilo);
  $("#seccion-tono").hidden = datos.ajustes.estilo !== "sobrio";
  if (window.Apariencia) {
    window.Apariencia.pintarTonos($("#opciones-tono"));
    window.Apariencia.pintarMovimiento($("#opciones-movimiento"));
  }
}
// El estilo y el modo nuevos se extienden en círculo desde el botón (efecto 11).
const conCirculo = (e, cambio) => (MV() ? MV().cambiarTema(e, cambio) : cambio());
$("#opciones-estilo").addEventListener("click", (e) => {
  const b = e.target.closest("[data-estilo]");
  if (!b) return;
  datos.ajustes.estilo = b.dataset.estilo;
  conCirculo(e, () => { datos.ajustes.estilo = aplicarApariencia(b.dataset.estilo); });
  guardar();
  pintarAjustesApariencia();
});
$("#opciones-tema").addEventListener("click", (e) => {
  const b = e.target.closest("[data-tema]");
  if (!b) return;
  guardarTema(b.dataset.tema);
  conCirculo(e, () => aplicarApariencia(datos.ajustes.estilo));
  pintarAjustesApariencia();
});
$("#boton-csv").addEventListener("click", () => descargar(`instrumentos-${hoy()}.csv`, D.aCsv(D.ordenar(todos())), "text/csv;charset=utf-8"));
$("#boton-json").addEventListener("click", () => descargar("catalogo.json", JSON.stringify(D.aCatalogoJson(todos()), null, 1) + "\n", "application/json"));

function pintarAjustesSync() {
  const c = sync.config;
  const info = $("#info-sync");
  const botones = $("#botones-sync");
  if (!c) {
    info.textContent = "No está conectado. Tus datos viven solo en este dispositivo.";
    botones.innerHTML = `<button class="boton primario" data-accion-app="conectar">Conectar con GitHub</button>`;
    return;
  }
  const cuando = sync.ultimaSincronizacion ? new Date(sync.ultimaSincronizacion).toLocaleString("es-CO") : "aún no";
  info.innerHTML = `Conectado a <code>${esc(c.usuario)}/${esc(c.repo)}</code> · ${esc(TEXTO_SYNC[sync.estado])} · última revisión: ${esc(cuando)}`;
  botones.innerHTML = `
    <button class="boton" data-accion-app="sincronizar-ya">Sincronizar ahora</button>
    ${sync.estado === ESTADOS.BLOQUEADO ? `<button class="boton" data-accion-app="desbloquear">Escribir contraseña</button>` : ""}
    <button class="boton" data-accion-app="conectar">Cambiar conexión</button>
    <button class="boton" data-accion-app="olvidar-clave">Olvidar contraseña aquí</button>
    <button class="boton peligro" data-accion-app="desconectar">Desconectar</button>`;
}

function abrirConectar() {
  const f = $("#form-conectar");
  const c = sync.config;
  if (c) { f.usuario.value = c.usuario; f.repo.value = c.repo; }
  $("#error-conectar").textContent = "";
  $("#dialogo-conectar").showModal();
}
$("#form-conectar").addEventListener("submit", async (e) => {
  e.preventDefault();
  const f = e.target;
  const boton = $("#boton-conectar-ok");
  boton.disabled = true;
  boton.textContent = "Probando…";
  $("#error-conectar").textContent = "";
  try {
    $("#dialogo-conectar").close();
    await sync.configurar({ usuario: f.usuario.value, repo: f.repo.value, token: f.token.value });
    f.token.value = "";
    if (sync.estado === ESTADOS.SINCRONIZADO) toast("Conectado con GitHub");
  } catch (err) {
    $("#error-conectar").textContent = err.message || String(err);
    $("#dialogo-conectar").showModal();
  } finally {
    boton.disabled = false;
    boton.textContent = "Conectar";
  }
});

function pedirContrasena({ isNew }) {
  return new Promise((resolver) => {
    const dlg = $("#dialogo-desbloquear");
    const f = $("#form-desbloquear");
    f.reset();
    $("#titulo-contrasena").textContent = isNew ? "Crea una contraseña de cifrado" : "Escribe tu contraseña de cifrado";
    $("#texto-contrasena").textContent = isNew
      ? "Cifra tus datos antes de subirlos a GitHub. Usa la misma en el PC y en el celular. Si la pierdes, no se pueden recuperar."
      : "Es la contraseña con la que cifraste tus datos de Instrumentos en tu otro dispositivo.";
    $("#repetir-contrasena").classList.toggle("oculto", !isNew);
    f.repetir.required = !!isNew;
    $("#error-desbloquear").textContent = "";
    const terminar = (valor) => {
      f.removeEventListener("submit", enviar);
      dlg.removeEventListener("close", cerrar);
      if (dlg.open) dlg.close();
      resolver(valor);
    };
    const enviar = (e) => {
      e.preventDefault();
      if (isNew && f.contrasena.value.length < 8) { $("#error-desbloquear").textContent = "Usa al menos 8 caracteres."; return; }
      if (isNew && f.contrasena.value !== f.repetir.value) { $("#error-desbloquear").textContent = "Las contraseñas no coinciden."; return; }
      terminar(f.contrasena.value);
    };
    const cerrar = () => terminar(null);
    f.addEventListener("submit", enviar);
    dlg.addEventListener("close", cerrar);
    dlg.showModal();
    f.contrasena.focus();
  });
}

// ---------- respaldo ----------
$("#boton-exportar").addEventListener("click", () =>
  descargar(`instrumentos-respaldo-${hoy()}.json`, JSON.stringify({ app: "instrumentos", version: VERSION, exportado: new Date().toISOString(), datos }, null, 2), "application/json"));
$("#archivo-importar").addEventListener("change", async (e) => {
  const archivo = e.target.files[0];
  e.target.value = "";
  if (!archivo) return;
  try {
    const json = JSON.parse(await archivo.text());
    const nuevos = json.app === "instrumentos" ? json.datos : json;
    if (!nuevos || !Array.isArray(nuevos.propios)) throw new Error("formato");
    if (!confirm("Esto reemplaza tus favoritos, notas e instrumentos agregados por los del respaldo. ¿Seguir?")) return;
    const antes = clonar(datos);
    datos = normalizar(nuevos);
    guardar();
    datos.ajustes.estilo = aplicarApariencia(datos.ajustes.estilo);
    pintar();
    $("#dialogo-ajustes").close();
    toast("Respaldo restaurado", { deshacer: () => { datos = antes; guardar(); pintar(); } });
  } catch {
    toast("Ese archivo no es un respaldo de Instrumentos.");
  }
});

// ---------- arranque ----------
listo = true;
pintarEstadoSync(sync.estado, sync.mensaje);
pintar();
sync.iniciar();
if ("serviceWorker" in navigator && location.protocol === "https:") navigator.serviceWorker.register("sw.js").catch(() => {});

// Funciones puras: juntar el catálogo publicado con lo tuyo, filtrar, ordenar, citar y exportar.
// No tocan el DOM, así que se prueban con node (pruebas/datos.test.mjs).

export const AREAS = [
  { id: "clinica", nombre: "Clínica" },
  { id: "salud", nombre: "Salud" },
  { id: "neuropsicologia", nombre: "Neuropsicología" },
  { id: "forense", nombre: "Forense" },
  { id: "organizacional", nombre: "Organizacional" },
  { id: "infantil", nombre: "Infantil" },
  { id: "social", nombre: "Social" },
  { id: "educativa", nombre: "Educativa" },
];
export const nombreArea = (id) => AREAS.find((a) => a.id === id)?.nombre || id || "Sin área";

export const ACCESOS = { libre: "Uso libre", comercial: "Comercial", restringido: "Restringido" };

export const CAMPOS_VALIDACION = [
  ["referencia", "Referencia (APA)"],
  ["doi", "DOI"],
  ["url", "Enlace"],
  ["anio", "Año"],
  ["ciudad", "Ciudad o región"],
  ["poblacion", "Población"],
  ["n", "Muestra (n)"],
  ["edad", "Edad"],
  ["confiabilidad", "Confiabilidad"],
  ["validez", "Validez"],
  ["punto_corte", "Punto de corte"],
  ["baremos", "Baremos colombianos"],
  ["fuente_datos", "De dónde salen las cifras"],
];

export function normalizar(t) {
  return String(t ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
}

const vacio = (v) => v === null || v === undefined || (typeof v === "string" && v.trim() === "");

/** Junta el catálogo publicado con tus instrumentos. Uno tuyo con el mismo id reemplaza al publicado. */
export function combinar(publicados = [], propios = []) {
  const porId = new Map(publicados.map((i) => [i.id, { ...i, origen: "catalogo" }]));
  for (const p of propios) {
    if (!p || !p.id || p.deleted) continue;
    const base = porId.get(p.id);
    porId.set(p.id, { ...p, origen: base ? "editado" : "propio" });
  }
  return [...porId.values()];
}

/** ¿Alguna validación dice que tiene baremos colombianos? ("No reporta…" no cuenta). */
export function tieneBaremos(ins) {
  return (ins.validaciones || []).some((v) => !vacio(v.baremos) && !/^\s*no\b/i.test(v.baremos) && !/indica que no/i.test(v.baremos));
}
export const tieneCorte = (ins) => (ins.validaciones || []).some((v) => !vacio(v.punto_corte) && !/^\s*no\b/i.test(v.punto_corte));
export const ultimoAnio = (ins) => Math.max(0, ...(ins.validaciones || []).map((v) => Number(v.anio) || 0));
export const totalMuestra = (ins) => (ins.validaciones || []).reduce((s, v) => s + (Number(v.n) || 0), 0);

export function textoBusqueda(ins) {
  const partes = [ins.sigla, ins.nombre, ins.constructo, nombreArea(ins.area), ins.autores_originales, ins.notas];
  for (const v of ins.validaciones || []) partes.push(v.referencia, v.ciudad, v.poblacion);
  return normalizar(partes.filter(Boolean).join(" "));
}

/**
 * filtros: { texto, area, acceso ("libre"|"comercial"|"restringido"|"sin"), baremos, corte, favoritos }
 * marcas: Map id → { favorito }
 */
export function filtrar(lista, filtros = {}, marcas = new Map()) {
  const palabras = normalizar(filtros.texto || "").split(/\s+/).filter(Boolean);
  return lista.filter((ins) => {
    if (filtros.area && ins.area !== filtros.area) return false;
    if (filtros.acceso === "sin" ? !vacio(ins.acceso) : filtros.acceso && ins.acceso !== filtros.acceso) return false;
    if (filtros.baremos && !tieneBaremos(ins)) return false;
    if (filtros.corte && !tieneCorte(ins)) return false;
    if (filtros.favoritos && !marcas.get(ins.id)?.favorito) return false;
    if (palabras.length) {
      const t = textoBusqueda(ins);
      if (!palabras.every((p) => t.includes(p))) return false;
    }
    return true;
  });
}

export function ordenar(lista, como = "nombre") {
  const nombre = (i) => normalizar(i.sigla || i.nombre);
  const copia = [...lista];
  if (como === "reciente") copia.sort((a, b) => ultimoAnio(b) - ultimoAnio(a) || nombre(a).localeCompare(nombre(b)));
  else if (como === "muestra") copia.sort((a, b) => totalMuestra(b) - totalMuestra(a) || nombre(a).localeCompare(nombre(b)));
  else copia.sort((a, b) => nombre(a).localeCompare(nombre(b), "es"));
  return copia;
}

export const enlaceDoi = (doi) => (vacio(doi) ? null : `https://doi.org/${String(doi).trim()}`);

/** Cita APA lista para pegar: la referencia tal como está en la ficha, con el DOI como enlace. */
export function citaApa(v) {
  if (!v || vacio(v.referencia)) return "";
  let r = v.referencia.trim();
  const doi = enlaceDoi(v.doi);
  if (doi && !r.includes(v.doi)) r = r.replace(/\s*$/, "") + " " + doi;
  return r;
}

/** Arma una referencia provisional a partir de un candidato del buscador (para que la completes). */
export function referenciaDesdeCandidato(c) {
  const autores = (c.autores || []).filter(Boolean);
  const listaAutores = autores.length === 0 ? "" :
    autores.length === 1 ? autores[0] :
    autores.length <= 20 ? autores.slice(0, -1).join(", ") + " y " + autores[autores.length - 1] :
    autores.slice(0, 19).join(", ") + ", … " + autores[autores.length - 1];
  const partes = [listaAutores && (listaAutores.endsWith(".") ? listaAutores : `${listaAutores}.`), `(${c.anio || "s. f."}).`, c.titulo && `${c.titulo.replace(/\.$/, "")}.`, c.revista && `${c.revista}.`];
  return partes.filter(Boolean).join(" ");
}

/** Validaciones de candidatos ya pasados a tus instrumentos (por DOI o título), para no ofrecerlos de nuevo. */
export function candidatosPendientes(candidatos = [], instrumentos = [], descartados = new Set()) {
  const dois = new Set();
  const refs = [];
  for (const i of instrumentos) for (const v of i.validaciones || []) {
    if (v.doi) dois.add(String(v.doi).toLowerCase());
    if (v.referencia) refs.push(normalizar(v.referencia));
  }
  return candidatos.filter((c) => {
    if (descartados.has(c.id)) return false;
    if (c.doi && dois.has(String(c.doi).toLowerCase())) return false;
    const t = normalizar(c.titulo).slice(0, 60);
    return !(t && refs.some((r) => r.includes(t)));
  });
}

const csvCelda = (v) => {
  const s = v === null || v === undefined ? "" : String(v);
  return /[",\n;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

/** Una fila por validación (o una por instrumento si no tiene). Lista para Excel o pandas. */
export function aCsv(lista) {
  const cab = ["id", "sigla", "nombre", "constructo", "area", "items", "acceso", "origen", ...CAMPOS_VALIDACION.map(([k]) => k)];
  const filas = [cab.join(",")];
  for (const ins of lista) {
    const base = [ins.id, ins.sigla, ins.nombre, ins.constructo, ins.area, ins.items, ins.acceso, ins.origen];
    const vals = ins.validaciones?.length ? ins.validaciones : [{}];
    for (const v of vals) filas.push([...base, ...CAMPOS_VALIDACION.map(([k]) => v[k])].map(csvCelda).join(","));
  }
  return "﻿" + filas.join("\n") + "\n";
}

/** El catálogo combinado con el mismo formato de datos/catalogo.json (para subir tus aportes al repo). */
export function aCatalogoJson(lista, hoy = new Date().toISOString().slice(0, 10)) {
  const limpio = lista.map(({ origen, editado, ...resto }) => resto);
  return { esquema: 1, actualizado: hoy, instrumentos: ordenar(limpio, "nombre") };
}

export function slug(t) {
  return normalizar(t).replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "instrumento";
}

export function instrumentoVacio() {
  return { id: "", nombre: "", sigla: "", constructo: "", area: "clinica", items: null, autores_originales: null,
    acceso: null, acceso_fuente: null, validaciones: [], notas: null };
}
export function validacionVacia() {
  return Object.fromEntries(CAMPOS_VALIDACION.map(([k]) => [k, null]));
}

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as D from "../js/datos.js";

const cat = JSON.parse(readFileSync(new URL("../datos/catalogo.json", import.meta.url)));

test("el catálogo sembrado es válido", () => {
  const ids = new Set();
  for (const i of cat.instrumentos) {
    assert.ok(i.id && !ids.has(i.id), "id único: " + i.id);
    ids.add(i.id);
    assert.ok(i.nombre, "nombre en " + i.id);
    assert.ok(D.AREAS.some((a) => a.id === i.area), "área conocida en " + i.id);
    assert.ok(i.acceso === null || i.acceso in D.ACCESOS, "acceso en " + i.id);
    for (const v of i.validaciones) {
      assert.ok(v.referencia && v.url, "referencia y enlace en " + i.id);
      assert.ok(v.fuente_datos, "fuente de las cifras en " + i.id);
      assert.ok(v.n === null || Number.isInteger(v.n), "n entero en " + i.id);
      if (v.doi) assert.match(v.doi, /^10\.\d{4,9}\//, "DOI en " + i.id);
    }
  }
  assert.ok(cat.instrumentos.length >= 25);
});

test("combinar: lo tuyo reemplaza al publicado y suma lo nuevo", () => {
  const l = D.combinar([{ id: "a", nombre: "A" }, { id: "b", nombre: "B" }], [{ id: "a", nombre: "A2" }, { id: "c", nombre: "C" }, { id: "d", deleted: true }]);
  assert.deepEqual(l.map((i) => [i.id, i.nombre, i.origen]), [["a", "A2", "editado"], ["b", "B", "catalogo"], ["c", "C", "propio"]]);
});

test("filtros", () => {
  const l = D.combinar(cat.instrumentos, []);
  assert.ok(D.filtrar(l, { texto: "depresion" }).some((i) => i.id === "phq-9"));
  assert.ok(D.filtrar(l, { texto: "bucaramanga" }).length >= 3);
  assert.ok(D.filtrar(l, { area: "forense" }).every((i) => i.area === "forense"));
  const conBaremos = D.filtrar(l, { baremos: true }).map((i) => i.id);
  assert.ok(conBaremos.includes("bateria-riesgo-psicosocial"));
  assert.ok(!conBaremos.includes("bdi-ii"), "‘no reporta datos normativos’ no cuenta");
  assert.ok(!conBaremos.includes("cbcl"));
  assert.ok(D.filtrar(l, { acceso: "libre" }).length >= 2);
  const fav = new Map([["moca", { favorito: true }]]);
  assert.deepEqual(D.filtrar(l, { favoritos: true }, fav).map((i) => i.id), ["moca"]);
});

test("ordenar y citar", () => {
  const l = D.ordenar(D.combinar(cat.instrumentos, []), "reciente");
  assert.ok(D.ultimoAnio(l[0]) >= D.ultimoAnio(l[l.length - 1]));
  const cita = D.citaApa({ referencia: "Autor, A. (2020). Título. Revista, 1(1), 1-2.", doi: "10.1/x" });
  assert.equal(cita, "Autor, A. (2020). Título. Revista, 1(1), 1-2. https://doi.org/10.1/x");
});

test("candidatos pendientes y referencia provisional", () => {
  const ins = [{ validaciones: [{ doi: "10.1/YA", referencia: "X (2020). Validación del PHQ en Cali." }] }];
  const c = [{ id: "1", doi: "10.1/ya", titulo: "otra" }, { id: "2", titulo: "Validación del PHQ en Cali" }, { id: "3", titulo: "Nueva" }, { id: "4", titulo: "Descartada" }];
  assert.deepEqual(D.candidatosPendientes(c, ins, new Set(["4"])).map((x) => x.id), ["3"]);
  assert.equal(D.referenciaDesdeCandidato({ autores: ["Pérez, A.", "Gómez, B."], anio: 2025, titulo: "Título", revista: "Revista" }),
    "Pérez, A. y Gómez, B. (2025). Título. Revista.");
});

test("csv", () => {
  const csv = D.aCsv(D.combinar(cat.instrumentos, []));
  const filas = csv.trim().split("\n");
  assert.ok(filas.length > cat.instrumentos.length);
  assert.ok(filas[0].includes("confiabilidad"));
});

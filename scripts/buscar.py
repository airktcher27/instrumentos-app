#!/usr/bin/env python3
"""Busca artículos nuevos de validación de instrumentos psicológicos en Colombia.

Fuentes:
  - OpenAlex: indexa SciELO y Redalyc; filtra por autores con afiliación en Colombia.
  - SciELO (búsqueda directa en search.scielo.org, colección Colombia).
  - Repositorio Institucional de la UNAL (API REST de DSpace 7).

No toca el catálogo: deja los hallazgos en datos/candidatos.json para que los revises
en la pestaña «Por revisar» de la app. Las cifras que encuentra en los resúmenes (n, alfa,
omega) son pistas automáticas: compruébalas en el artículo antes de pasarlas al catálogo.

Solo usa la biblioteca estándar de Python (3.10+).

Uso:
  python scripts/buscar.py                 # todas las fuentes
  python scripts/buscar.py --fuentes openalex,unal --max 30
  python scripts/buscar.py --solo-generales  # sin consultas por instrumento
"""
from __future__ import annotations

import argparse
import datetime as dt
import hashlib
import html
import json
import re
import sys
import time
import unicodedata
import urllib.error
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET
from pathlib import Path

RAIZ = Path(__file__).resolve().parent.parent
CATALOGO = RAIZ / "datos" / "catalogo.json"
CANDIDATOS = RAIZ / "datos" / "candidatos.json"

AGENTE = "instrumentos-app/1.0 (catalogo academico personal; +https://github.com/airktcher27/instrumentos-app)"
MAX_CANDIDATOS = 600
PAUSA = 1.0  # segundos entre consultas, para no cargar a las fuentes

# Consultas generales: buscan validaciones de cualquier instrumento.
CONSULTAS_GENERALES = [
    "validación propiedades psicométricas Colombia",
    "adaptación escala psicométrica Colombia",
    "baremos Colombia prueba psicológica",
    "análisis factorial confirmatorio escala Colombia",
    "validity reliability scale Colombian sample",
    "psychometric properties Colombian adolescents",
    "datos normativos neuropsicológicos Colombia",
    "confiabilidad cuestionario estudiantes universitarios colombianos",
]

PALABRAS_VALIDACION = re.compile(
    r"psicom[eé]tric|psychometric|validaci[oó]n|validez|validity|validation|confiabilidad|reliability|"
    r"fiabilidad|baremo|normas|normative|norms|factorial|adaptaci[oó]n|adaptation|invarian",
    re.I,
)


# ----------------------------------------------------------------- utilidades
def normalizar(texto: str) -> str:
    t = unicodedata.normalize("NFD", texto or "")
    t = "".join(c for c in t if unicodedata.category(c) != "Mn")
    return re.sub(r"[^a-z0-9]+", " ", t.lower()).strip()


def limpiar_doi(doi: str | None) -> str | None:
    if not doi:
        return None
    doi = doi.strip()
    doi = re.sub(r"^(https?://(dx\.)?doi\.org/|doi:\s*)", "", doi, flags=re.I)
    return doi.lower() if doi.startswith("10.") else None


def id_candidato(doi: str | None, titulo: str) -> str:
    base = doi or normalizar(titulo)
    return hashlib.sha1(base.encode("utf-8")).hexdigest()[:12]


def resumen_desde_indice(indice: dict | None) -> str:
    """OpenAlex entrega el resumen como índice invertido {palabra: [posiciones]}."""
    if not indice:
        return ""
    pos = {}
    for palabra, lugares in indice.items():
        for p in lugares:
            pos[p] = palabra
    return " ".join(pos[i] for i in sorted(pos))


def _coef(texto: str) -> str:
    """'0,87' o '.87' → '0.87'."""
    t = texto.replace(",", ".")
    return t if t.startswith("0") else "0" + t


def pistas(texto: str) -> dict:
    """Saca cifras sueltas del resumen. Son pistas, no datos comprobados."""
    t = texto or ""
    out = {}
    m = re.search(r"\b[nN]\s*=\s*([\d\.\s,]{1,9}\d)", t)
    if m:
        num = re.sub(r"[\s\.,]", "", m.group(1))
        if num.isdigit() and 10 <= int(num) <= 500000:
            out["n"] = int(num)
    if "n" not in out:
        m = re.search(r"(\d[\d\.,]{1,7})\s+(participantes|participants|estudiantes|students|adultos|adults|"
                      r"adolescentes|adolescents|niños|children|pacientes|patients|trabajadores|workers|personas)", t, re.I)
        if m:
            num = re.sub(r"[\.,]", "", m.group(1))
            if num.isdigit() and 10 <= int(num) <= 500000:
                out["n"] = int(num)
    alfas = re.findall(r"(?:α|alfa|alpha)(?:\s+de\s+cronbach|\s+cronbach)?\s*(?:=|:|de|of|fue|was)?\s*([0]?[\.,]\d{2,3})", t, re.I)
    if alfas:
        out["alfa"] = ", ".join(dict.fromkeys(_coef(a) for a in alfas[:4]))
    omegas = re.findall(r"(?:ω|omega)(?:\s+de\s+mcdonald|\s+mcdonald)?\s*(?:=|:|de|of)?\s*([0]?[\.,]\d{2,3})", t, re.I)
    if omegas:
        out["omega"] = ", ".join(dict.fromkeys(_coef(o) for o in omegas[:4]))
    if re.search(r"baremo|normas|normative data|datos normativos|percentil", t, re.I):
        out["menciona_baremos"] = True
    return out


def adivinar_instrumento(texto: str, catalogo: list[dict]) -> str | None:
    """Devuelve el id del instrumento del catálogo que se nombra en el título o resumen."""
    t = " " + normalizar(texto) + " "
    mejor = None
    for ins in catalogo:
        nombres = [ins.get("sigla"), ins.get("nombre")]
        for nombre in filter(None, nombres):
            n = normalizar(nombre)
            if len(n) < 3:
                continue
            if f" {n} " in t:
                largo = len(n)
                if not mejor or largo > mejor[1]:
                    mejor = (ins["id"], largo)
    return mejor[0] if mejor else None


def pedir(url: str, *, aceptar: str = "application/json", intentos: int = 3, tiempo: int = 30) -> bytes:
    ultimo = None
    for i in range(intentos):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": AGENTE, "Accept": aceptar})
            with urllib.request.urlopen(req, timeout=tiempo) as r:
                return r.read()
        except urllib.error.HTTPError as e:
            ultimo = e
            if e.code in (400, 401, 403, 404):
                break
        except Exception as e:  # red caída, tiempo agotado…
            ultimo = e
        time.sleep(2 * (i + 1))
    raise RuntimeError(f"{url[:90]}… → {ultimo}")


def pedir_json(url: str) -> dict:
    return json.loads(pedir(url).decode("utf-8"))


# ----------------------------------------------------------------- fuentes
def de_openalex(consulta: str, maximo: int) -> list[dict]:
    params = {
        "search": consulta,
        "filter": "authorships.countries:CO,publication_year:>1995,type:article",
        "per-page": str(min(maximo, 50)),
        "sort": "publication_date:desc",
        "select": "id,doi,display_name,publication_year,authorships,primary_location,abstract_inverted_index",
    }
    datos = pedir_json("https://api.openalex.org/works?" + urllib.parse.urlencode(params))
    out = []
    for w in datos.get("results", []):
        loc = w.get("primary_location") or {}
        fuente = (loc.get("source") or {})
        url = loc.get("landing_page_url") or w.get("doi") or w.get("id")
        sitio = (url or "").lower()
        etiqueta = "SciELO" if "scielo" in sitio else "Redalyc" if "redalyc" in sitio else "OpenAlex"
        out.append({
            "titulo": w.get("display_name") or "",
            "autores": [a.get("author", {}).get("display_name", "") for a in (w.get("authorships") or [])][:12],
            "anio": w.get("publication_year"),
            "revista": fuente.get("display_name"),
            "doi": limpiar_doi(w.get("doi")),
            "url": url,
            "fuente": etiqueta,
            "resumen": resumen_desde_indice(w.get("abstract_inverted_index")),
        })
    return out


def de_scielo(consulta: str, maximo: int) -> list[dict]:
    """Búsqueda del portal search.scielo.org (colección Colombia), en formato RSS."""
    params = [
        ("q", consulta), ("lang", "es"), ("count", str(min(maximo, 50))), ("from", "0"),
        ("output", "rss"), ("sort", "YEAR_DESC"), ("filter[in][]", "col"),
    ]
    xml = pedir("https://search.scielo.org/?" + urllib.parse.urlencode(params), aceptar="application/rss+xml, text/xml")
    raiz = ET.fromstring(xml)
    out = []
    for item in raiz.iter("item"):
        titulo = html.unescape((item.findtext("title") or "").strip())
        enlace = (item.findtext("link") or "").strip()
        desc = re.sub(r"<[^>]+>", " ", html.unescape(item.findtext("description") or ""))
        anio = None
        m = re.search(r"\b(19|20)\d{2}\b", item.findtext("pubDate") or desc)
        if m:
            anio = int(m.group(0))
        doi = None
        m = re.search(r"10\.\d{4,9}/[^\s\"<>]+", desc + " " + enlace)
        if m:
            doi = limpiar_doi(m.group(0).rstrip(".,;"))
        autores = [a.text.strip() for a in item.iter() if a.tag.endswith("creator") and a.text]
        out.append({"titulo": titulo, "autores": autores[:12], "anio": anio, "revista": None, "doi": doi,
                    "url": enlace, "fuente": "SciELO", "resumen": re.sub(r"\s+", " ", desc).strip()})
    return out


def de_unal(consulta: str, maximo: int) -> list[dict]:
    """Repositorio Institucional UNAL (DSpace 7)."""
    params = {"query": consulta, "dsoType": "ITEM", "size": str(min(maximo, 40)), "sort": "dc.date.issued,DESC"}
    datos = pedir_json("https://repositorio.unal.edu.co/server/api/discover/search/objects?" + urllib.parse.urlencode(params))
    objetos = (((datos.get("_embedded") or {}).get("searchResult") or {}).get("_embedded") or {}).get("objects", [])
    out = []
    for o in objetos:
        item = ((o.get("_embedded") or {}).get("indexableObject")) or {}
        md = item.get("metadata") or {}
        val = lambda k: [x.get("value", "") for x in md.get(k, [])]
        titulo = (val("dc.title") or [item.get("name", "")])[0]
        fecha = (val("dc.date.issued") or [""])[0]
        uri = (val("dc.identifier.uri") or [""])[0] or (f"https://repositorio.unal.edu.co/handle/{item['handle']}" if item.get("handle") else "")
        doi = next((limpiar_doi(d) for d in val("dc.identifier.doi") if limpiar_doi(d)), None)
        tipo = ", ".join(val("dc.type"))
        out.append({
            "titulo": titulo,
            "autores": val("dc.contributor.author")[:12],
            "anio": int(fecha[:4]) if fecha[:4].isdigit() else None,
            "revista": tipo or "Repositorio UNAL",
            "doi": doi,
            "url": uri,
            "fuente": "UNAL",
            "resumen": " ".join(val("dc.description.abstract"))[:3000],
        })
    return out


FUENTES = {"openalex": de_openalex, "scielo": de_scielo, "unal": de_unal}


# ----------------------------------------------------------------- proceso
def consultas_por_instrumento(catalogo: list[dict]) -> list[str]:
    out = []
    for ins in catalogo:
        nombre = ins.get("sigla") or ins.get("nombre")
        if nombre:
            out.append(f"{nombre} Colombia validación")
    return out


def es_relevante(c: dict) -> bool:
    texto = f"{c['titulo']} {c.get('resumen', '')}"
    return bool(PALABRAS_VALIDACION.search(texto))


def cargar_json(ruta: Path, defecto):
    try:
        return json.loads(ruta.read_text(encoding="utf-8"))
    except FileNotFoundError:
        return defecto


def ejecutar(fuentes: list[str], maximo: int, solo_generales: bool, hoy: str | None = None) -> dict:
    hoy = hoy or dt.date.today().isoformat()
    catalogo = cargar_json(CATALOGO, {"instrumentos": []}).get("instrumentos", [])
    previo = cargar_json(CANDIDATOS, {"candidatos": []})
    ya = {c["id"]: c for c in previo.get("candidatos", [])}

    dois_catalogo = {limpiar_doi(v.get("doi")) for i in catalogo for v in i.get("validaciones", []) if v.get("doi")}
    titulos_catalogo = {normalizar(v.get("referencia", ""))[:80] for i in catalogo for v in i.get("validaciones", [])}

    consultas = list(CONSULTAS_GENERALES)
    if not solo_generales:
        consultas += consultas_por_instrumento(catalogo)

    estado = {}
    nuevos = 0
    for nombre in fuentes:
        funcion = FUENTES[nombre]
        hallados = 0
        errores = []
        for consulta in consultas:
            try:
                resultados = funcion(consulta, maximo)
            except Exception as e:  # una fuente caída no detiene a las demás
                errores.append(str(e))
                if len(errores) >= 3 and hallados == 0:
                    break  # la fuente no responde: no insistir con cada consulta
                continue
            finally:
                time.sleep(PAUSA)
            for r in resultados:
                if not r.get("titulo") or not es_relevante(r):
                    continue
                if r.get("doi") and r["doi"] in dois_catalogo:
                    continue
                if any(normalizar(r["titulo"])[:60] in t for t in titulos_catalogo if t):
                    continue
                cid = id_candidato(r.get("doi"), r["titulo"])
                hallados += 1
                if cid in ya:
                    ya[cid]["visto"] = hoy
                    continue
                texto = f"{r['titulo']} {r.get('resumen', '')}"
                ya[cid] = {
                    "id": cid,
                    "titulo": r["titulo"].strip(),
                    "autores": [a for a in r.get("autores", []) if a],
                    "anio": r.get("anio"),
                    "revista": r.get("revista"),
                    "doi": r.get("doi"),
                    "url": r.get("url"),
                    "fuente": r["fuente"],
                    "consulta": consulta,
                    "instrumento": adivinar_instrumento(texto, catalogo),
                    "pistas": pistas(r.get("resumen", "")),
                    "resumen": (r.get("resumen") or "")[:900],
                    "encontrado": hoy,
                    "visto": hoy,
                }
                nuevos += 1
        estado[nombre] = {"ok": hallados > 0 or not errores, "hallados": hallados,
                          "errores": len(errores), "ultimo_error": errores[-1][:200] if errores else None}
        print(f"[{nombre}] {hallados} resultados relevantes, {len(errores)} errores", file=sys.stderr)

    lista = sorted(ya.values(), key=lambda c: (c.get("encontrado", ""), c.get("anio") or 0), reverse=True)[:MAX_CANDIDATOS]
    return {"esquema": 1, "actualizado": hoy, "nuevos": nuevos, "fuentes": estado, "candidatos": lista}


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--fuentes", default="openalex,scielo,unal", help="lista separada por comas")
    ap.add_argument("--max", type=int, default=25, help="resultados por consulta y fuente")
    ap.add_argument("--solo-generales", action="store_true")
    ap.add_argument("--simular", action="store_true", help="no guarda; imprime el resumen")
    a = ap.parse_args(argv)
    fuentes = [f.strip() for f in a.fuentes.split(",") if f.strip() in FUENTES]
    if not fuentes:
        ap.error("ninguna fuente válida: " + ", ".join(FUENTES))
    salida = ejecutar(fuentes, a.max, a.solo_generales)
    if a.simular:
        print(json.dumps({k: v for k, v in salida.items() if k != "candidatos"}, ensure_ascii=False, indent=1))
        return 0
    CANDIDATOS.write_text(json.dumps(salida, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    print(f"{salida['nuevos']} candidatos nuevos; {len(salida['candidatos'])} en total", file=sys.stderr)
    # Para el aviso por ntfy en GitHub Actions
    print(f"nuevos={salida['nuevos']}")
    return 0


if __name__ == "__main__":
    sys.exit(main())

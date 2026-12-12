"""Pruebas del buscador sin internet: python -m unittest discover -s pruebas"""
import json
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "scripts"))
import buscar  # noqa: E402


class Pistas(unittest.TestCase):
    def test_cifras_en_espanol(self):
        p = buscar.pistas("Participaron 1.159 estudiantes; α de Cronbach = 0,87 y ω = 0,91. Se presentan baremos.")
        self.assertEqual(p["n"], 1159)
        self.assertEqual(p["alfa"], "0.87")
        self.assertEqual(p["omega"], "0.91")
        self.assertTrue(p["menciona_baremos"])

    def test_cifras_en_ingles(self):
        p = buscar.pistas("A sample (n = 486) showed a Cronbach alpha of .80.")
        self.assertEqual(p, {"n": 486, "alfa": "0.80"})

    def test_sin_cifras(self):
        self.assertEqual(buscar.pistas(""), {})


class Utilidades(unittest.TestCase):
    def test_doi(self):
        self.assertEqual(buscar.limpiar_doi("https://doi.org/10.1016/J.X.1"), "10.1016/j.x.1")
        self.assertIsNone(buscar.limpiar_doi("no es doi"))

    def test_resumen_openalex(self):
        self.assertEqual(buscar.resumen_desde_indice({"hola": [0], "mundo": [1]}), "hola mundo")

    def test_adivinar(self):
        cat = [{"id": "phq-9", "sigla": "PHQ-9", "nombre": "Cuestionario de Salud del Paciente-9"},
               {"id": "audit", "sigla": "AUDIT", "nombre": "Test de alcohol"}]
        self.assertEqual(buscar.adivinar_instrumento("Validez del PHQ-9 en Cali", cat), "phq-9")
        self.assertIsNone(buscar.adivinar_instrumento("Otra escala", cat))


class Ejecutar(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())
        self.cat = self.tmp / "catalogo.json"
        self.can = self.tmp / "candidatos.json"
        self.cat.write_text(json.dumps({"instrumentos": [{"id": "phq-9", "sigla": "PHQ-9", "nombre": "PHQ",
            "validaciones": [{"doi": "10.1/ya", "referencia": "Ya está (2020). Validez ya conocida."}]}]}))
        buscar.CATALOGO, buscar.CANDIDATOS, buscar.PAUSA = self.cat, self.can, 0
        self.originales = dict(buscar.FUENTES)

    def tearDown(self):
        buscar.FUENTES.clear()
        buscar.FUENTES.update(self.originales)

    def test_filtra_dedup_y_errores(self):
        def falsa(consulta, maximo):
            return [
                {"titulo": "Propiedades psicométricas del PHQ-9 en Medellín", "autores": ["A"], "anio": 2025,
                 "revista": "R", "doi": "10.1/nuevo", "url": "u", "fuente": "SciELO", "resumen": "n = 300; α = 0,85"},
                {"titulo": "Ya conocida", "doi": "10.1/ya", "fuente": "SciELO", "resumen": "validación"},
                {"titulo": "Economía del café", "doi": "10.1/cafe", "fuente": "SciELO", "resumen": "precios"},
            ]

        def rota(consulta, maximo):
            raise RuntimeError("caída")

        buscar.FUENTES.update({"falsa": falsa, "rota": rota})
        r = buscar.ejecutar(["falsa", "rota"], 5, True, hoy="2026-12-12")
        self.assertEqual(r["nuevos"], 1)
        c = r["candidatos"][0]
        self.assertEqual(c["instrumento"], "phq-9")
        self.assertEqual(c["pistas"]["n"], 300)
        self.assertFalse(r["fuentes"]["rota"]["ok"])
        self.assertEqual(r["fuentes"]["rota"]["errores"], 3)  # deja de insistir
        # Segunda pasada: no lo cuenta como nuevo y conserva la fecha en que se encontró
        self.can.write_text(json.dumps(r))
        r2 = buscar.ejecutar(["falsa"], 5, True, hoy="2026-12-19")
        self.assertEqual(r2["nuevos"], 0)
        self.assertEqual(r2["candidatos"][0]["encontrado"], "2026-12-12")
        self.assertEqual(r2["candidatos"][0]["visto"], "2026-12-19")


if __name__ == "__main__":
    unittest.main()

# Instrumentos · validados en Colombia

Banco personal de pruebas psicológicas con su validación colombiana: muestra, confiabilidad, punto de corte, baremos y licencia, cada dato con su referencia. Parte de las «Apps de Mateo» (cinco estilos en claro, oscuro y Negro).

- **Web:** https://airktcher27.github.io/instrumentos-app/
- **Catálogo:** `datos/catalogo.json`. Cada cifra se leyó en la fuente que dice `fuente_datos`; lo que no se pudo comprobar está en `null` y la app lo muestra como «Sin comprobar». `acceso` solo se llena cuando una página oficial o del autor dice la licencia.
- **Buscador:** `scripts/buscar.py` (solo biblioteca estándar de Python). Busca cada lunes en OpenAlex (que indexa SciELO y Redalyc), SciELO y el repositorio de la UNAL, y deja los hallazgos en `datos/candidatos.json`. No cambia el catálogo: tú revisas cada artículo en la pestaña «Por revisar».
- **Tus datos:** favoritos, notas e instrumentos que agregues o corrijas van cifrados a tu repo privado `instrumentos-datos` con el módulo común de sincronización (`js/comun/`).

## Correr el buscador en tu PC

```
python scripts/buscar.py --fuentes openalex,unal --max 20
python scripts/buscar.py --simular        # solo muestra el resumen, no guarda
```

## Pruebas

```
npm run probar     # node --test y python -m unittest
```

## Agregar tus aportes al catálogo público

En Ajustes → Exportar → «Catálogo (.json)» se descarga el catálogo con lo tuyo incluido y con el mismo formato de `datos/catalogo.json`. Reemplaza ese archivo en el repo y súbelo.

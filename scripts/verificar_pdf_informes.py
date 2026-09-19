"""Muestra reproducible de QA, sin cuentas ni datos reales. Ejecutar desde la raíz."""
from pathlib import Path
import sys

sys.path.insert(0,str(Path(__file__).resolve().parents[1]))

from app.reports.pdf import generate


def visual(tipo, index):
    places = [("Bogotá",4.71,-74.07,12),("Medellín",6.24,-75.58,7),("Cali",3.45,-76.53,5)]
    rows = []
    for i,(name,lat,lon,value) in enumerate(places):
        quote = f"{name}: {value} eventos; latitud {lat}, longitud {lon}."
        rows.append({"etiqueta":str(2023+i) if tipo == "linea" else name,"serie":"Observación","valor":value,"lat":lat,"lon":lon,"evidencia":{"doc_id":"QA-SINTETICO","chunk_id":f"qa-{i}","cita":quote}})
    return {"id":f"v{index}","tipo":tipo,"titulo":f"{tipo.upper()} | Datos sintéticos de verificación","descripcion":"Muestra exclusivamente para comprobar representación, paginación y trazabilidad. No representa resultados del corpus.","motivo":"Esta representación compara observaciones documentadas. Los mapas representan coordenadas WGS84 y sus intensidades, sin interpolación.","unidad":"eventos","datos":rows}


if __name__ == "__main__":
    out = Path("tmp/pdfs")
    out.mkdir(parents=True,exist_ok=True)
    snapshot = {"id":"qa-exportacion","usuario":"usuario.prueba","fecha_visible":"19/09/2026 12:00 UTC-05:00","titulo":"Conversación de prueba - exportaciones", "turnos":[
        {"orden":1,"fecha":"19/09/2026","pregunta":"Muestra tablas, gráficas, mapas de calor e información geoespacial.","respuesta":{"respuesta":"Los datos sintéticos permiten verificar que los valores y sus evidencias aparecen junto a cada visualización.","metadata":{}},"composicion":{"nota":"Muestra de QA; no usar como informe factual.","visuales":[visual(t,i) for i,t in enumerate(["tabla","barras","linea","apiladas","matriz","mapa","calor_geo"])]},"fuentes":[]}
    ]}
    (out/"informe-qa.pdf").write_bytes(generate(snapshot))
    import pypdfium2
    pdf = pypdfium2.PdfDocument(str(out/"informe-qa.pdf"))
    for i in range(len(pdf)):
        pdf[i].render(scale=1.3).to_pil().save(out/f"pagina-{i+1}.png")
    print(f"{len(pdf)} páginas renderizadas en {out}")

"""PDF vectorial en servidor. Sin HTML remoto, JavaScript ni capturas del chat."""
from __future__ import annotations

from io import BytesIO
from xml.sax.saxutils import escape

from reportlab.graphics.shapes import Circle, Drawing, Line, Rect, String
from reportlab.lib import colors
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import getSampleStyleSheet
from reportlab.lib.units import mm
from reportlab.platypus import Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle

BLUE = colors.HexColor("#195a97")
PALETTE = [BLUE, colors.HexColor("#ad522c"), colors.HexColor("#387455"), colors.HexColor("#7352a2")]


def ramp(v, low, high):
    t = (v - low) / (high - low) if high > low else .5
    return colors.Color(.88 - .78 * t, .94 - .59 * t, .99 - .39 * t)


def chart(v):
    """Representaciones acotadas y estáticas; datos completos en la tabla adjunta."""
    rows = v["datos"]
    d = Drawing(480, 290)
    kind = v["tipo"]
    values = [r["valor"] for r in rows]
    lo, hi = min(values), max(values)
    labels = list(dict.fromkeys(r["etiqueta"] for r in rows))
    series = list(dict.fromkeys(r["serie"] for r in rows))
    def text(x, y, value, size=8, color=colors.black):
        d.add(String(x, y, str(value), fontName="Helvetica", fontSize=size, fillColor=color))
    def short(s):
        return s if len(s) <= 22 else s[:19] + "..."
    if kind == "matriz":
        # No ocultar filas: dividir visuales muy grandes en la tabla, sin celdas falsas.
        cw, ch = 355 / max(1, len(series)), 225 / max(1, len(labels))
        for j, s in enumerate(series):
            text(115 + j * cw, 262, short(s), min(8, cw / 4))
        for i, label in enumerate(labels):
            text(0, 242 - i * ch, short(label), min(8, ch * .65))
        for r in rows:
            x, y = 110 + series.index(r["serie"]) * cw, 250 - (labels.index(r["etiqueta"]) + 1) * ch
            d.add(Rect(x, y, cw - 1, ch - 1, fillColor=ramp(r["valor"], lo, hi), strokeColor=None))
            text(x + 3, y + ch / 2, f'{r["valor"]:g}', min(8, cw / 5, ch * .65), colors.white if hi > lo and (r["valor"]-lo)/(hi-lo) > .6 else colors.black)
        text(110, 5, f"Escala: {lo:g} a {hi:g} {v['unidad']}")
    elif kind in {"mapa", "calor_geo"}:
        xs, ys = [r["lon"] for r in rows], [r["lat"] for r in rows]
        xmin, xmax = min(xs), max(xs)
        ymin, ymax = min(ys), max(ys)
        pad_x, pad_y = max((xmax-xmin)*.1, .05), max((ymax-ymin)*.1, .05)
        xmin, xmax, ymin, ymax = xmin-pad_x, xmax+pad_x, ymin-pad_y, ymax+pad_y
        for i in range(6):
            x, y = 45 + i*82, 40 + i*40
            d.add(Line(x, 40, x, 240, strokeColor=colors.lightgrey))
            d.add(Line(45, y, 455, y, strokeColor=colors.lightgrey))
            text(x-12, 25, f"{xmin+(xmax-xmin)*i/5:.2f}", 7)
            text(0, y, f"{ymin+(ymax-ymin)*i/5:.2f}", 7)
        for i, r in enumerate(rows):
            x, y = 45+(r["lon"]-xmin)/(xmax-xmin)*410, 40+(r["lat"]-ymin)/(ymax-ymin)*200
            d.add(Circle(x, y, 7 if kind == "calor_geo" else 4, fillColor=ramp(r["valor"], lo, hi), strokeColor=BLUE))
            if len(rows) <= 16:
                text(min(x+6, 390), min(y+5, 247), short(r["etiqueta"]), 7)
        text(40, 271, "WGS84 / longitud y latitud. Sin interpolación ni geocodificación.", 8)
        text(45, 5, f"Intensidad: {lo:g} a {hi:g} {v['unidad']}")
    elif kind == "barras":
        lower, upper = min(0, lo), max(0, hi)
        span = upper-lower or 1
        xval = lambda value: 140 + (value-lower)/span*290
        zero = xval(0)
        h = 230 / len(rows)
        d.add(Line(zero, 20, zero, 255, strokeColor=colors.grey))
        for i, r in enumerate(rows):
            y = 250-(i+1)*h
            text(0, y+h*.4, short(r["etiqueta"] + (" / " + r["serie"] if r["serie"] else "")), min(8, h*.65))
            x = xval(r["valor"])
            d.add(Rect(min(x,zero), y+2, max(abs(x-zero), .5), max(1,h-4), fillColor=BLUE, strokeColor=None))
            text(438, y+h*.4, f'{r["valor"]:g}', min(8,h*.65))
        text(140, 5, v["unidad"])
    else:
        grouped = {(r["etiqueta"], r["serie"]): r["valor"] for r in rows}
        lower = min(0,lo)
        upper = max(sum(grouped.get((label,s),0) for s in series) for label in labels) if kind == "apiladas" else max(0,hi)
        span = upper-lower or 1
        yval = lambda val: 55+(val-lower)/span*175
        for i in range(5):
            value = lower+span*i/4
            y = yval(value)
            d.add(Line(45,y,460,y,strokeColor=colors.lightgrey))
            text(0,y,f"{value:g}",7)
        cw = 410/max(1,len(labels))
        for i,label in enumerate(labels):
            if len(labels) <= 12 or i % max(1,len(labels)//8) == 0:
                text(45+i*cw,35,short(label),7)
        for j,s in enumerate(series):
            previous = None
            for i,label in enumerate(labels):
                value = grouped.get((label,s))
                if value is None:
                    previous = None
                    continue
                x,y = 45+i*cw+cw/2,yval(value)
                color = PALETTE[j % len(PALETTE)]
                if kind == "apiladas":
                    base = sum(grouped.get((label,other),0) for other in series[:j])
                    d.add(Rect(x-cw*.35,yval(base),cw*.7,value/span*175,fillColor=color,strokeColor=None))
                else:
                    if previous:
                        d.add(Line(*previous,x,y,strokeColor=color,strokeWidth=1.5))
                    d.add(Circle(x,y,2.5,fillColor=color,strokeColor=None))
                    previous = (x,y)
            text(45+(j%4)*108,270-(j//4)*13,short(s or v["unidad"]),8,PALETTE[j % len(PALETTE)])
    return d


def generate(snapshot, summary=None):
    stream = BytesIO()
    styles = getSampleStyleSheet()
    styles["BodyText"].fontSize = 9
    styles["BodyText"].leading = 13
    styles["BodyText"].spaceAfter = 6
    styles["Heading1"].textColor = BLUE
    def p(value, style="BodyText"):
        return Paragraph(escape(str(value)).replace("\n", "<br/>"), styles[style])
    flow = [p("Orión | Ad Astra", "Title"), p(summary.titulo if summary else snapshot["titulo"], "Heading1"),
            p("Informe resumido" if summary else "Conversación completa", "Heading2"),
            p(f"Exportado por {snapshot['usuario']} | {snapshot['fecha_visible']}"),
            p(f"Identificador: {snapshot['id']}"), Spacer(1, 8*mm)]
    def visual(v):
        intro = [p(v["titulo"], "Heading2"), p(v["descripcion"]), p("Por qué esta representación: " + v["motivo"])]
        for paragraph in intro:
            paragraph.keepWithNext = True
        flow.extend(intro)
        if v["tipo"] != "tabla":
            flow.append(chart(v))
        geo = v["tipo"] in {"mapa","calor_geo"}
        headers = ["Dato", "Serie", v["unidad"]] + (["Latitud", "Longitud"] if geo else [])
        data = [[p(h) for h in headers]]
        for r in v["datos"]:
            cells = [r["etiqueta"], r["serie"], f'{r["valor"]:g}'] + ([r["lat"],r["lon"]] if geo else [])
            data.append([p(c) for c in cells])
        table = Table(data, colWidths=([140,90,90,80,80] if geo else [210,150,120]), repeatRows=1, hAlign="LEFT")
        table.setStyle(TableStyle([("BACKGROUND",(0,0),(-1,0),colors.HexColor("#e6eef6")),("VALIGN",(0,0),(-1,-1),"TOP"),("LINEBELOW",(0,0),(-1,-1),.3,colors.lightgrey),("TOPPADDING",(0,0),(-1,-1),5),("BOTTOMPADDING",(0,0),(-1,-1),5)]))
        flow.append(table)
        for r in v["datos"]:
            e = r["evidencia"]
            flow.append(p(f"{r['etiqueta']} / {r['serie']}: {e['doc_id']} · {e['chunk_id']} — {e['cita']}"))
    if summary:
        for h in summary.hallazgos:
            flow.append(p(h.texto))
            flow.append(p("Sustento: turnos " + ", ".join(map(str,h.turnos))))
        if summary.limitaciones:
            flow.extend([p("Limitaciones", "Heading2"),p(summary.limitaciones)])
        selected = set(summary.visual_ids)
        for t in snapshot["turnos"]:
            for v in t["composicion"]["visuales"]:
                if v["id"] in selected:
                    visual(v)
    else:
        for t in snapshot["turnos"]:
            flow.extend([p(f"Turno {t['orden']} · {t['fecha']}","Heading2"), p("Usuario", "Heading3"),p(t["pregunta"]),p("Orión", "Heading3"),p(t["respuesta"]["respuesta"])])
            for a in t.get("adjuntos",[]):
                flow.append(p("Adjunto: " + a["nombre"] + " (" + a["via"] + ")"))
            if t["respuesta"]["metadata"].get("modo_simulado"):
                flow.append(p("Respuesta generada en modo simulado."))
            if t["composicion"].get("nota"):
                flow.append(p(t["composicion"]["nota"]))
            for v in t["composicion"]["visuales"]:
                visual(v)
    flow.append(p("Fuentes documentales", "Heading1"))
    seen = set()
    for t in snapshot["turnos"]:
        if summary and t["orden"] not in {i for h in summary.hallazgos for i in h.turnos} and not any(v["id"] in summary.visual_ids for v in t["composicion"]["visuales"]):
            continue
        for source in t.get("fuentes",[]):
            key = source["chunk_id"]
            if key not in seen:
                flow.append(p(f"{source.get('fuente') or source['doc_id']} | página {source.get('pagina') or 'no indicada'} | {source['doc_id']} | {key}"))
                seen.add(key)
    watermark = f"{snapshot['usuario']} | {snapshot['fecha_visible']}"
    def page(canvas, doc):
        canvas.saveState()
        canvas.setFillColor(BLUE)
        canvas.setFillAlpha(.13)
        canvas.translate(A4[0]/2, A4[1]/2)
        canvas.rotate(35)
        size = min(22, 460 / max(1, canvas.stringWidth(watermark,"Helvetica",1)))
        canvas.setFont("Helvetica",size)
        canvas.drawCentredString(0,0,watermark)
        canvas.restoreState()
        canvas.saveState()
        canvas.setFont("Helvetica",8)
        canvas.setFillColor(colors.grey)
        canvas.drawString(18*mm,12*mm,f"{snapshot['id']} | {snapshot['fecha_visible']}")
        canvas.drawRightString(A4[0]-18*mm,12*mm,f"Página {doc.page}")
        canvas.restoreState()
    SimpleDocTemplate(stream,pagesize=A4,rightMargin=18*mm,leftMargin=18*mm,topMargin=18*mm,bottomMargin=22*mm,title=snapshot["titulo"],author=snapshot["usuario"]).build(flow,onFirstPage=page,onLaterPages=page)
    return stream.getvalue()

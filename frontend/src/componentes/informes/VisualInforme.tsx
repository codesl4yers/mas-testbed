import { useState } from 'react'
import type { VisualInforme as Visual } from '../../servicios/informes'

const COLORS = ['#195a97', '#ad522c', '#387455', '#7352a2']
const f = (v: number) => new Intl.NumberFormat('es-CO', { maximumFractionDigits: 5 }).format(v)

export function VisualInforme({ visual: v }: { visual: Visual }) {
  const [zoom, setZoom] = useState(1)
  const [center, setCenter] = useState({ x: 0, y: 0 })
  const [seleccion, setSeleccion] = useState<number | null>(null)
  const geo = v.tipo === 'mapa' || v.tipo === 'calor_geo'
  const values = v.datos.map(d => d.valor)
  const low = Math.min(...values), high = Math.max(...values)
  const labels = [...new Set(v.datos.map(d => d.etiqueta))]
  const series = [...new Set(v.datos.map(d => d.serie))]
  const color = (value: number) => `hsl(208 70% ${94 - 57 * (high > low ? (value - low) / (high - low) : .5)}%)`
  const short = (text: string) => text.length > 20 ? `${text.slice(0, 18)}…` : text
  const lower = Math.min(0, low)
  const totals = labels.map(label => v.datos.filter(d => d.etiqueta === label).reduce((sum, d) => sum + d.valor, 0))
  const upper = v.tipo === 'apiladas' ? Math.max(...totals, 0) : Math.max(0, high)
  const range = upper - lower || 1
  const y = (value: number) => 270 - (value - lower) / range * 210
  const width = 510 / labels.length
  const xs = v.datos.map(d => d.lon ?? 0), ys = v.datos.map(d => d.lat ?? 0)
  const xmin = Math.min(...xs), xmax = Math.max(...xs), ymin = Math.min(...ys), ymax = Math.max(...ys)
  const xr = Math.max(xmax - xmin, .1) * 1.2 / zoom, yr = Math.max(ymax - ymin, .1) * 1.2 / zoom
  const cx = (xmin+xmax)/2 + center.x, cy = (ymin+ymax)/2 + center.y
  const points = v.datos.map((d) => ({ x: 350 + ((d.lon ?? 0)-cx)/xr*510, y: 165-((d.lat ?? 0)-cy)/yr*220 }))
  return <article className="informe-visual">
    <h3>{v.titulo}</h3>
    <p>{v.descripcion}</p>
    <p className="informe-motivo">{v.motivo}</p>
    {geo && <div className="informe-controles" role="group" aria-label="Navegación del mapa">
      <button className="btn btn--peq" onClick={() => setZoom(z => Math.min(16,z*2))} disabled={zoom >= 16}>Acercar</button>
      <button className="btn btn--peq" onClick={() => setZoom(z => Math.max(1,z/2))} disabled={zoom <= 1}>Alejar</button>
      <button className="btn btn--peq" onClick={() => setCenter(c => ({ ...c, x: c.x-xr*.2 }))}>Oeste</button>
      <button className="btn btn--peq" onClick={() => setCenter(c => ({ ...c, x: c.x+xr*.2 }))}>Este</button>
      <button className="btn btn--peq" onClick={() => setCenter(c => ({ ...c, y: c.y+yr*.2 }))}>Norte</button>
      <button className="btn btn--peq" onClick={() => setCenter(c => ({ ...c, y: c.y-yr*.2 }))}>Sur</button>
      <button className="btn btn--peq" onClick={() => { setZoom(1); setCenter({ x: 0,y: 0 }) }}>Restablecer</button>
    </div>}
    {v.tipo !== 'tabla' && <div className="informe-grafica"><svg viewBox={`0 0 660 ${v.tipo === 'matriz' ? Math.max(330,labels.length*30+80) : 330}`} role="img" aria-label={`${v.titulo}. ${v.unidad}. Datos completos en la tabla siguiente.`}>
      <title>{v.titulo}</title>
      {geo ? <>
        <text x="95" y="20">WGS84 · Longitud / latitud</text>
        {Array.from({ length: 6 },(_,i) => <g key={i}>
          <line x1={95+i*102} x2={95+i*102} y1="55" y2="275" stroke="#ccd6df" />
          <line x1="95" x2="605" y1={55+i*44} y2={55+i*44} stroke="#ccd6df" />
          <text x={95+i*102} y="295" textAnchor="middle">{f(cx-xr/2+xr*i/5)}</text>
          <text x="85" y={59+i*44} textAnchor="end">{f(cy+yr/2-yr*i/5)}</text>
        </g>)}
        {v.datos.map((d,i) => points[i].x >= 95 && points[i].x <= 605 && points[i].y >= 55 && points[i].y <= 275 && <g key={i}>
          <circle cx={points[i].x} cy={points[i].y} r={v.tipo === 'calor_geo' ? 12 : 6} fill={color(d.valor)} stroke="#195a97" tabIndex={0} role="button" aria-label={`${d.etiqueta}: ${f(d.valor)} ${v.unidad}`} onClick={() => setSeleccion(i)} onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setSeleccion(i) } }}>
            <title>{d.etiqueta}: {f(d.valor)} {v.unidad}</title>
          </circle>
        </g>)}
        <text x="95" y="319">Intensidad: {f(low)} a {f(high)} {v.unidad} · sin interpolación</text>
      </> : v.tipo === 'matriz' ? <>
        {series.map((s,j) => <text key={s} x={140+j*490/series.length} y="27">{short(s)}</text>)}
        {labels.map((s,i) => <text key={s} x="130" y={62+i*30} textAnchor="end">{short(s)}</text>)}
        {v.datos.map((d,i) => <g key={i}>
          <rect x={140+series.indexOf(d.serie)*490/series.length} y={42+labels.indexOf(d.etiqueta)*30} width={490/series.length-2} height="28" fill={color(d.valor)}><title>{d.etiqueta} / {d.serie}: {f(d.valor)}</title></rect>
          <text x={145+series.indexOf(d.serie)*490/series.length} y={61+labels.indexOf(d.etiqueta)*30} fill={high > low && (d.valor-low)/(high-low) > .6 ? '#fff' : '#102a40'}>{f(d.valor)}</text>
        </g>)}
        <text x="140" y={labels.length*30+65}>Escala: {f(low)} a {f(high)} {v.unidad}</text>
      </> : <>
        {Array.from({ length: 5 },(_,i) => <g key={i}><line x1="95" x2="620" y1={y(lower+range*i/4)} y2={y(lower+range*i/4)} stroke="#ccd6df" /><text x="85" y={y(lower+range*i/4)+4} textAnchor="end">{f(lower+range*i/4)}</text></g>)}
        {labels.map((label,i) => <text key={label} x={95+i*width+width/2} y="293" textAnchor="middle">{short(label)}</text>)}
        {series.map((serie,j) => {
          const data = labels.map(label => v.datos.find(d => d.etiqueta === label && d.serie === serie))
          return <g key={serie}>
            <text x={95+j*125} y="25" fill={COLORS[j%4]}>{short(serie || v.unidad)}</text>
            {data.map((d,i) => {
              if (!d) return null
              const x = 95+i*width+width/2
              const before = v.datos.filter(r => r.etiqueta === d.etiqueta && series.indexOf(r.serie) < j).reduce((sum,r) => sum+r.valor,0)
              if (v.tipo === 'linea') return <g key={i}>
                {i > 0 && data[i-1] && <line x1={x-width} y1={y(data[i-1]!.valor)} x2={x} y2={y(d.valor)} stroke={COLORS[j%4]} strokeWidth="2" />}
                <circle cx={x} cy={y(d.valor)} r="4" fill={COLORS[j%4]}><title>{d.etiqueta}: {f(d.valor)}</title></circle>
              </g>
              const base = v.tipo === 'apiladas' ? before : 0
              const a = y(base), b = y(base+d.valor)
              return <rect key={i} x={v.tipo === 'apiladas' ? x-width*.35 : 95+i*width+j*width*.7/series.length+width*.15} y={Math.min(a,b)} width={v.tipo === 'apiladas' ? width*.7 : width*.7/series.length} height={Math.max(1,Math.abs(a-b))} fill={COLORS[j%4]}><title>{d.etiqueta}: {f(d.valor)} {v.unidad}</title></rect>
            })}
          </g>
        })}
      </>}
    </svg></div>}
    {seleccion !== null && <p role="status">{v.datos[seleccion].etiqueta}: {f(v.datos[seleccion].valor)} {v.unidad}. {v.datos[seleccion].evidencia.cita}</p>}
    <details><summary>Datos y fuentes ({v.datos.length})</summary><div className="informe-tabla"><table className="tabla">
      <thead><tr><th>Dato</th><th>Serie</th><th>{v.unidad}</th>{geo && <><th>Latitud</th><th>Longitud</th></>}<th>Fuente</th></tr></thead>
      <tbody>{v.datos.map((d,i) => <tr key={i}><th scope="row">{d.etiqueta}</th><td>{d.serie}</td><td>{f(d.valor)}</td>{geo && <><td>{f(d.lat!)}</td><td>{f(d.lon!)}</td></>}<td>{d.evidencia.doc_id} · {d.evidencia.chunk_id}<br />{d.evidencia.cita}</td></tr>)}</tbody>
    </table></div></details>
  </article>
}

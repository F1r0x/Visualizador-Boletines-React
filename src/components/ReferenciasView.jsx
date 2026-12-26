import { useEffect, useState } from 'react'
import { isSupabaseConfigured } from '../lib/supabase'
import {
  addReferencia,
  applyRemoteReferencias,
  deleteReferencia,
  listReferencias,
} from '../utils/referencias'
import {
  cloudDeleteReferencia,
  cloudListReferencias,
  cloudUpsertReferencia,
} from '../utils/referenciasCloud'

async function copiarTexto(texto) {
  try {
    await navigator.clipboard.writeText(texto)
    return true
  } catch {
    try {
      const ta = document.createElement('textarea')
      ta.value = texto
      ta.setAttribute('readonly', '')
      ta.style.position = 'fixed'
      ta.style.left = '-9999px'
      document.body.appendChild(ta)
      ta.select()
      const ok = document.execCommand('copy')
      ta.remove()
      return ok
    } catch {
      return false
    }
  }
}

export default function ReferenciasView() {
  const [items, setItems] = useState(() => listReferencias())
  const [nombre, setNombre] = useState('')
  const [referencia, setReferencia] = useState('')
  const [error, setError] = useState('')
  const [copiada, setCopiada] = useState('')

  const refresh = () => setItems(listReferencias())

  useEffect(() => {
    if (!isSupabaseConfigured) return undefined
    let cancel = false
    cloudListReferencias()
      .then((rows) => {
        if (cancel || !rows.length) return
        applyRemoteReferencias(rows)
        setItems(listReferencias())
      })
      .catch(() => {})
    return () => {
      cancel = true
    }
  }, [])

  const guardar = (e) => {
    e.preventDefault()
    setError('')
    try {
      const item = addReferencia({ nombre, referencia })
      setNombre('')
      setReferencia('')
      refresh()
      if (isSupabaseConfigured) {
        cloudUpsertReferencia(item).catch((err) => setError(err.message || String(err)))
      }
    } catch (err) {
      setError(err.message || String(err))
    }
  }

  const quitar = (item) => {
    deleteReferencia(item.id)
    refresh()
    if (isSupabaseConfigured) cloudDeleteReferencia(item.id).catch(() => {})
  }

  const copiar = async (item) => {
    const ok = await copiarTexto(item.referencia)
    setCopiada(ok ? item.id : '')
    setError(ok ? '' : 'No se ha podido copiar.')
    if (ok) setTimeout(() => setCopiada((id) => (id === item.id ? '' : id)), 1200)
  }

  return (
    <div className="rec-wrap ref-wrap">
      <div>
        <h3 className="rec-title">Referencias habituales</h3>
        <p className="rec-sub">Guarda el nombre y la referencia. Pulsa la referencia para copiarla.</p>
      </div>
      <form className="ref-form" onSubmit={guardar}>
        <input
          value={nombre}
          onChange={(e) => setNombre(e.target.value)}
          placeholder="Nombre de la pieza"
          aria-label="Nombre de la pieza"
        />
        <input
          value={referencia}
          onChange={(e) => setReferencia(e.target.value)}
          placeholder="Referencia"
          aria-label="Referencia"
          inputMode="text"
          autoCapitalize="characters"
        />
        <button type="submit" className="btn-sm primary">Guardar</button>
      </form>
      {error && <div className="rec-error">{error}</div>}
      {items.length === 0 ? (
        <div className="rec-empty">Todavía no hay piezas guardadas.</div>
      ) : (
        <ul className="ref-list">
          {items.map((item) => (
            <li key={item.id}>
              <span className="ref-nombre">{item.nombre}</span>
              <button type="button" className="ref-codigo" onClick={() => copiar(item)}>
                {item.referencia}
                {copiada === item.id ? <em>Copiada</em> : null}
              </button>
              <button type="button" className="btn-sm btn-danger" onClick={() => quitar(item)}>
                Quitar
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

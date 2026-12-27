/**
 * Validación del código leído.
 * Cuenta si es la referencia de la factura, entera, con o sin ceros
 * a la izquierda. Una referencia corta (00032738 → 32738) también vale
 * si coincide entera: está en la factura, no es una lectura a medias.
 * Se admite un sufijo de lote solo si la ancla tiene al menos 6 caracteres.
 * No vale un trozo, ni un código que solo termine por la referencia.
 * Un EAN-13 o GTIN-14 con dígito de control mal leído se descarta.
 */

export function normalizarCodigo(raw) {
  return String(raw || '')
    .toUpperCase()
    .replace(/[\s-]/g, '')
}

function limpiarLectura(raw) {
  let s = normalizarCodigo(raw)
  s = s.replace(/^\][A-Z][0-9]/, '')
  return s
}

export function unidades(recambio) {
  const n = Number(recambio?.cantidad)
  return Number.isFinite(n) && n > 0 ? n : 1
}

function digitoControl(digits) {
  const nums = digits.split('').map(Number)
  const check = nums.pop()
  let sum = 0
  for (let i = 0; i < nums.length; i += 1) {
    const peso = (nums.length - i) % 2 === 1 ? 3 : 1
    sum += nums[i] * peso
  }
  return { check, calc: (10 - (sum % 10)) % 10 }
}

/** null si no es EAN/GTIN. true/false si lo es y el control cuadra o no. */
export function controlEan(codigo) {
  if (!/^\d{13}$|^\d{14}$/.test(codigo)) return null
  const { check, calc } = digitoControl(codigo)
  return check === calc
}

function clave(material) {
  return normalizarCodigo(material).replace(/^0+/, '')
}

/** exacto | sufijo | null */
function encaja(codigo, material) {
  const m = normalizarCodigo(material)
  const k = clave(material)
  const c = codigo.replace(/^0+/, '')
  if (!m || !k || !codigo) return null
  if (codigo === m || c === k) return 'exacto'
  if (k.length >= 6 && c.startsWith(k) && c.length > k.length) return 'sufijo'
  if (k.length < 6 && m.length >= 6 && codigo.startsWith(m) && codigo.length > m.length) return 'sufijo'
  return null
}

function agrupar(codigo, lista, soloExacto) {
  const grupos = new Map()
  for (const r of lista || []) {
    const como = encaja(codigo, r.material)
    if (!como || (soloExacto && como !== 'exacto')) continue
    const k = clave(r.material)
    const prev = grupos.get(k) || { material: r.material, largo: k.length, piezas: [] }
    prev.piezas.push(r)
    grupos.set(k, prev)
  }
  return grupos
}

function elegir(grupos) {
  if (!grupos.size) return null
  const mejor = Math.max(...[...grupos.values()].map((g) => g.largo))
  const ganadores = [...grupos.values()].filter((g) => g.largo === mejor)
  if (ganadores.length > 1) return { ambiguo: true }
  return { piezas: ganadores[0].piezas }
}

export function validarCodigo(raw, lista) {
  const codigo = limpiarLectura(raw)
  if (!codigo) {
    return { aceptado: false, motivo: 'No se ha leído ningún código.', codigo, piezas: [] }
  }
  if (!/^[A-Z0-9]+$/.test(codigo) || codigo.length < 4) {
    return {
      aceptado: false,
      motivo: 'Lectura a medias. Vuelve a enfocar la etiqueta.',
      codigo,
      piezas: [],
    }
  }
  if (codigo.length > 24) {
    return {
      aceptado: false,
      motivo: 'El código es demasiado largo para ser una referencia.',
      codigo,
      piezas: [],
    }
  }
  const ean = controlEan(codigo)
  if (ean === false) {
    return {
      aceptado: false,
      motivo: 'El dígito de control no cuadra. Es una mala lectura, no una pieza.',
      codigo,
      piezas: [],
    }
  }

  let grupos = agrupar(codigo, lista, false)
  if (!grupos.size) {
    for (const ai of ['240', '241']) {
      if (!codigo.startsWith(ai) || codigo.length <= ai.length + 4) continue
      const alt = agrupar(codigo.slice(ai.length), lista, true)
      if (alt.size) {
        grupos = alt
        break
      }
    }
  }

  if (!grupos.size) {
    return {
      aceptado: false,
      motivo: codigo.length < 6
        ? 'Lectura a medias. Vuelve a enfocar la etiqueta.'
        : (ean
          ? 'EAN correcto, pero no es la referencia de ninguna factura.'
          : 'No coincide con ninguna referencia de las facturas.'),
      codigo,
      piezas: [],
    }
  }

  const elegido = elegir(grupos)
  if (!elegido || elegido.ambiguo) {
    return {
      aceptado: false,
      motivo: 'Varias referencias distintas coinciden. No se ha contado.',
      codigo,
      piezas: [],
    }
  }
  return {
    aceptado: true,
    motivo: 'Referencia válida.',
    codigo,
    piezas: elegido.piezas,
  }
}

export function piezasDelCodigo(codigo, lista) {
  return validarCodigo(codigo, lista).piezas
}
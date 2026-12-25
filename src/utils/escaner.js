/**
 * Validación del código leído.
 * Solo cuenta si es la referencia de la factura, entera.
 * Se admiten ceros a la izquierda y un sufijo detrás de la referencia
 * (lote). No vale un trozo, ni un código que solo termine por la referencia.
 * Un EAN-13 o GTIN-14 con dígito de control mal leído se descarta.
 */

export function normalizarCodigo(raw) {
  return String(raw || '')
    .toUpperCase()
    .replace(/[\s-]/g, '')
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

export function validarCodigo(raw, lista) {
  const codigo = normalizarCodigo(raw)
  if (!codigo) {
    return { aceptado: false, motivo: 'No se ha leído ningún código.', codigo, piezas: [] }
  }
  if (!/^[A-Z0-9]+$/.test(codigo) || codigo.length < 6) {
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

  const grupos = new Map()
  for (const r of lista || []) {
    const m = normalizarCodigo(r.material)
    const k = clave(r.material)
    if (!m || k.length < 6) continue
    const mismo = codigo === m || codigo.replace(/^0+/, '') === k
    const conSufijo = !mismo && k.length >= 6 && codigo.replace(/^0+/, '').startsWith(k)
      && codigo.replace(/^0+/, '').length > k.length
    if (!mismo && !conSufijo) continue
    const prev = grupos.get(k) || { material: r.material, largo: k.length, piezas: [] }
    prev.piezas.push(r)
    grupos.set(k, prev)
  }

  if (!grupos.size) {
    return {
      aceptado: false,
      motivo: ean
        ? 'EAN correcto, pero no es la referencia de ninguna factura.'
        : 'No coincide con ninguna referencia de las facturas.',
      codigo,
      piezas: [],
    }
  }

  const mejor = Math.max(...[...grupos.values()].map((g) => g.largo))
  const ganadores = [...grupos.values()].filter((g) => g.largo === mejor)
  if (ganadores.length > 1) {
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
    piezas: ganadores[0].piezas,
  }
}

export function piezasDelCodigo(codigo, lista) {
  return validarCodigo(codigo, lista).piezas
}

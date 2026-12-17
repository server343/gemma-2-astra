// Verificación de operaciones aritméticas escritas en la respuesta. Evaluador propio (sin eval) y seguro.
export function parseNumber(text) {
  let value = String(text).trim().replace(/\s/g, '').replace(/−/g, '-');
  if (/^-?\d{1,3}(\.\d{3})+(,\d+)?$/.test(value)) value = value.replace(/\./g, '').replace(',', '.');      // 1.234,5
  else if (/^-?\d{1,3}(,\d{3})+(\.\d+)?$/.test(value)) value = value.replace(/,/g, '');                    // 1,234.5
  else if (/^-?\d+,\d+$/.test(value)) value = value.replace(',', '.');                                       // 3,14
  else if (/^-?\d{1,3}(\.\d{3}){1,}$/.test(value)) value = value.replace(/\./g, '');                          // 1.234
  const number = Number(value);
  return /^-?\d+(\.\d+)?$/.test(value) && Number.isFinite(number) ? number : null;
}
export const decimalsOf = text => { const match = /[.,](\d+)\s*$/.exec(String(text).trim()); return match && !/^\d{3}$/.test(match[1]) ? match[1].length : 0; };

// Analizador descendente: expresión = término (+|- término)*; término = potencia (*|/ potencia)*; potencia = unario (^ potencia)?
export function evaluate(source) {
  const input = String(source).replace(/−/g, '-').replace(/[×·]/g, '*').replace(/÷/g, '/').replace(/(?<=\d)\s*x\s*(?=\d)/gi, '*').replace(/\s+/g, '');
  if (!input || input.length > 120) return null;
  let index = 0;
  const peek = () => input[index];
  const number = () => {
    const match = /^\d+(?:[.,]\d+)*/.exec(input.slice(index));
    if (!match) return null;
    index += match[0].length;
    const value = parseNumber(match[0]);
    return value;
  };
  const unary = () => {
    if (peek() === '-') { index++; const value = unary(); return value === null ? null : -value; }
    if (peek() === '+') { index++; return unary(); }
    let value;
    if (peek() === '(') { index++; value = expression(); if (peek() !== ')') return null; index++; }
    else value = number();
    if (value === null) return null;
    while (peek() === '%') { index++; value /= 100; }
    return value;
  };
  const power = () => { const base = unary(); if (base === null) return null; if (peek() === '^') { index++; const exponent = power(); return exponent === null || Math.abs(exponent) > 64 ? null : base ** exponent; } return base; };
  const term = () => {
    let value = power();
    while (value !== null && (peek() === '*' || peek() === '/')) {
      const operator = input[index++]; const next = power();
      if (next === null) return null;
      value = operator === '*' ? value * next : next === 0 ? null : value / next;
    }
    return value;
  };
  const expression = () => {
    let value = term();
    while (value !== null && (peek() === '+' || peek() === '-')) {
      const operator = input[index++]; const start = index; let next = term();
      if (next === null) return null;
      // «100 - 25 %» se lee como en una hoja de cálculo: el porcentaje es sobre el valor anterior.
      if (/^\d+(?:[.,]\d+)*%$/.test(input.slice(start, index))) next *= value;
      value = operator === '+' ? value + next : value - next;
    }
    return value;
  };
  const result = expression();
  return index === input.length && Number.isFinite(result) ? result : null;
}

const close = (computed, claimed, decimals) => {
  const tolerance = decimals > 0 ? 0.5 * 10 ** -decimals + 1e-9 : Math.max(0.5 + 1e-9, Math.abs(claimed) * 1e-6);
  return Math.abs(computed - claimed) <= tolerance || Math.abs(computed - claimed) <= Math.abs(claimed) * 1e-9;
};
const format = value => (Math.abs(value) >= 1e15 ? value.toExponential(3) : String(+value.toFixed(6))).replace('.', ',');

// Busca «cuenta = resultado» y «X % de Y es Z» y devuelve las que no cuadran.
export function verifyArithmetic(text) {
  const clean = String(text).replace(/```[\s\S]*?```/g, ' ').replace(/`[^`\n]*`/g, ' ');
  const wrong = [], checked = [];
  const normalised = clean.replace(/(?<=\d)\s*x\s*(?=\d)/gi, ' × ');
  for (const match of normalised.matchAll(/=/g)) {
    const before = normalised.slice(Math.max(0, match.index - 90), match.index);
    const left = /((?:\(*\s?[-−+]?\s?\d+(?:[.,]\d+)*\s?%?\s?\)*\s?[+\-−×÷*/^·]\s?)+\(*\s?[-−+]?\s?\d+(?:[.,]\d+)*\s?%?\s?\)*)\s*$/.exec(before)?.[1].trim() || '';
    const after = /^\s*(-?−?\s?\d+(?:[.,]\d+)*)/.exec(normalised.slice(match.index + 1));
    if (!after || !/\d/.test(left) || !/[+\-−×÷*/^%·]/.test(left.replace(/^[-−+]/, ''))) continue;
    const claimed = parseNumber(after[1]);
    const computed = evaluate(left);
    if (claimed === null || computed === null) continue;
    checked.push(left);
    if (!close(computed, claimed, decimalsOf(after[1]))) wrong.push({expression:left, computed, claimed:after[1].trim(), message:'La operación «' + left + '» da ' + format(computed) + ', no ' + after[1].trim() + '.'});
  }
  for (const match of clean.matchAll(/(\d+(?:[.,]\d+)?)\s*%\s*de\s*(\d+(?:[.,]\d+)*)\s*(?:es|son|serían|sería|equivale a|=)\s*(\d+(?:[.,]\d+)*)/gi)) {
    const percent = parseNumber(match[1]), base = parseNumber(match[2]), claimed = parseNumber(match[3]);
    if ([percent, base, claimed].includes(null)) continue;
    const computed = percent * base / 100;
    checked.push(match[0]);
    if (!close(computed, claimed, decimalsOf(match[3]))) wrong.push({expression:match[0], computed, claimed:match[3], message:'El ' + match[1] + ' % de ' + match[2] + ' es ' + format(computed) + ', no ' + match[3] + '.'});
  }
  return {wrong, checked};
}

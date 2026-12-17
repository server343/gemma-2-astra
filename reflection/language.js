// Detección de idioma por palabras vacías: suficiente para comprobar que se responde en el idioma pedido.
const stopwords = {
  es:'el la los las un una unos unas de del que y en es por con para como más pero sus su al lo se no si muy también entre sobre este esta estos estas son hay puede cuando donde porque qué cómo tiene hacer ser está'.split(' '),
  en:'the and of to in is that it for with as on are this be by at or from not have you was but they can which will more their has an if about what when how'.split(' '),
  fr:'le la les un une des du de et est que qui dans pour pas sur avec au aux ce cette sont plus mais ou comme nous vous il elle être avoir fait'.split(' '),
  pt:'o a os as um uma de do da dos das e é que em para com não por mais como mas se seu sua você também são está ao pela pelo isso muito'.split(' '),
  ca:'el la els les un una de del dels i és que en per amb com més però seu seva també són això aquest aquesta això hi ha pot quan on perquè què'.split(' '),
  de:'der die das und ist nicht ein eine zu den mit von für auf sich auch es dem im des als wie oder aber sind wird nach bei über noch'.split(' '),
  it:'il lo la i gli le un una di del della e è che in per con non più come ma sono anche questo questa suo sua quando dove perché cosa'.split(' ')
};
const distinctive = {
  pt:['não', 'você', 'também', 'são', 'pelo', 'pela', 'muito', 'isso'], ca:['això', 'perquè', 'també', 'amb', 'els', 'però', 'és', 'són'],
  fr:['être', 'nous', 'vous', 'avec', 'dans', 'cette', 'mais'], it:['della', 'anche', 'sono', 'perché', 'questo', 'più', 'cosa'],
  de:['und', 'nicht', 'eine', 'auch', 'sind', 'wird'], en:['the', 'and', 'with', 'this', 'that', 'from', 'have'], es:['también', 'cómo', 'está', 'pero', 'sobre', 'entre']
};
const sets = Object.fromEntries(Object.entries(stopwords).map(([lang, words]) => [lang, new Set(words)]));
const names = {español:'es', espanol:'es', castellano:'es', ingles:'en', inglés:'en', english:'en', frances:'fr', francés:'fr', aleman:'de', alemán:'de', italiano:'it', portugues:'pt', portugués:'pt', catalan:'ca', catalán:'ca'};

export function detectLanguage(text) {
  const words = String(text).toLowerCase().replace(/```[\s\S]*?```/g, ' ').replace(/https?:\/\/\S+/g, ' ').match(/[\p{L}']+/gu) || [];
  if (words.length < 8) return {lang:null, confidence:0, words:words.length};
  const scores = Object.fromEntries(Object.keys(sets).map(lang => [lang, words.filter(word => sets[lang].has(word)).length + 2 * words.filter(word => distinctive[lang].includes(word)).length]));
  const ranked = Object.entries(scores).sort((a, b) => b[1] - a[1]);
  const [best, second] = ranked;
  const confidence = (best[1] - second[1]) / words.length;
  return {lang:best[1] >= 3 ? best[0] : null, confidence, words:words.length};
}

// Idioma que el usuario espera: el que pide expresamente («en inglés») o, si no, el de su mensaje.
export function expectedLanguage(request) {
  const explicit = /\b(?:en|in|al|a)\s+(español|espanol|castellano|inglés|ingles|english|francés|frances|alemán|aleman|italiano|portugués|portugues|catalán|catalan)\b/i.exec(String(request));
  if (explicit) return {lang:names[explicit[1].toLowerCase()], explicit:true};
  const detected = detectLanguage(request);
  if (detected.lang && detected.confidence >= 0.08) return {lang:detected.lang, explicit:false};
  // Mensajes cortos («Explícame la fotosíntesis»): bastan unas marcas inequívocas del español.
  return /[¿¡ñ]|\b(?:explícame|explicame|dame|dime|cuéntame|cuentame|escribe|hazme|resume|calcula|ayúdame|ayudame|qué|cómo|cuál|cuánto|por qué)\b/i.test(request) ? {lang:'es', explicit:false} : {lang:null, explicit:false};
}

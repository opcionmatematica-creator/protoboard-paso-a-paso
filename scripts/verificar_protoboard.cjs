#!/usr/bin/env node
/*
 Verifica un montaje hecho con assets/plantilla.html.

 Uso:
   node verificar_protoboard.cjs montaje.html [redes.json]

 Sin redes.json comprueba la coherencia interna:
   - ningún hueco tiene dos patas o cables,
   - todos los cables son rectos: un solo tramo horizontal o vertical (sin curvas ni diagonales),
   - las piezas caen en una protoboard que existe (CONFIG.tableros),
   - cada conexión a un riel cae en un hueco que existe,
   - todas las patas con el mismo nombre de red quedan en el mismo nodo de la protoboard
     y redes con nombres distintos quedan en nodos distintos.
 Con redes.json ({"REF:pin": "red"}, por ejemplo el de netlist_a_json.py) compara además
 la partición de redes del esquema con la de la protoboard (los nombres pueden diferir).

 Claves de pin que entiende:
   transistores/potenciómetro: REF:<letra de la pata> (E, B, C, G, D, S, 1, 2, 3...) o p.kpins[i]
   resistencias y condensadores no polarizados: REF:1 y REF:2 (sin orden: prueba ambas orientaciones)
   diodos y LED: REF:A / REF:K (o REF:2 / REF:1, numeración de KiCad)
   electrolíticos: REF:+ / REF:- (o REF:1 / REF:2)
   DIP: REF:<número de pata>
 Pines del esquema sin pieza física (fuentes, entradas) se declaran en CONFIG.externos.
 Sale con código 1 si encuentra errores.
*/
const fs = require('fs');
const [html, jsonPath] = process.argv.slice(2);
if (!html) { console.error('uso: node verificar_protoboard.cjs montaje.html [redes.json]'); process.exit(2); }
const src = fs.readFileSync(html, 'utf8');
if (!src.includes('// DATOS-INICIO') || !src.includes('// DATOS-FIN')) {
  console.error('El HTML no tiene los marcadores // DATOS-INICIO y // DATOS-FIN de la plantilla.'); process.exit(2);
}
const blk = src.split('// DATOS-INICIO')[1].split('// DATOS-FIN')[0].replace(/^[^\n]*\n/, '');
if (!src.includes('// NUCLEO-INICIO')) {
  console.error('El HTML usa un motor antiguo (sin // NUCLEO-INICIO). Actualízalo con: node scripts/construir.cjs --actualizar ' + html); process.exit(2);
}
// geometría y patas: se toman del propio HTML (bloque NUCLEO de la plantilla), así nunca se desfasan
const nucleo = src.split('// NUCLEO-INICIO')[1].split('// NUCLEO-FIN')[0].replace(/^[^\n]*\n/, '');
const { CONFIG, PARTS, STEPS, railHole, NC, NB, hp: px, dipHole, moduloPines, FILA_IDX } =
  new Function(blk + nucleo + ';return {CONFIG,PARTS,STEPS,railHole,NC,NB,hp,dipHole,moduloPines,FILA_IDX};')();
const g0 = CONFIG.huecoRiel0 ?? 4;
const nombreH = h => Array.isArray(h) ? (NB > 1 ? `P${h[2] || 1}·` : '') + h[0] + h[1] : JSON.stringify(h);
const errs = [], avisos = [];

const isHole = h => Array.isArray(h);
const node = h => (h[1].length > 1 ? 'RIEL' + h[1] : ('abcde'.includes(h[1]) ? 'T' : 'B') + h[0]) + (NB > 1 ? '@P' + (h[2] || 1) : '');
const par = {}; const f = x => { par[x] ??= x; return par[x] === x ? x : (par[x] = f(par[x])); };
const unir = (a, b) => { par[f(a)] = f(b); };
const usados = {};
function revisarHueco(h, quien) {
  const [c, r] = h;
  if (!(r in { a: 1, b: 1, c: 1, d: 1, e: 1, f: 1, g: 1, h: 1, i: 1, j: 1, 'T-': 1, 'T+': 1, 'B-': 1, 'B+': 1 })) errs.push(`${quien}: fila desconocida ${r}`);
  if (c < 1 || c > NC) errs.push(`${quien}: columna ${c} fuera de la protoboard (1–${NC})`);
  const b = h[2] || 1;
  if (b < 1 || b > NB) errs.push(`${quien}: protoboard ${b} no existe (CONFIG.tableros = ${NB})`);
  if (r.length > 1 && !railHole(c)) errs.push(`${quien}: el riel no tiene hueco en la columna ${c} (huecoRiel0=${g0})`);
}
function usar(h, quien) {
  if (!isHole(h)) return;
  revisarHueco(h, quien);
  const k = nombreH(h);
  if (usados[k]) errs.push(`hueco ${k} usado por ${usados[k]} y ${quien}`);
  usados[k] = quien;
}
// patas de cada pieza: {h, keys:[...], net, grupo (para piezas sin orden)}
function patas(p) {
  const L = (h, keys, net) => ({ h, keys, net, ref: p.ref });
  switch (p.type) {
    case 'to92': case 'to126': case 'to220': case 'pot':
      return p.pins.map((n, i) => L([p.c - 1 + i, p.r, p.tab], [p.ref + ':' + n].concat(p.kpins ? [p.ref + ':' + p.kpins[i]] : []), p.nets[i]));
    case 'res': case 'cap': case 'xtal': return [L(p.a, [], p.nets[0]), L(p.b, [], p.nets[1])].map(x => (x.sinOrden = true, x));
    case 'modulo': return moduloPines(p).map(({ name, hole }) => Object.assign(L(hole, [p.ref + ':' + name], (p.conex || {})[name] || null), { modulo: true }));
    case 'diode': case 'led': return [L(p.an, [p.ref + ':A', p.ref + ':2'], p.nets.an), L(p.ka, [p.ref + ':K', p.ref + ':1'], p.nets.ka)];
    case 'elec': return [L(p.pos, [p.ref + ':+', p.ref + ':1'], p.nets.pos), L(p.neg, [p.ref + ':-', p.ref + ':2'], p.nets.neg)];
    case 'dip': return Array.from({ length: p.n }, (_, k) => L(dipHole(p, k + 1), [p.ref + ':' + (k + 1)], p.nets[k]));
  }
  return [];
}
const todas = [];
const ids = new Set();
for (const p of PARTS) {
  if (ids.has(p.id)) errs.push(`id repetido: ${p.id}`); ids.add(p.id);
  if (!STEPS[p.step - 1]) errs.push(`${p.id}: paso ${p.step} no existe`);
  if (p.type === 'wire') {
    const e = (p.curve ? [p.curve.from, p.curve.to] : p.pts);
    // cables rectos: un tramo, horizontal o vertical (también en cada posición de un interruptor)
    if (p.curve) errs.push(`${p.id}: cable curvo; los cables deben ser rectos (un tramo horizontal o vertical)`);
    else if (e.length !== 2) errs.push(`${p.id}: cable con ${e.length} puntos; usa un solo tramo recto (dos cables que lleguen a la misma columna hacen la esquina)`);
    else {
      const [A, B] = e.map(px);
      if (Math.abs(A.x - B.x) > 0.5 && Math.abs(A.y - B.y) > 0.5) errs.push(`${p.id}: cable en diagonal de ${e.map(nombreH).join(' a ')}; debe ir en una misma fila o una misma columna`);
    }
    const estadosSw = [...(CONFIG.prueba?.estados || []), ...STEPS.flatMap(st => (st.med && st.med.estados) || [])];
    const destinos = [...new Map(estadosSw.flatMap(E => Object.entries(E.sw || {}).filter(([k]) => k === p.id)).map(([, d]) => [nombreH(d), d])).values()];
    if (p.sw) for (const dest of destinos) {
      const [A, B] = [e[0], dest].map(px);
      if (Math.abs(A.x - B.x) > 0.5 && Math.abs(A.y - B.y) > 0.5) errs.push(`${p.id}: en la prueba el interruptor va en diagonal hasta ${nombreH(dest)}`);
      usar(dest, p.id + ' (prueba)');
    }
    e.forEach(h => usar(h, p.id));
    if (p.sw) continue;                       // interruptor: no cuenta como conexión fija
    const hs = e.filter(isHole);
    for (let k = 1; k < hs.length; k++) unir(node(hs[0]), node(hs[k]));
    if (hs.length && p.net) todas.push({ h: hs[0], keys: [], net: p.net, ref: p.id, cable: true });
    continue;
  }
  const ls = patas(p);
  if (!ls.length) { errs.push(`${p.id}: tipo desconocido ${p.type}`); continue; }
  ls.forEach(l => { usar(l.h, p.id); todas.push(l); });
  if (p.type === 'res' || p.type === 'cap' || p.type === 'xtal') p._patas = ls;
  if (p.type === 'modulo') {
    const d = p.dibujo || {};
    if (!d.izq || !d.der || d.izq.length !== d.der.length) errs.push(`${p.id}: dibujo.izq y dibujo.der deben tener el mismo número de pines`);
    if (!p.filas || !(p.filas[0] in FILA_IDX) || !(p.filas[1] in FILA_IDX)) errs.push(`${p.id}: filas inválidas`);
    else if (p.separacion && FILA_IDX[p.filas[1]] - FILA_IDX[p.filas[0]] !== p.separacion)
      errs.push(`${p.id}: las filas ${p.filas[0]} y ${p.filas[1]} están a ${(FILA_IDX[p.filas[1]] - FILA_IDX[p.filas[0]]) / 10}" pero la placa tiene ${p.separacion / 10}" entre filas de pines`);
    if (p.vista && !['realista', 'bloque'].includes(p.vista)) errs.push(`${p.id}: vista debe ser 'realista' o 'bloque'`);
    for (const r of p.aspecto || []) if ([r.x, r.y, (r.x || 0) + (r.w || 0), (r.y || 0) + (r.h || 0)].some(v => typeof v !== 'number' || v < -0.01 || v > 1.01))
      errs.push(`${p.id}: aspecto «${r.tipo}» se sale de la placa (x, y, w, h son fracciones entre 0 y 1)`);
    if (!p.fuente) avisos.push(`${p.id}: sin «fuente»; cita de dónde salió el pinout y el aspecto de la placa`);
    for (const k of Object.keys(p.conex || {})) if (![...d.izq || [], ...d.der || []].includes(k)) errs.push(`${p.id}: conex usa el pin «${k}», que la placa no tiene`);
    // pines con el mismo nombre (dos GND, dos RST) están unidos dentro de la placa
    const porNombre = {};
    for (const l of ls) (porNombre[l.keys[0]] ??= []).push(node(l.h));
    for (const ns of Object.values(porNombre)) for (let k = 1; k < ns.length; k++) unir(ns[0], ns[k]);
  }
}
// externos (pines del esquema sin pieza): 'VM:1' -> [1,'T+']
for (const [k, h] of Object.entries(CONFIG.externos || {})) todas.push({ h, keys: [k], net: null, ref: k.split(':')[0], externo: true });

// 1) coherencia interna por nombre de red
const porRed = {};
for (const l of todas) if (l.net) (porRed[l.net] ??= new Set()).add(f(node(l.h)));
for (const [n, s] of Object.entries(porRed)) if (s.size > 1) errs.push(`red ${n} partida en la protoboard: ${[...s].join(' | ')}`);
const nodoDe = {};
for (const [n, s] of Object.entries(porRed)) { const x = [...s][0]; if (nodoDe[x] && nodoDe[x] !== n) errs.push(`redes ${nodoDe[x]} y ${n} quedaron unidas (${x})`); nodoDe[x] = n; }


// 3) pasos de medición (step.med): instrumentos, puntas y circuito abierto para el amperímetro
const TIERRA = CONFIG.tierraRed || 'GND';
const nodoP = h => isHole(h) ? node(h) : (h.sal !== undefined ? 'SAL' + h.sal : 'FUENTE' + h.fuente + '@' + (h.tab || 1));
const extremos = q => q.type === 'wire' ? q.pts : patas(q).map(l => l.h);
function conectividad(n, abre, enlaces) {   // piezas montadas hasta el paso n, sin las retiradas, más los enlaces dados
  const P2 = {}; const F = x => { P2[x] ??= x; return P2[x] === x ? x : (P2[x] = F(P2[x])); }; const U = (a, b) => { P2[F(a)] = F(b); };
  const nombres = [], ocup = {};
  for (const p of PARTS) {
    if (p.step > n || abre.has(p.id)) continue;
    if (p.type === 'wire') {
      p.pts.forEach(h => { if (isHole(h)) ocup[nombreH(h)] = p.id; });
      if (p.sw) continue;
      U(nodoP(p.pts[0]), nodoP(p.pts[1])); if (p.net) nombres.push([nodoP(p.pts[0]), p.net]); continue;
    }
    const ls = patas(p);
    for (const l of ls) { ocup[nombreH(l.h)] = p.id; F(node(l.h)); if (l.net) nombres.push([node(l.h), l.net]); }
    if (p.type === 'modulo') { const pn = {}; for (const l of ls) (pn[l.keys[0]] ??= []).push(node(l.h)); for (const v of Object.values(pn)) for (let k = 1; k < v.length; k++) U(v[0], v[k]); }
  }
  for (const [a, b] of enlaces) U(nodoP(a), nodoP(b));
  const nm = {}; for (const [x, r] of nombres) (nm[F(x)] ??= new Set()).add(r);
  const porNombre = {}; for (const [x, st] of Object.entries(nm)) for (const r of st) (porNombre[r] ??= new Set()).add(x);
  return { F, nm, porNombre, ocup };
}
function revisarPunto(h, quien) {
  if (!h) { errs.push(`${quien}: falta el punto de conexión`); return false; }
  if (isHole(h)) { revisarHueco(h, quien); return true; }
  if (h.sal !== undefined) { if (h.sal < 1 || h.sal > NC) errs.push(`${quien}: salida en la columna ${h.sal}, fuera de la protoboard`); return true; }
  if (h.fuente !== undefined) { if (!(CONFIG.fuente?.bornes || []).some(b => b.riel === h.fuente && (b.tab || 1) === (h.tab || 1))) errs.push(`${quien}: la fuente no tiene borne ${h.fuente}`); return true; }
  errs.push(`${quien}: punto desconocido ${JSON.stringify(h)}`); return false;
}
let nMed = 0;
STEPS.forEach((st, i) => {
  if (!st.med) return; nMed++;
  const n = i + 1, M = st.med, pre = `paso ${n} «${st.t}»`, insts = M.instrumentos || [];
  if (st.test) errs.push(`${pre}: un paso no puede ser a la vez prueba (test) y medición (med)`);
  const abre = new Set(M.abre || []);
  for (const a of abre) { const q = PARTS.find(p => p.id === a); if (!q) errs.push(`${pre}: abre «${a}», que no es una pieza`); else if (q.step > n) errs.push(`${pre}: abre ${a}, que se monta después (paso ${q.step})`); }
  const vistos = new Set();
  for (const t of insts) {
    if (!t.id || vistos.has(t.id)) errs.push(`${pre}: cada instrumento necesita un id único`); vistos.add(t.id);
    if (!['multimetro', 'osciloscopio'].includes(t.tipo)) errs.push(`${pre}: ${t.id}: tipo «${t.tipo}» desconocido (multimetro u osciloscopio)`);
    if (t.tipo === 'multimetro' && !['V', 'A', 'V~', 'A~', 'Ω'].includes(t.funcion)) errs.push(`${pre}: ${t.id}: funcion debe ser V, A, V~, A~ u Ω`);
  }
  const amps = insts.filter(t => t.tipo === 'multimetro' && /^A/.test(t.funcion || ''));
  const base = conectividad(n, new Set(), []), abierto = conectividad(n, abre, []);
  // amperímetro: en serie, en el lugar exacto de lo que se retiró
  for (const t of amps) {
    if (!revisarPunto(t.rojo, `${pre}: ${t.id} rojo`) | !revisarPunto(t.negro, `${pre}: ${t.id} negro`)) continue;
    if (!abre.size) { errs.push(`${pre}: el amperímetro ${t.id} va en serie: declara en med.abre la pieza o el cable que retiras para intercalarlo (sin abrir el circuito quedaría en paralelo)`); continue; }
    const a = abierto.F(nodoP(t.rojo)), b = abierto.F(nodoP(t.negro));
    if (a === b) errs.push(`${pre}: las dos puntas de ${t.id} quedan en el mismo nodo: el amperímetro no mediría nada`);
    const ok = [...abre].some(id => { const q = PARTS.find(p => p.id === id); if (!q) return false; const e = extremos(q).map(h => abierto.F(nodoP(h))); return e.includes(a) && e.includes(b) && a !== b; });
    if (!ok) errs.push(`${pre}: ${t.id} no ocupa el lugar de lo que se retiró: sus puntas deben ir a los dos lados del corte (${[...abre].join(', ')})`);
    for (const h of [t.rojo, t.negro]) if (isHole(h) && abierto.ocup[nombreH(h)]) errs.push(`${pre}: la punta de ${t.id} va a ${nombreH(h)}, ocupado por ${abierto.ocup[nombreH(h)]}; usa un hueco libre del mismo nodo`);
  }
  const conAmp = conectividad(n, abre, amps.map(t => [t.rojo, t.negro]));
  // el circuito con los amperímetros debe ser el mismo que sin abrir
  for (const [r, s2] of Object.entries(conAmp.porNombre)) if (s2.size > 1 && (base.porNombre[r] || new Set()).size <= 1) errs.push(`${pre}: la red ${r} queda abierta y ningún amperímetro la cierra`);
  for (const s2 of Object.values(conAmp.nm)) if (s2.size > 1 && ![...Object.values(base.nm)].some(b => [...s2].every(r => b.has(r)))) errs.push(`${pre}: las redes ${[...s2].join(' y ')} quedan unidas a través de un amperímetro (cortocircuito)`);
  const nombreDe = h => [...(conAmp.nm[conAmp.F(nodoP(h))] || [])];
  const revisarNodo = (h, esperado, quien) => {
    const got = nombreDe(h);
    if (!esperado) { avisos.push(`${quien}: sin nodo declarado; la punta toca ${got.join('/') || 'un nodo sin nombre'}`); return; }
    if (got.length && !got.includes(esperado)) errs.push(`${quien}: la punta en ${nombreH(h)} toca la red ${got.join('/')}, no ${esperado}`);
    if (!got.length && conAmp.porNombre[esperado]) errs.push(`${quien}: la punta en ${nombreH(h)} queda en un nodo sin conexión, no en ${esperado}`);
  };
  const puntas = {};
  const registrar = (h, quien) => { if (!isHole(h)) return; const k = nombreH(h); if (puntas[k]) errs.push(`${pre}: ${puntas[k]} y ${quien} en el mismo hueco ${k}`); puntas[k] = quien;
    if (base.ocup[k] && !abre.has(base.ocup[k]) && !amps.some(t => t.rojo === h || t.negro === h)) avisos.push(`${pre}: ${quien} va a ${k}, donde ya está ${base.ocup[k]}: la punta toca su pata; si prefieres, usa un hueco libre de la misma columna`); };
  for (const t of insts) {
    if (t.tipo === 'multimetro') {
      if (!amps.includes(t)) { if (!revisarPunto(t.rojo, `${pre}: ${t.id} rojo`) | !revisarPunto(t.negro, `${pre}: ${t.id} negro`)) continue; }
      const [nr, nk] = t.nodos || [];
      if (!amps.includes(t)) { revisarNodo(t.rojo, nr, `${pre}: ${t.id} (rojo)`); revisarNodo(t.negro, nk, `${pre}: ${t.id} (negro)`);
        if (conAmp.F(nodoP(t.rojo)) === conAmp.F(nodoP(t.negro))) avisos.push(`${pre}: las dos puntas de ${t.id} están en el mismo nodo: medirá 0`); }
      else for (const [h, e, c] of [[t.rojo, nr, 'rojo'], [t.negro, nk, 'negro']]) if (e) {   // cada lado del corte, antes de cerrarlo con el amperímetro
        const got = [...(abierto.nm[abierto.F(nodoP(h))] || [])];
        if (got.length && !got.includes(e)) errs.push(`${pre}: ${t.id} (${c}) queda en la red ${got.join('/')}, no ${e}`);
        if (!got.length && abierto.porNombre[e]) errs.push(`${pre}: ${t.id} (${c}) queda en un nodo sin nombre, no en ${e}`); }
      registrar(t.rojo, `${t.id} rojo`); registrar(t.negro, `${t.id} negro`);
    } else if (t.tipo === 'osciloscopio') {
      if (!(t.canales || []).length) errs.push(`${pre}: ${t.id} sin canales`);
      const tierras = new Set();
      for (const c of t.canales || []) {
        const q = `${pre}: ${t.id} CH${c.ch}`;
        if (!revisarPunto(c.punta, q + ' punta')) continue;
        revisarNodo(c.punta, (c.nodos || [])[0], q + ' (punta)'); registrar(c.punta, `${t.id} CH${c.ch}`);
        if (!c.tierra) { avisos.push(`${q}: sin pinza de tierra; el canal usa la tierra de otro canal`); continue; }
        if (!revisarPunto(c.tierra, q + ' tierra')) continue;
        registrar(c.tierra, `${t.id} CH${c.ch} tierra`);
        const g = nombreDe(c.tierra); tierras.add(conAmp.F(nodoP(c.tierra)));
        if (!t.aislado && !c.aislado && !g.includes(TIERRA)) errs.push(`${q}: la pinza de tierra va a ${g.join('/') || 'un nodo sin nombre'}. La tierra del osciloscopio está unida a la tierra de la red eléctrica: fuera de ${TIERRA} cortocircuita ese nodo. Pon la pinza en ${TIERRA} y usa MATH (CH1 − CH2) para medir entre dos nodos`);
      }
      if (tierras.size > 1) errs.push(`${pre}: ${t.id}: las pinzas de tierra de sus canales están en nodos distintos; dentro del osciloscopio están unidas`);
      for (const [id2, tr] of (M.estados || []).flatMap(E => Object.entries((E.trazas || {})))) if (id2 === t.id) for (const [ch, pts] of Object.entries(tr)) {
        if (ch !== 'm' && !(t.canales || []).some(c => String(c.ch) === ch)) errs.push(`${pre}: traza del canal ${ch}, que ${t.id} no tiene`);
        if (ch === 'm' && !t.math) errs.push(`${pre}: traza MATH sin t.math`);
        if (!Array.isArray(pts) || pts.some(q => !Array.isArray(q) || q.length !== 2 || q[0] < 0 || q[0] > 10)) errs.push(`${pre}: la traza ${t.id}/${ch} debe ser [[t, v], …] con t entre 0 y 10 divisiones`);
      }
    }
  }
  const ids2 = new Set([...insts.map(t => t.id), ...(M.extra || []).map(e => e[1])]);
  for (const E of M.estados || []) for (const k of Object.keys(E.lecturas || {})) if (!ids2.has(k)) avisos.push(`${pre}: estado ${E.id}: lectura «${k}» que no es un instrumento ni está en med.extra`);
  if (!(M.estados || []).length) avisos.push(`${pre}: sin estados: los instrumentos no muestran lecturas`);
});

// 2) comparación con el esquema
let resumen = '';
if (jsonPath) {
  const exp = JSON.parse(fs.readFileSync(jsonPath, 'utf8'));
  const keyNodo = {};
  for (const l of todas) for (const k of l.keys) keyNodo[k] = f(node(l.h));
  const redes = {};
  for (const [k, n] of Object.entries(exp)) { if (k.startsWith('#')) continue; (redes[n] ??= []).push(k); }
  // piezas de dos patas sin orden: elegir la orientación que mejor encaje
  for (const p of PARTS) if (p._patas) {
    const [A, B] = p._patas.map(l => f(node(l.h)));
    const n1 = exp[p.ref + ':1'], n2 = exp[p.ref + ':2'];
    if (n1 === undefined || n2 === undefined) { avisos.push(`${p.ref}: no aparece en el esquema con pines 1 y 2`); continue; }
    const otros = n => (redes[n] || []).filter(k => !k.startsWith(p.ref + ':')).map(k => keyNodo[k]).filter(Boolean);
    const score = (x, y) => otros(n1).filter(v => v === x).length + otros(n2).filter(v => v === y).length;
    if (score(A, B) >= score(B, A)) { keyNodo[p.ref + ':1'] = A; keyNodo[p.ref + ':2'] = B; }
    else { keyNodo[p.ref + ':1'] = B; keyNodo[p.ref + ':2'] = A; }
  }
  const nodoRed = {}; const sinPieza = new Set();
  for (const [n, ks] of Object.entries(redes)) {
    const nodos = new Set();
    for (const k of ks) { if (keyNodo[k]) nodos.add(keyNodo[k]); else sinPieza.add(k); }
    if (nodos.size > 1) errs.push(`red del esquema "${n}" partida en la protoboard: ${[...nodos].join(' | ')}  (${ks.join(', ')})`);
    if (nodos.size) { const x = [...nodos][0]; if (nodoRed[x] && nodoRed[x] !== n) errs.push(`redes del esquema "${nodoRed[x]}" y "${n}" unidas en ${x}`); nodoRed[x] = n; }
  }
  // patas de la protoboard que el esquema no conoce
  const conocidas = new Set(Object.keys(exp));
  for (const l of todas) if (!l.cable && !l.externo && !(l.modulo && !l.net) && l.keys.length && !l.keys.some(k => conocidas.has(k))) avisos.push(`pata ${l.keys[0]} (${l.h.join('')}) no está en el esquema`);
  // una referencia sin ninguna pata en la protoboard (los alias número/letra de un mismo pin no cuentan)
  const refsOk = new Set(Object.keys(keyNodo).map(k => k.split(':')[0]));
  const refsSin = [...new Set([...sinPieza].map(k => k.split(':')[0]))].filter(r => !refsOk.has(r));
  if (refsSin.length) avisos.push(`componentes del esquema sin pieza en la protoboard (añádelos a CONFIG.externos si son fuentes, entradas o el motor): ${refsSin.sort().join(', ')}`);
  resumen = `${Object.keys(redes).length} redes del esquema comparadas`;
}

console.log(`${PARTS.length} piezas y cables, ${Object.keys(usados).length} huecos usados${resumen ? ', ' + resumen : ''}${nMed ? `, ${nMed} pasos de medición revisados` : ''}`);
avisos.forEach(a => console.log('AVISO: ' + a));
if (errs.length) { console.log('ERRORES:\n  ' + errs.join('\n  ')); process.exit(1); }
console.log('OK: sin huecos repetidos y todas las redes coinciden');

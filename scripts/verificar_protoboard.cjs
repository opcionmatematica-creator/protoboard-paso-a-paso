#!/usr/bin/env node
/*
 Verifica un montaje hecho con assets/plantilla.html.

 Uso:
   node verificar_protoboard.cjs montaje.html [redes.json]

 Sin redes.json comprueba la coherencia interna:
   - ningún hueco tiene dos patas o cables,
   - todos los cables son rectos: un solo tramo horizontal o vertical (sin curvas ni diagonales),
   - ningún jumper queda tapado por un DIP, un módulo o un adaptador de relé,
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
const path = require('path');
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
// Los montajes anteriores ya tienen el mismo sistema de coordenadas en su NUCLEO.
const geometria = nucleo.includes('// CUERPOS-INICIO') ? '' :
  fs.readFileSync(path.join(__dirname, '../assets/plantilla.html'), 'utf8')
    .split('// CUERPOS-INICIO')[1].split('// CUERPOS-FIN')[0];
const { CONFIG, PARTS, STEPS, railHole, NC, NB, hp: px, dipHole, moduloPines, FILA_IDX, cuerpoJumper } =
  new Function(blk + nucleo + geometria +
    ';return {CONFIG,PARTS,STEPS,railHole,NC,NB,hp,dipHole,moduloPines,FILA_IDX,cuerpoJumper};')();
const g0 = CONFIG.huecoRiel0 ?? 4;
const nombreH = h => Array.isArray(h) ? (NB > 1 ? `P${h[2] || 1}·` : '') + h[0] + h[1] : JSON.stringify(h);
const errs = [], avisos = [];

const isHole = h => Array.isArray(h);
const node = h => (h[1].length > 1 ? 'RIEL' + h[1] : ('abcde'.includes(h[1]) ? 'T' : 'B') + h[0]) + (NB > 1 ? '@P' + (h[2] || 1) : '');
const par = {}; const f = x => { par[x] ??= x; return par[x] === x ? x : (par[x] = f(par[x])); };
const unir = (a, b) => { par[f(a)] = f(b); };
const usados = {};
const rieles = ['T-', 'T+', 'B-', 'B+'];
function validarHueco(h, quien) {
  if (!isHole(h)) return;
  const [c, r] = h;
  if (!Object.hasOwn(FILA_IDX, r) && !rieles.includes(r)) errs.push(`${quien}: fila desconocida ${r}`);
  if (!Number.isInteger(c) || c < 1 || c > NC) errs.push(`${quien}: columna ${c} fuera de la protoboard (1–${NC})`);
  const b = h[2] || 1;
  if (!Number.isInteger(b) || b < 1 || b > NB) errs.push(`${quien}: protoboard ${b} no existe (CONFIG.tableros = ${NB})`);
  if (rieles.includes(r) && !railHole(c)) errs.push(`${quien}: el riel no tiene hueco en la columna ${c} (huecoRiel0=${g0})`);
}
function usar(h, quien) {
  if (!isHole(h)) return;
  validarHueco(h, quien);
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
function recto(extremos) {
  const [A, B] = extremos.map(px);
  return Math.abs(A.x - B.x) <= 0.5 || Math.abs(A.y - B.y) <= 0.5;
}
const cables = PARTS.filter(p => p.type === 'wire' && !p.curve && p.pts.length === 2);
const estados = CONFIG.prueba?.estados || [];
const extremosEn = (p, estado) => [p.pts[0], p.sw && estado?.sw?.[p.id] || p.pts[1]];
const todas = [];
const ids = new Set();
const pinesInstalados = new Map();
for (const p of PARTS) {
  if (ids.has(p.id)) errs.push(`id repetido: ${p.id}`); ids.add(p.id);
  if (!STEPS[p.step - 1]) errs.push(`${p.id}: paso ${p.step} no existe`);
  if (p.type === 'wire') {
    const e = (p.curve ? [p.curve.from, p.curve.to] : p.pts);
    // cables rectos: un tramo, horizontal o vertical (también en cada posición de un interruptor)
    if (p.curve) errs.push(`${p.id}: cable curvo; los cables deben ser rectos (un tramo horizontal o vertical)`);
    else if (e.length !== 2) errs.push(`${p.id}: cable con ${e.length} puntos; usa un solo tramo recto (dos cables que lleguen a la misma columna hacen la esquina)`);
    else if (!recto(e)) errs.push(`${p.id}: cable en diagonal de ${e.map(nombreH).join(' a ')}; debe ir en una misma fila o una misma columna`);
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
  pinesInstalados.set(p, ls);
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

// Cada contorno ya tiene el desplazamiento de su protoboard. Un cable vertical
// entre tableros se compara también con los cuerpos de los tableros intermedios.
const cuerpos = PARTS.map(p => ({ p, caja: cuerpoJumper(p) })).filter(({ caja }) => caja);
function tapa(extremos, { caja: { x0, x1, y0, y1 } }) {
  const [a, b] = extremos.map(px);
  return Math.max(a.x, b.x) >= x0 && Math.min(a.x, b.x) <= x1 &&
         Math.max(a.y, b.y) >= y0 && Math.min(a.y, b.y) <= y1;
}
const pines = todas.filter(l => !l.cable && isHole(l.h)).map(l => l.h);
function comprobarEstado(estado, paso) {
  const activos = cables.filter(p => p.step <= paso);
  const ocupados = new Map();
  for (const [p, ls] of pinesInstalados) if (p.step <= paso) {
    for (const { h } of ls) ocupados.set(nombreH(h), { p });
  }
  for (const p of activos) {
    const extremos = extremosEn(p, estado);
    for (const h of extremos.filter(isHole)) {
      const k = nombreH(h), otro = ocupados.get(k);
      if (otro && (h === estado.sw?.[p.id] || otro.movil)) {
        errs.push(`paso ${paso}, prueba ${estado.id}: hueco ${k} usado por ${otro.p.id} y ${p.id}`);
      }
      ocupados.set(k, { p, movil: h === estado.sw?.[p.id] });
    }
  }
}

// Una tira de paso se puede sustituir solo si une exactamente dos jumpers
// de la misma red y del mismo paso. Las patas, bornes y opciones de un
// interruptor mantienen sus tiras aunque no se usen en el estado actual.
const posiciones = p => [...p.pts, ...estados.map(e => extremosEn(p, e)[1])].filter(isHole);
function salida(p, h, retirados) {
  if (p.sw || !p.net || pines.some(a => node(a) === node(h))) return h;
  const vecinos = cables.filter(c => c !== p && posiciones(c).some(a => node(a) === node(h)));
  if (vecinos.length !== 1) return h;
  const [v] = vecinos;
  if (v.sw || v.net !== p.net || v.step !== p.step || !v.pts.every(isHole)) return h;
  const otro = v.pts.find(a => node(a) !== node(h));
  if (!otro) return h;
  retirados.add(v);
  return otro;
}

function desvio(p, extremos) {
  if (p.sw || !extremos.every(isHole)) return null;
  for (const moverVecinos of [true, false]) {
    const retirados = new Set([p]);
    const [a, b] = moverVecinos ? extremos.map(h => salida(p, h, retirados)) : extremos;
    if (node(a) === node(b)) continue;
    const ocupados = [...pines, ...cables.filter(c => !retirados.has(c)).flatMap(posiciones)];
    const huecos = new Set(ocupados.map(nombreH));
    const tiras = new Set(ocupados.map(node));
    const existe = ([c, r, b = 1]) => Number.isInteger(c) && c >= 1 && c <= NC &&
      Number.isInteger(b) && b >= 1 && b <= NB &&
      (Object.hasOwn(FILA_IDX, r) || rieles.includes(r) && railHole(c));
    const libre = tramo => tramo.every(h => existe(h) && !huecos.has(nombreH(h))) && recto(tramo) &&
      !cuerpos.some(c => tapa(tramo, c));
    const filas = h => rieles.includes(h[1]) ? [h[1]] : [...('abcde'.includes(h[1]) ? 'edcba' : 'fghij')];
    const columnasDe = h => rieles.includes(h[1]) ? columnas : [h[0]];
    const columnas = Array.from({ length: NC }, (_, i) => i + 1)
      .sort((x, y) => Math.abs(x - a[0]) + Math.abs(x - b[0]) - Math.abs(y - a[0]) - Math.abs(y - b[0]));
    for (const ca of columnasDe(a)) for (const cb of columnasDe(b)) {
      for (const ra of filas(a)) for (const rb of filas(b)) {
        const tramo = [[ca, ra, a[2]], [cb, rb, b[2]]];
        if (libre(tramo)) return { retirados, tramos: [tramo] };
      }
    }
    for (const c of columnas) {
      const opciones = h => filas(h).flatMap(r => {
        const puente = [c, r, h[2]];
        if (rieles.includes(r)) return [{ puente, horizontal: null }];
        if (c === h[0] || tiras.has(node(puente))) return [];
        return filas(h).filter(f => f !== r).map(f => ({
          puente, horizontal: [[h[0], f, h[2]], [c, f, h[2]]]
        })).filter(({ horizontal }) => libre(horizontal));
      });
      for (const A of opciones(a)) for (const B of opciones(b)) {
        const cruce = [A.puente, B.puente];
        if (node(A.puente) !== node(B.puente) && libre(cruce)) {
          return { retirados, tramos: [A.horizontal, cruce, B.horizontal].filter(Boolean) };
        }
      }
    }
  }
  return null;
}

const todosLosPasos = STEPS.map((_, i) => i + 1);
const pasosPrueba = todosLosPasos.filter(paso => STEPS[paso - 1].test);
for (const [i, estado] of estados.entries()) {
  const pasos = i === 0 ? todosLosPasos : pasosPrueba;
  for (const paso of pasos) {
    if (cables.some(p => p.step <= paso && p.sw && estado.sw?.[p.id])) comprobarEstado(estado, paso);
  }
}
for (const p of cables) {
  const variantes = [{ extremos: p.pts, pasos: todosLosPasos }];
  for (const [i, estado] of estados.entries()) if (p.sw && estado.sw?.[p.id]) {
    const extremos = extremosEn(p, estado);
    const pasos = i === 0 ? todosLosPasos : pasosPrueba;
    if (!pasos.some(paso => paso >= p.step)) continue;
    const contexto = `${p.id} (prueba ${estado.id})`;
    validarHueco(extremos[1], contexto);
    if (!recto(extremos)) errs.push(`${contexto}: el interruptor va en diagonal hasta ${nombreH(extremos[1])}`);
    variantes.push({ extremos, pasos, estado: estado.id });
  }
  for (const { extremos, pasos, estado } of variantes) {
    if (!recto(extremos)) continue;
    for (const cuerpo of cuerpos) {
      const afectados = pasos.filter(paso => paso >= Math.max(p.step, cuerpo.p.step));
      if (!afectados.length || !tapa(extremos, cuerpo)) continue;
      const primero = afectados[0], ultimo = afectados.at(-1);
      const tramo = hs => hs.map(nombreH).join('–');
      const componente = cuerpo.p;
      const rango = afectados.length === ultimo - primero + 1 && primero !== ultimo
        ? `${primero}–${ultimo}` : afectados.join(', ');
      errs.push(`paso ${rango}` +
        `${ultimo === STEPS.length ? ' (montaje final)' : ''}${estado ? ', prueba ' + estado : ''}: ` +
        `cable ${p.id}, red ${p.net || 'sin nombre'}, ${tramo(extremos)} tapado por ` +
        `${componente.ref || componente.id} ${componente.val || ''} (P${componente.tab || 1})`.trimEnd());
      const propuesta = desvio(p, extremos);
      errs.push(propuesta
        ? `  Sustituye ${[...propuesta.retirados].map(c => c.id).join(', ')} por ${propuesta.tramos.map(tramo).join(', ')}. Actualiza los huecos en los datos y en el texto del paso.`
        : '  Sin desvío automático por una columna libre. Revisa las tiras disponibles y redistribuye piezas si hace falta.');
    }
  }
}

// 1) coherencia interna por nombre de red
const porRed = {};
for (const l of todas) if (l.net) (porRed[l.net] ??= new Set()).add(f(node(l.h)));
for (const [n, s] of Object.entries(porRed)) if (s.size > 1) errs.push(`red ${n} partida en la protoboard: ${[...s].join(' | ')}`);
const nodoDe = {};
for (const [n, s] of Object.entries(porRed)) { const x = [...s][0]; if (nodoDe[x] && nodoDe[x] !== n) errs.push(`redes ${nodoDe[x]} y ${n} quedaron unidas (${x})`); nodoDe[x] = n; }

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

console.log(`${PARTS.length} piezas y cables, ${Object.keys(usados).length} huecos usados${resumen ? ', ' + resumen : ''}`);
avisos.forEach(a => console.log('AVISO: ' + a));
if (errs.length) {
  console.log('ERRORES:\n  ' + errs.join('\n  '));
  process.exitCode = 1;
} else {
  console.log('OK: sin huecos repetidos ni jumpers tapados y todas las redes coinciden');
}

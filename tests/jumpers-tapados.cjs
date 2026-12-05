// node tests/jumpers-tapados.cjs
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const raiz = path.join(__dirname, '..');
const plantilla = fs.readFileSync(path.join(raiz, 'assets/plantilla.html'), 'utf8');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jumpers-tapados-'));
const dip = { id: 'U1', ref: 'U1', val: 'LM358', type: 'dip', step: 2, c: 5, n: 8, nets: Array(8).fill(null) };
const wire = (id, pts, extra = {}) => ({ id, pts, type: 'wire', step: 1, net: 'ICN', ...extra });

function verificar(parts, config = {}, redes) {
  const datos = [
    'const CONFIG=' + JSON.stringify({ columnas: 12, ...config }),
    'const PARTS=' + JSON.stringify(parts),
    'const STEPS=[{}, {}, {test:true}, {}]',
  ].join(';\n') + ';\n';
  const html = path.join(dir, 'montaje.html');
  fs.writeFileSync(html, plantilla.replace(/(\/\/ DATOS-INICIO[^\n]*\n)[\s\S]*?(\/\/ DATOS-FIN)/, (_, a, b) => a + datos + b));
  const args = [path.join(raiz, 'scripts/verificar_protoboard.cjs'), html];
  if (redes) {
    const json = path.join(dir, 'redes.json');
    fs.writeFileSync(json, JSON.stringify(redes));
    args.push(json);
  }
  const log = path.join(dir, 'verificacion.log');
  const fd = fs.openSync(log, 'w');
  let r;
  try {
    r = spawnSync(process.execPath, args, { stdio: ['ignore', fd, fd] });
  } finally {
    fs.closeSync(fd);
  }
  assert.ifError(r.error);
  return { codigo: r.status, salida: fs.readFileSync(log, 'utf8') };
}

try {
  const entreTableros = wire('largo', [[5, 'j'], [5, 'a', 3]]);
  const cuerpoIntermedio = { ...dip, tab: 2 };
  const largo = verificar([entreTableros, cuerpoIntermedio], { tableros: 3 });
  assert.equal(largo.codigo, 1, largo.salida);
  assert.match(largo.salida, /paso 2–4 \(montaje final\).*largo, red ICN, P1·5j–P3·5a tapado por U1 LM358 \(P2\)/);
  const otroTablero = verificar([wire('corto', [[5, 'a'], [5, 'j']]), cuerpoIntermedio], { tableros: 2 });
  assert.equal(otroTablero.codigo, 0, otroTablero.salida);

  const sw = wire('selector', [[2, 'e'], [3, 'e']], { sw: true });
  const prueba = verificar([dip, sw], {
    prueba: { estados: [{ id: 'reposo' }, { id: 'alternativo', sw: { selector: [10, 'e'] } }] },
  });
  assert.equal(prueba.codigo, 1, prueba.salida);
  assert.match(prueba.salida, /paso 3, prueba alternativo: cable selector.*tapado por U1/);

  const modulo = {
    id: 'A1', ref: 'A1', type: 'modulo', step: 2, c: 5, filas: ['e', 'f'], usbLado: 'izq',
    dibujo: { izq: ['D1', 'D2'], der: ['D3', 'D4'], usb: 'arriba' },
    extension: { usb: 1 },
  };
  const extension = verificar([modulo, wire('alLado', [[4, 'd'], [4, 'g']])]);
  assert.equal(extension.codigo, 1, extension.salida);
  assert.match(extension.salida, /alLado.*tapado por A1/);

  const rel = { ...dip, id: 'K1', ref: 'K1', val: 'HQ19F', tab: 2 };
  const config = { tableros: 2, externos: { 'X:1': [5, 'a', 2], 'X:2': [5, 'j', 2] } };
  const redes = { 'X:1': 'ICN', 'X:2': 'ICN' };
  const tapado = verificar([rel, wire('puente', [[5, 'f', 2], [5, 'e', 2]])], config, redes);
  assert.equal(tapado.codigo, 1, tapado.salida);
  assert.match(tapado.salida, /5f–P2·5e tapado por K1 HQ19F/);
  const propuesta = tapado.salida.match(/Sustituye puente por (.+?)\. Actualiza/);
  assert.ok(propuesta, tapado.salida);
  const corregidos = propuesta[1].split(', ').map((tramo, i) =>
    wire('desvio' + i, tramo.split('–').map(h => {
      const [, tablero, columna, fila] = h.match(/^P(\d+)·(\d+)([a-j])$/);
      return [+columna, fila, +tablero];
    })));
  const corregido = verificar([rel, ...corregidos], config, redes);
  assert.equal(corregido.codigo, 0, corregido.salida);
} finally {
  fs.rmSync(dir, { recursive: true, force: true });
}
console.log('OK: DIP, adaptador, módulo, estados de prueba, salto y desvío verificado con el esquema');

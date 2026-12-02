# Pasos de medición (`med`)

Un paso con `med` dibuja sobre la protoboard los instrumentos de laboratorio conectados al montaje: multímetro (voltímetro, amperímetro u óhmetro), osciloscopio con sus puntas y pinzas de tierra, y la lectura de la fuente DC. Sirve para enseñar **dónde van las puntas** y **qué debería marcar** cada instrumento. Úsalo cuando la práctica pida medir, verificar un diseño o registrar una tabla. Va después del montaje y de la prueba (`test`), un paso por medición.

## Formato

```js
{t:'Medición 2 · Corriente y voltaje en cada carga',
 body:'Apaga la fuente. Retira el cable amarillo… <code>29a</code>…',
 why:'Si la fuente regula, la corriente casi no cambia…',
 med:{
  abre:['rlMinus'],                 // piezas o cables que se retiran para intercalar el amperímetro (se ven transparentes)
  instrumentos:[
   {id:'A1',nombre:'Amperímetro',tipo:'multimetro',funcion:'A',rango:'200 mA',lado:'arriba',x:22,
    rojo:{sal:29},negro:[29,'a'],nodos:['RL−','C_Q1'],info:'…'},
   {id:'V1',nombre:'Voltímetro',tipo:'multimetro',funcion:'V',rango:'20 V',lado:'arriba',x:37,
    rojo:{sal:34},negro:{sal:29},nodos:['VCC','C_Q1'],info:'…'},
   {id:'O1',nombre:'Osciloscopio',tipo:'osciloscopio',x:20,tdiv:'10 ms',
    canales:[{ch:1,punta:[4,'j'],tierra:[5,'B-'],nodos:['MA','GND'],vdiv:'5 V',pos:1.8,acople:'DC'}],
    math:{txt:'CH1−CH2',vdiv:'5 V',pos:-2.5},info:'…'}],
  extra:[['V / R','vr']],           // columnas calculadas (lecturas que no son de un instrumento)
  columna:'Carga',                  // título de la primera columna de la tabla
  estados:[
   {id:'r470',boton:'470 Ω',lecturas:{A1:'19,95 mA',V1:'9,379 V',vr:'19,95 mA'},
    fuente:[['CH1 16.00V','0.021A CV']],          // reemplaza las pantallas de la fuente; «CC» se pinta en naranja
    trazas:{O1:{1:[[0,5.8],[2,5.8],[2,0],[10,0]],m:[…]}},   // [t en divisiones 0–10, voltios]
    sw:{inA:[7,'B+']},activos:['Q1'],luces:['D1'],salida:'texto entre bornes',
    texto:'Explicación de esta condición'}],
  tabla:true,                       // tabla con todas las condiciones (por defecto, si hay más de una)
  nota:'De dónde salen los valores', alerta:'<b>Nunca</b> …'}}
```

- `x`: columna sobre la que se centra el instrumento. `lado:'arriba'` lo pone sobre la protoboard (bueno para bornes `{sal:c}`); por defecto va debajo.
- Puntos de las puntas: un hueco (`[c,'fila']`, riel incluido), un borne de salida (`{sal:c}`) o un borne de la fuente (`{fuente:'T+'}`). Varias puntas en el mismo borne se separan solas.
- `funcion`: `V`, `A`, `V~`, `A~` u `Ω`. El cable rojo va al borne `VΩ`, `mA` o `10A` según la función y el rango (`borne` lo fuerza).
- `nodos`: la red que toca cada punta (rojo, negro / punta, tierra). El verificador la comprueba. En un amperímetro son los dos lados del corte; el lado que queda suelto puede llevar un rótulo libre (`'RL−'`).
- Lecturas: texto tal como lo mostraría el instrumento (`'19,95 mA'`). `'medir'` deja la pantalla en `- - - -` para lo que no se puede predecir. **No inventes lecturas**: usa simulación o cálculo, y dilo en `nota`.

## Qué comprueba el verificador

- **Amperímetro en serie**: exige `abre` y que sus puntas queden a los dos lados de lo que se retiró. Con el amperímetro puesto, el circuito debe quedar eléctricamente igual que antes. Rechaza un amperímetro en paralelo o entre dos redes distintas (cortocircuito).
- **Voltímetro y osciloscopio**: cada punta debe tocar la red de `nodos` (con el circuito abierto y el amperímetro ya intercalado).
- **Pinza de tierra del osciloscopio**: solo en la red de tierra (`CONFIG.tierraRed`, `GND` por defecto), porque está unida a la tierra del enchufe. Para medir entre dos nodos se usan dos canales y `math`. Si el osciloscopio es aislado o de batería, márcalo con `aislado:true`.
- Huecos válidos, dos puntas en el mismo hueco, piezas retiradas que todavía no están montadas, trazas fuera de pantalla y lecturas sin instrumento.

## Enlace directo y capturas

`montaje.html#paso=15&estado=A` abre ese paso en esa condición; `&etiquetas=1` muestra los rótulos y `&captura=1` deja solo la protoboard (para videos o informes). Sin Playwright, Firefox lo captura así:

```bash
firefox --headless --screenshot out.png --window-size=1800,2300 "file:///ruta/montaje.html#paso=15&estado=A&captura=1"
```

Recorta después el fondo (color del banco y blanco).

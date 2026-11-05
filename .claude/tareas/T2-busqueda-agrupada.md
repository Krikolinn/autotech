# T2 — Búsqueda agrupada de refacciones (plan)

Arquitecto: Claude. Implementador: Codex (`codex exec --sandbox workspace-write`). Estado: implementado (resultados en .claude/autotech-progress.md, T2).

## 1. Diagnóstico: por qué 3 piezas ≈ 24k tokens

Cada llamada al modelo reenvía la parte fija completa (medido con `ai-agent-core.js` en 4b19aa9/e4f99dd):

| Parte fija por llamada | Bytes | ≈ tokens |
|---|---|---|
| 14 declaraciones de herramientas (`herramientasParaGemini()`) | 11,585 | ~2,600 |
| `INSTRUCCIONES_SISTEMA` | 2,343 | ~550 |
| **Total fijo** | **~13,900** | **~3,100** (Groq midió 2.8–3.4k) |

Flujo actual de un pedido de 3 piezas = 6 llamadas (N + 3):

| Llamada | Qué pide el modelo | Historial que se suma |
|---|---|---|
| 1 | buscar pieza 1 | mensaje del cliente |
| 2 | buscar pieza 2 | + resultado 1 (~1.0 KB) |
| 3 | buscar pieza 3 | + resultado 2 (~1–2 KB) |
| 4 | armar_pedido_multidestino | + resultado 3 (~1.0 KB) |
| 5 | calcular_cotizacion_y_desglose | + resumen (~0.2 KB) |
| 6 | texto final | + resumen + `htmlTarjeta` (~1.7 KB, 1.4 KB es HTML que el modelo no necesita) |

Estimación: 6 × 3.1k fijo ≈ 18.6k (**~78 %**) + historial acumulado ≈ 4.5k + salida/razonamiento ≈ 1k ≈ **24k**, igual a lo medido.
Conclusión: el costo lo domina el número de llamadas, no el tamaño de los resultados. Lo que más ahorra es reducir llamadas.

La declaración ya dice «puedes pedirlas en paralelo» y el adaptador del servidor ya soporta varias `tool_calls` por paso,
pero gpt-oss las pidió en serie. Depender de eso no es determinista; una operación agrupada sí lo es.

## 2. Herramientas involucradas

- `buscar_refacciones_multirefaccionaria` — `ai-agent-core.js:62` (declaración), `ai-agent.js:312` (ejecución),
  usa `listarCandidatosPorPieza` (`ai-agent-core.js` ~450) y llena `productosConocidos` (lo requiere `armar_pedido`).
- `armar_pedido_multidestino` — `ai-agent.js:590`, `construirPedidoTemporal` (sin cambios).
- `calcular_cotizacion_y_desglose` — `ai-agent.js:618`, devuelve `htmlTarjeta` al modelo (fase opcional T3).
- Fuera de alcance: checkout, carrito, Supabase, Edge Function, `MAX_PASOS_CICLO` (6), cuotas de Groq.

## 3. Diseño (cambio mínimo, compatible hacia atrás)

Extender la herramienta existente, no crear una 15.ª (la prueba exige 14 y cada herramienta nueva cuesta tokens fijos):

- Nuevo parámetro opcional `piezas`: lista de 1 a 5 objetos `{ query }` (una pieza cada uno). `query` sigue funcionando igual.
  Vehículo, año, destino, `ordenar_por` y `precio_maximo` son comunes a todas las piezas.
- Si llegan `piezas` y `query`, se usa `piezas`; si no llega ninguno → `{ error }`; más de 5 → se cortan a 5 con `aviso`.
- Nueva función pura en `ai-agent-core.js`:
  `buscarVariasPiezas({ filas, sucursales, destino, modalidad, consultas, filtrosComunes, ordenarPor, limitePorPieza })`
  → `[{ query, piezas: [...] }]` o `[{ query, piezas: [], sinResultados: true, aviso: 'No está en el catálogo.' }]`.
  Internamente llama a `listarCandidatosPorPieza` una vez por consulta con los mismos filtros, por lo que
  **compatibilidad, stock, sucursal, distancia, envío y precios con IVA salen exactamente del mismo cálculo**.
- `limitePorPieza`: 3 por defecto en modo agrupado (el cliente compara pocas opciones; evita resultados de 8 grupos × 3 piezas).
- En `ai-agent.js` (solo el caso 1): `obtenerFilasYSucursales()`, `origenDelCliente()` y el destino se resuelven **una vez**;
  todos los candidatos de todas las piezas se indexan en `productosConocidos`.
- Respuesta: `{ resultados: [...] }` en modo agrupado; `{ piezas: [...] }` sin cambios en modo `query`.
- Descripción de la herramienta e `INSTRUCCIONES_SISTEMA`: «para varias piezas usa `piezas` en UNA sola llamada».
  Ajuste de texto breve; no crecer la parte fija más de ~300 bytes.

## 4. Presupuesto objetivo y cómo medirlo

| Métrica (pedido de 3 piezas) | Hoy | Objetivo T2 |
|---|---|---|
| Llamadas al modelo | 6 (N + 3) | **4, constante para 1–5 piezas** |
| Pasos del ciclo usados | 6 de 6 (4.ª pieza falla) | **4 de 6** (margen para 2 pasos de aclaración) |
| Tokens de entrada totales | ~24k | **≤ 16k** (−33 %); ≤ 15k con T3 |
| Duración aproximada | ~50 s con espera por cuota | se reporta, sin objetivo (depende de la cuota) |

Medición en dos niveles:
1. **Sin red (pruebas que escribe Codex, deterministas):**
   - equivalencia: para cada consulta, `buscarVariasPiezas` devuelve exactamente lo que `listarCandidatosPorPieza` devolvería
     por separado (mismos precios con IVA, distancias, compatibilidad);
   - ciclo con modelo guionado: 3 piezas → una sola llamada de búsqueda, `armar_pedido` encuentra los 3 productos,
     ≤ 4 llamadas al modelo;
   - presupuesto de bytes: resultado agrupado de 3 piezas ≤ 4 KB; parte fija (herramientas + instrucciones) ≤ 14.3 KB;
   - pieza inexistente → `sinResultados: true` (no se inventa nada); más de 5 piezas → aviso; sin `query` ni `piezas` → error.
2. **En vivo (solo Claude, sin cambiar Supabase ni cuotas):** repetir en el chat los casos de la evaluación
   (balatas + aceite + filtro para Versa; pedido de 3 piezas) y leer los logs de la Edge Function, que ya registran por
   intento `tokens_entrada`, `tokens_salida`, `tokens_cache` y `tpm_restantes`. Comparar con la línea base (6 llamadas, ~24k).
   Requiere tu sesión iniciada en el navegador.

## 5. Alcance para Codex

- Puede modificar: `ai-agent-core.js`, `ai-agent.js` (solo el caso `buscar_refacciones_multirefaccionaria`),
  `tests/agente-ia.test.mjs`.
- No: carrito, checkout, precios/IVA, `MAX_PASOS_CICLO`, Edge Function, Supabase, `index.html`, `.claude/`, dependencias, commits.
- Pruebas a correr: `node --test tests/agente-ia.test.mjs tests/contratos-modulos.test.mjs`
  (`sintaxis-modulos` la corre Claude fuera del sandbox).

## 6. Fases posteriores (requieren decisión aparte)

- **T3 (pequeña):** no enviar `htmlTarjeta` al modelo; guardarla del lado del navegador por `pedido_temporal_id`
  y mostrarla igual. Ahorra ~350 tokens en la llamada final y en cada turno siguiente. Toca la tarjeta de pre-orden, no el checkout.
- **T4 (mayor, rediseño parcial):** la parte fija (78 % del costo) — recortar descripciones o enviar solo las herramientas
  relevantes; o que `armar_pedido` devuelva ya el desglose (−1 llamada ≈ −3.5k). Fuera del alcance de T2.

## 7. Riesgos

- El modelo podría seguir buscando pieza por pieza: la prueba en vivo lo detecta; se ajusta la descripción, no el límite de pasos.
- Con `limitePorPieza` = 3 el cliente ve menos alternativas por pieza; puede pedir más con `limite`.
- Qwen (respaldo) debe entender la lista `piezas`: se verifica en vivo si aparece el respaldo.

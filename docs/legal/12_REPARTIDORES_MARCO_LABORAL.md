# 12 — Repartidores: marco laboral y de seguridad social (para revisión jurídica)

> **No es asesoría legal.** Es un resumen técnico para que un abogado laboral y un especialista en seguridad social
> validen la clasificación y las obligaciones antes de cualquier operación real (ADR-004). Fuentes consultadas el
> 2026-11-13; confirmar vigencia en el DOF al revisar.

## 1. Requisitos confirmados en fuentes oficiales
| # | Requisito | Fuente |
|---|---|---|
| L-1 | Decreto que adiciona a la LFT el capítulo «Trabajo en Plataformas Digitales», publicado en el DOF el **24-12-2024**, **en vigor desde el 22-06-2025** (180 días) | Boletín IMSS-STPS 002/2026; STPS «Información general de la reforma» |
| L-2 | Protección del IMSS para todas las personas trabajadoras en cada servicio durante su jornada, sin importar su ingreso | STPS, documento informativo de la reforma |
| L-3 | Quien genere ingresos **iguales o superiores a un salario mínimo** accede a todos los seguros del IMSS y a créditos del INFONAVIT | STPS, mismo documento |
| L-4 | La plataforma no puede cobrar por el uso de la aplicación | STPS |
| L-5 | Reglas del algoritmo claras; las quejas las atienden **personas**, no sistemas automatizados | STPS |
| L-6 | Desconexión inmediata solo en supuestos graves (fraude o seguridad) | STPS |
| L-7 | Protocolos contra acoso y hostigamiento | STPS |
| L-8 | Libertad de decidir cómo, cuándo y cuánto trabajar | STPS |
| L-9 | Reglas del IMSS para la incorporación al régimen obligatorio (Acuerdo ACDO.AS2.HCT.270525/132.P.DIR, **DOF 24-06-2025**). La prueba piloto terminó el 31-12-2025, pero las Reglas **siguen vigentes** mientras no se emitan nuevas | Boletín IMSS-STPS 002/2026 (02-01-2026) |
| L-10 | Según la STPS, el régimen fiscal (ISR/IVA de plataformas) no cambia con la reforma | STPS |

## 2. Pendiente de confirmar por profesionales
- **[CONFIRMAR]** Texto exacto de los artículos del capítulo de plataformas: definición de persona trabajadora, cálculo
  del ingreso neto mensual (y cualquier factor de exclusión de costos), contenido del contrato y su registro, recibos,
  y contenido mínimo de la política de gestión algorítmica.
- **[CONFIRMAR]** Si después de 2026-01 se publicó en el DOF una reforma a la Ley del Seguro Social específica para
  plataformas. Hay notas de prensa de julio de 2026 que hablan de un decreto; **no se localizó en el DOF** ni en la
  versión de la LSS de la Cámara de Diputados (última reforma registrada: 15-01-2026).
- **[CONFIRMAR]** Si un repartidor «asociado» a un negocio es trabajador de AutoTech, del negocio o de ambos, y si
  AutoTech es «plataforma digital» en el sentido de la LFT cuando el negocio fija la tarifa.
- **[CONFIRMAR]** Obligaciones con el INFONAVIT, el reparto de utilidades y la seguridad y salud en el trabajo
  (incluido el equipo para motocicleta y bicicleta).
- **[DECISIÓN DEL DUEÑO + ABOGADO]** Registro patronal ante el IMSS, retención y entero de cuotas, y el proveedor de
  nómina o dispersión.

## 3. Lo que la plataforma NO asume
- La modalidad `independiente`/`asociado` de `public.repartidores` es **operativa** (a quién se ofrece primero). **No**
  determina la clasificación jurídica (ADR-004).
- El costo laboral y de seguridad social es un parámetro `costo_laboral_repartidor_pct` **no cuantificado**: mientras lo
  esté, el motor económico no afirma rentabilidad (E-8).

## 4. Brechas técnicas frente a L-1…L-9 (no operar sin cerrarlas)
| Brecha | Estado | Propuesta |
|---|---|---|
| Registro del tiempo efectivamente trabajado e ingreso neto mensual por persona | Solo existen `asignada_en`, `recogida_en` y `entregada_en` por entrega | Reporte mensual por repartidor con ingreso y tiempo; insumo para el umbral L-3 |
| Canal humano para impugnar una suspensión o rechazo (L-5, L-6) | La suspensión es humana y con motivo, pero no hay impugnación | Solicitud de revisión con plazo, atendida por un operador distinto del que suspendió |
| Aviso de cambios del algoritmo (L-5) | La política existe en borrador (14) | Publicarla como documento versionado y exigir su aceptación |
| Protocolo contra acoso (L-7) | No existe | Redacción jurídica y canal de denuncia |
| Inscripción ante el IMSS y cuotas (L-9) | No existe | Depende del registro patronal y del proveedor de nómina |

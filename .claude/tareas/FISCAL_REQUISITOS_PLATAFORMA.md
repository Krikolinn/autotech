# Requisitos fiscales posibles para AutoTech como plataforma de intermediación (México) — investigación, NO asesoría

Fecha: 2026-11-05. Elaborado por Claude a partir de fuentes públicas; **toda conclusión requiere confirmación de un contador
público o abogado fiscal**. AutoTech no ha hecho ni hará trámites fiscales por sí mismo.

## Hallazgos (con fuente)
1. **Obligación de informar aunque no se cobre.** LIVA art. 18-J fracc. III (aplicable a residentes en México por el art.
   1-A BIS): la plataforma de intermediación informa al SAT, de cada enajenante o prestador, aun cuando **no** haya cobrado el
   precio ni el IVA: a) nombre o razón social, b) RFC, c) CURP, d) domicilio fiscal, e) institución financiera y CLABE donde
   recibe depósitos, f) monto de las operaciones, g) dirección del inmueble en hospedaje. **Mensual, a más tardar el día 10
   del mes siguiente.** Fuentes: texto del art. 18-J ([leyes-mx](https://leyes-mx.com/ley_del_impuesto_al_valor_agregado/18-J.htm));
   SAT, declaración informativa por uso de plataformas ([sat.gob.mx](https://wwwmatnp.sat.gob.mx/declaracion/41038/presenta-tu-declaracion-informativa));
   DOF 12/05/2020 ([dof.gob.mx](https://dof.gob.mx/nota_detalle.php?codigo=5593149&fecha=12%2F05%2F2020&print=true)).
2. **Retenciones solo cuando la plataforma cobra.** LIVA 18-J fracc. II y LISR 113-A: si la plataforma cobra el precio por
   cuenta del vendedor persona física, retiene IVA e ISR, entera el día 17 y emite CFDI de retenciones. La base excluye lo que
   el vendedor cobra directamente al cliente. En la etapa actual (el negocio cobra directo) **no habría retención**, pero
   sí la obligación informativa del punto 1. Las tasas difieren entre fuentes y la reforma 2026 pudo cambiarlas
   (p. ej. 50 % vs 100 % del IVA): **confirmar con el texto vigente y la RMF 2026**. Fuentes:
   [SAT – disposiciones para plataformas de intermediación](http://omawww.sat.gob.mx/plataformastecnologicas/Paginas/PlataformasTecnologicas_Intermediacion/documentos/DisposicionesFiscales_intermediacion.pdf),
   [compendio art. 113-A LISR](https://sdv.com.mx/compendio/ley-isr/articulo-113-a/),
   [Cofide – reforma 2026](https://www.cofide.mx/blog/reforma-fiscal-2026-que-considerar-en-el-nuevo-ejercicio),
   [Praxium – guía 2026](https://praxiumconsultores.com/blog/regimen-plataformas-digitales-guia-2026).
3. **Acceso en línea del SAT (CFF art. 30-B, desde 2026).** Fuentes secundarias reportan que las plataformas digitales deben
   dar al SAT acceso en línea a la información necesaria para verificar obligaciones, con plazos en abril de 2026 y posible
   bloqueo por incumplimiento. **Verificar si aplica a una plataforma de intermediación mexicana del tamaño de AutoTech.**
   Fuentes: [alonzorodriguez.com](https://www.alonzorodriguez.com/blog/articulo-30b-sat-tiempo-real-plataformas-digitales-2026),
   [IDC](https://idconline.mx/fiscal-contable/2026/02/23/sat-vigila-que-datos-entregaran-las-plataformas-digitales),
   [KPMG – paquete económico 2026](https://kpmg.com/mx/es/tendencias/2025/09/flash-paquete-economico-2026.html).
4. **Factura de la comisión (CFDI 4.0).** Para que AutoTech facture la comisión al negocio necesita del receptor: RFC, nombre o
   razón social, régimen fiscal, código postal del domicilio fiscal y uso del CFDI. (Requisito general del CFDI 4.0;
   confirmar con el proveedor de facturación que se elija.)

## Qué quedó implementado (local, sin aplicar): migración 20261108
- `datos_fiscales_participante`: tipo de persona, nombre/razón social, RFC, CURP (física), régimen, CP fiscal, domicilio
  fiscal, institución y CLABE (dígito verificador validado), correo de facturación, fecha de constancia, verificación.
  CURP y CLABE nunca salen completas salvo en el reporte mensual auditado del superadmin; auditoría sin esos datos.
- Ledger con fecha de operación, neto, IVA y total por operación; pagos de comisión reportados por el negocio y
  conciliación por el superadmin (comisión devengada ≠ cobrada; pago reportado ≠ conciliado).
- `admin_reporte_operaciones_mes`: insumo para la informativa del punto 1 (no es una declaración).
- Sin retenciones ni cálculos de ISR/IVA retenido.

## Decisiones que requieren confirmación profesional (⚖️)
1. Si AutoTech es «servicio digital de intermediación» (LIVA 18-B fracc. II) y le aplican 1-A BIS / 18-J fracc. III y
   LISR 113-C en la etapa sin cobro.
2. Periodicidad y formato real de la informativa, y si aplica cuando no hay depósitos (inciso e).
3. Aplicabilidad del art. 30-B CFF.
4. Régimen fiscal de AutoTech, CFDI de la comisión (servicio de intermediación), IVA de la comisión.
5. Retenciones si en el futuro AutoTech cobra por cuenta de los negocios (y a qué tasas en 2026).
6. Conservación de datos fiscales y su inclusión en el aviso de privacidad (CURP y CLABE son datos personales).
7. Si se deben pedir datos fiscales también a prestadores de servicios (talleres, grúas) — previsto en el modelo.

## Qué preparar (usuario / contador)
Datos fiscales de AutoTech (D-1), proveedor de CFDI, y por negocio participante: constancia de situación fiscal (RFC,
régimen, CP, domicilio), CURP si es persona física, cuenta CLABE si aplica, correo de facturación y contrato/convenio con la
comisión pactada.

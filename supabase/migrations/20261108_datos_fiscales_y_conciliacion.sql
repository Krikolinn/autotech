-- COM-2. Datos de enajenantes/prestadores del art. 18-J fracc. III LIVA
-- (información de plataformas de intermediación, aunque no cobren) y del receptor
-- de CFDI 4.0. Su aplicación a AutoTech está PENDIENTE de revisión profesional.
-- Este reporte es un insumo para esa revisión, no una declaración ni una
-- determinación de obligaciones. No se calculan ni aplican retenciones.
BEGIN;

CREATE FUNCTION privado.clabe_valida(p_clabe text)
RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
  SELECT CASE WHEN p_clabe ~ '^[0-9]{18}$' THEN
    (10 - (SELECT sum((substr(p_clabe, n, 1)::integer *
      (ARRAY[3,7,1])[1 + (n - 1) % 3]) % 10) FROM generate_series(1,17) n) % 10) % 10
      = substr(p_clabe,18,1)::integer ELSE false END;
$$;
CREATE FUNCTION privado.error_datos_fiscales(p_tipo text, p_rfc text, p_curp text,
  p_regimen text, p_cp text, p_clabe text, p_correo text)
RETURNS text LANGUAGE plpgsql IMMUTABLE SET search_path = '' AS $$
BEGIN
  IF p_tipo IS NULL OR p_tipo NOT IN ('fisica','moral') THEN RETURN 'tipo_persona: use fisica o moral'; END IF;
  IF p_rfc IS NOT NULL AND NOT (p_rfc ~ (CASE p_tipo WHEN 'moral'
      THEN '^[A-ZÑ&]{3}[0-9]{6}[A-Z0-9]{3}$' ELSE '^[A-ZÑ&]{4}[0-9]{6}[A-Z0-9]{3}$' END)) THEN
    RETURN 'rfc: formato genérico en mayúsculas, 12 caracteres moral o 13 física'; END IF;
  IF p_curp IS NOT NULL AND p_curp !~ '^[A-Z][AEIOUX][A-Z]{2}[0-9]{6}[HM][A-Z]{5}[A-Z0-9][0-9]$' THEN
    RETURN 'curp: formato de 18 caracteres en mayúsculas'; END IF;
  IF p_regimen IS NOT NULL AND p_regimen !~ '^[0-9]{3}$' THEN RETURN 'regimen_fiscal: clave de tres dígitos'; END IF;
  IF p_cp IS NOT NULL AND p_cp !~ '^[0-9]{5}$' THEN RETURN 'codigo_postal_fiscal: cinco dígitos'; END IF;
  IF p_clabe IS NOT NULL AND NOT privado.clabe_valida(p_clabe) THEN
    RETURN 'clabe: 18 dígitos y dígito verificador válido'; END IF;
  IF p_correo IS NOT NULL AND p_correo !~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$' THEN
    RETURN 'correo_facturacion: correo inválido'; END IF;
  RETURN NULL;
END;
$$;
CREATE TABLE public.datos_fiscales_participante (
  id bigserial PRIMARY KEY,
  refaccionaria_id bigint UNIQUE REFERENCES public.refaccionarias(id),
  establecimiento_id bigint UNIQUE REFERENCES public.establecimientos_servicio(id),
  tipo_persona text NOT NULL,
  nombre_razon_social text, rfc text, curp text, regimen_fiscal text,
  codigo_postal_fiscal text, domicilio_fiscal text, institucion_financiera text, clabe text,
  correo_facturacion text, constancia_fecha date,
  verificado_por uuid REFERENCES auth.users(id), verificado_en timestamptz,
  actualizado_por uuid REFERENCES auth.users(id), actualizado_en timestamptz NOT NULL DEFAULT now(),
  CHECK ((refaccionaria_id IS NOT NULL)::integer + (establecimiento_id IS NOT NULL)::integer = 1),
  CHECK (privado.error_datos_fiscales(tipo_persona,rfc,curp,regimen_fiscal,
    codigo_postal_fiscal,clabe,correo_facturacion) IS NULL)
);
-- Borradores: todos los campos salvo negocio/tipo son opcionales. La CURP se
-- exige únicamente para verificar/completar una persona física, no al crear.
-- Se valida la forma de la clave de régimen; no se afirma pertenencia al catálogo SAT.
CREATE FUNCTION privado.fiscales_faltantes(p_datos jsonb)
RETURNS text[] LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
  SELECT coalesce(array_agg(campo ORDER BY campo), ARRAY[]::text[]) FROM unnest(ARRAY[
    'tipo_persona','nombre_razon_social','rfc','regimen_fiscal','codigo_postal_fiscal',
    'domicilio_fiscal','institucion_financiera','clabe','correo_facturacion','constancia_fecha']
    || CASE WHEN p_datos->>'tipo_persona' = 'fisica' THEN ARRAY['curp'] ELSE ARRAY[]::text[] END) campo
  WHERE nullif(btrim(p_datos->>campo),'') IS NULL;
$$;
ALTER TABLE public.datos_fiscales_participante ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.datos_fiscales_participante FROM PUBLIC, anon, authenticated;
REVOKE ALL ON SEQUENCE public.datos_fiscales_participante_id_seq FROM PUBLIC, anon, authenticated;
-- SELECT por columnas evita eludir el enmascaramiento vía REST/SELECT *.
-- Incluso el superadmin obtiene CURP/CLABE completas solo mediante el reporte auditado.
GRANT SELECT (id,refaccionaria_id,establecimiento_id,tipo_persona,nombre_razon_social,rfc,
  regimen_fiscal,codigo_postal_fiscal,domicilio_fiscal,institucion_financiera,correo_facturacion,
  constancia_fecha,verificado_por,verificado_en,actualizado_por,actualizado_en)
  ON public.datos_fiscales_participante TO authenticated;
CREATE POLICY fiscales_lectura ON public.datos_fiscales_participante FOR SELECT TO authenticated
  USING (privado.es_superadmin() OR privado.administra_refaccionaria(refaccionaria_id));
-- TODO SRV-1: administración de establecimientos; por ahora solo superadmin.

CREATE FUNCTION public.negocio_guardar_datos_fiscales(p_refaccionaria_id bigint, p_datos jsonb)
RETURNS bigint LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_anterior public.datos_fiscales_participante; v_nuevo public.datos_fiscales_participante;
  v_clave text; v_error text; v_cambios text[]; v_json jsonb;
BEGIN
  IF NOT (coalesce(privado.es_superadmin(),false) OR
      coalesce(privado.administra_refaccionaria(p_refaccionaria_id),false)) THEN
    RAISE EXCEPTION 'Solo el administrador del negocio o superadmin' USING ERRCODE = '42501'; END IF;
  IF jsonb_typeof(p_datos) IS DISTINCT FROM 'object' THEN
    RAISE EXCEPTION 'p_datos: debe ser un objeto' USING ERRCODE = '22023'; END IF;
  FOR v_clave IN SELECT jsonb_object_keys(p_datos) LOOP
    IF v_clave <> ALL(ARRAY['tipo_persona','nombre_razon_social','rfc','curp','regimen_fiscal',
        'codigo_postal_fiscal','domicilio_fiscal','institucion_financiera','clabe','correo_facturacion','constancia_fecha']) THEN
      RAISE EXCEPTION 'Campo no permitido: %', v_clave USING ERRCODE = '22023'; END IF;
    IF jsonb_typeof(p_datos->v_clave) NOT IN ('string','null') THEN
      RAISE EXCEPTION '%: debe ser texto o null', v_clave USING ERRCODE = '22023'; END IF;
  END LOOP;
  -- Bloqueo del negocio serializa también la primera creación (aún sin fila fiscal).
  PERFORM 1 FROM public.refaccionarias WHERE id = p_refaccionaria_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'refaccionaria_id: negocio inexistente' USING ERRCODE = '22023'; END IF;
  SELECT * INTO v_anterior FROM public.datos_fiscales_participante WHERE refaccionaria_id = p_refaccionaria_id FOR UPDATE;
  v_json := coalesce(to_jsonb(v_anterior),'{}'::jsonb) || p_datos;
  IF p_datos ? 'constancia_fecha' AND p_datos->>'constancia_fecha' IS NOT NULL THEN
    BEGIN
      IF (p_datos->>'constancia_fecha') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' THEN
        RAISE EXCEPTION 'formato'; END IF;
      PERFORM (p_datos->>'constancia_fecha')::date;
    EXCEPTION WHEN OTHERS THEN
      RAISE EXCEPTION 'constancia_fecha: fecha válida AAAA-MM-DD' USING ERRCODE = '22023';
    END;
  END IF;
  SELECT * INTO v_nuevo FROM jsonb_populate_record(NULL::public.datos_fiscales_participante, v_json);
  v_error := privado.error_datos_fiscales(v_nuevo.tipo_persona,v_nuevo.rfc,v_nuevo.curp,
    v_nuevo.regimen_fiscal,v_nuevo.codigo_postal_fiscal,v_nuevo.clabe,v_nuevo.correo_facturacion);
  IF v_error IS NOT NULL THEN RAISE EXCEPTION '%', v_error USING ERRCODE = '22023'; END IF;
  SELECT coalesce(array_agg(k ORDER BY k),ARRAY[]::text[]) INTO v_cambios FROM jsonb_object_keys(p_datos) k
    WHERE (to_jsonb(v_anterior)->k) IS DISTINCT FROM (to_jsonb(v_nuevo)->k);
  IF v_anterior.rfc IS DISTINCT FROM v_nuevo.rfc OR v_anterior.curp IS DISTINCT FROM v_nuevo.curp
      OR v_anterior.clabe IS DISTINCT FROM v_nuevo.clabe OR v_anterior.tipo_persona IS DISTINCT FROM v_nuevo.tipo_persona THEN
    v_nuevo.verificado_por := NULL; v_nuevo.verificado_en := NULL;
  END IF;
  INSERT INTO public.datos_fiscales_participante AS d (refaccionaria_id,tipo_persona,nombre_razon_social,
    rfc,curp,regimen_fiscal,codigo_postal_fiscal,domicilio_fiscal,institucion_financiera,clabe,
    correo_facturacion,constancia_fecha,verificado_por,verificado_en,actualizado_por,actualizado_en)
  VALUES (p_refaccionaria_id,v_nuevo.tipo_persona,v_nuevo.nombre_razon_social,v_nuevo.rfc,v_nuevo.curp,
    v_nuevo.regimen_fiscal,v_nuevo.codigo_postal_fiscal,v_nuevo.domicilio_fiscal,v_nuevo.institucion_financiera,
    v_nuevo.clabe,v_nuevo.correo_facturacion,v_nuevo.constancia_fecha,v_nuevo.verificado_por,
    v_nuevo.verificado_en,auth.uid(),now())
  ON CONFLICT (refaccionaria_id) DO UPDATE SET tipo_persona = EXCLUDED.tipo_persona,
    nombre_razon_social = EXCLUDED.nombre_razon_social,rfc = EXCLUDED.rfc,curp = EXCLUDED.curp,
    regimen_fiscal = EXCLUDED.regimen_fiscal,codigo_postal_fiscal = EXCLUDED.codigo_postal_fiscal,
    domicilio_fiscal = EXCLUDED.domicilio_fiscal,institucion_financiera = EXCLUDED.institucion_financiera,
    clabe = EXCLUDED.clabe,correo_facturacion = EXCLUDED.correo_facturacion,constancia_fecha = EXCLUDED.constancia_fecha,
    verificado_por = EXCLUDED.verificado_por,verificado_en = EXCLUDED.verificado_en,
    actualizado_por = EXCLUDED.actualizado_por,actualizado_en = EXCLUDED.actualizado_en RETURNING id INTO v_nuevo.id;
  INSERT INTO public.auditoria_administrativa(actor_id,accion,refaccionaria_id,detalle)
    VALUES (auth.uid(),'guardar_datos_fiscales',p_refaccionaria_id,jsonb_build_object(
      'datos_fiscales_id',v_nuevo.id,'campos_cambiados',v_cambios,
      'clabe',CASE WHEN 'clabe' = ANY(v_cambios) AND v_nuevo.clabe IS NOT NULL
        THEN '**************' || right(v_nuevo.clabe,4) END));
  RETURN v_nuevo.id;
END;
$$;
CREATE FUNCTION public.negocio_ver_datos_fiscales(p_refaccionaria_id bigint)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_datos jsonb;
BEGIN
  IF NOT (coalesce(privado.es_superadmin(),false) OR
      coalesce(privado.administra_refaccionaria(p_refaccionaria_id),false)) THEN
    RAISE EXCEPTION 'Solo el administrador del negocio o superadmin' USING ERRCODE = '42501'; END IF;
  SELECT to_jsonb(d) || jsonb_build_object('curp', CASE WHEN d.curp IS NOT NULL THEN repeat('*',14) || right(d.curp,4) END,
    'clabe',CASE WHEN d.clabe IS NOT NULL THEN repeat('*',14) || right(d.clabe,4) END)
    INTO v_datos FROM public.datos_fiscales_participante d WHERE d.refaccionaria_id = p_refaccionaria_id;
  RETURN v_datos;
END;
$$;
CREATE FUNCTION public.admin_verificar_datos_fiscales(p_id bigint)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_datos public.datos_fiscales_participante;
BEGIN
  IF NOT coalesce(privado.es_superadmin(),false) THEN RAISE EXCEPTION 'Solo el superadmin' USING ERRCODE = '42501'; END IF;
  SELECT * INTO v_datos FROM public.datos_fiscales_participante WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Datos fiscales inexistentes' USING ERRCODE = '22023'; END IF;
  IF cardinality(privado.fiscales_faltantes(to_jsonb(v_datos))) > 0 THEN
    RAISE EXCEPTION 'Datos fiscales incompletos: %', privado.fiscales_faltantes(to_jsonb(v_datos)) USING ERRCODE = '22023'; END IF;
  UPDATE public.datos_fiscales_participante SET verificado_por = auth.uid(),verificado_en = now() WHERE id = p_id;
  INSERT INTO public.auditoria_administrativa(actor_id,accion,refaccionaria_id,detalle)
    VALUES (auth.uid(),'verificar_datos_fiscales',v_datos.refaccionaria_id,jsonb_build_object('datos_fiscales_id',p_id));
END;
$$;

-- El checkout no expone una función/constante SQL de tasa en los archivos de
-- referencia. Esta configuración DEBE coincidir con TASA_IVA = 0.16 de logistics-core.js
-- y con checkout_calcular del servidor. Nunca sobrescribir configuración existente.
INSERT INTO public.configuracion_publica(clave,valor) VALUES ('tasa_iva','0.16') ON CONFLICT (clave) DO NOTHING;
CREATE FUNCTION privado.tasa_iva_operacion()
RETURNS numeric LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_texto text; v_tasa numeric;
BEGIN
  SELECT valor #>> '{}' INTO v_texto FROM public.configuracion_publica WHERE clave = 'tasa_iva';
  IF v_texto IS NULL OR v_texto !~ '^(0([.][0-9]+)?|1([.]0+)?)$' THEN
    RAISE EXCEPTION 'tasa_iva: configuración inválida (0..1)' USING ERRCODE = '22023'; END IF;
  v_tasa := v_texto::numeric;
  RETURN v_tasa;
END;
$$;
ALTER TABLE public.comisiones_ledger ADD COLUMN fecha_operacion timestamptz,
  ADD COLUMN importe_operacion_neto numeric, ADD COLUMN iva_operacion numeric, ADD COLUMN total_operacion numeric;
-- Redondeo en centavos: primero neto a centavos, después IVA a centavos.
CREATE OR REPLACE FUNCTION privado.devengar_comision_suborden(p_sub_orden_id bigint)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.sub_ordenes_envio WHERE id = p_sub_orden_id
      AND tipo_suborden = 'refacciones' AND estado = 'Entregada') THEN
    RAISE EXCEPTION 'La sub-orden debe estar entregada' USING ERRCODE = '22023'; END IF;
  INSERT INTO public.comisiones_ledger
    (linea,sub_orden_id,pedido_id,refaccionaria_id,establecimiento_id,base_calculo,regla_id,tasa,importe,estado,
     fecha_operacion,importe_operacion_neto,iva_operacion,total_operacion)
  SELECT 'refacciones',s.id,s.pedido_id,s.refaccionaria_id,s.establecimiento_id,c.base_calculo,c.regla_id,c.tasa,c.importe,
    CASE WHEN c.regla_id IS NULL THEN 'sin_tarifa' ELSE 'devengada' END,s.entregada_en,
    round(c.base_calculo * 100) / 100, round(round(c.base_calculo * 100) * privado.tasa_iva_operacion()) / 100,
    (round(c.base_calculo * 100) + round(round(c.base_calculo * 100) * privado.tasa_iva_operacion())) / 100
  FROM public.sub_ordenes_envio s CROSS JOIN privado.calcular_comision_suborden(s.id) c
  WHERE s.id = p_sub_orden_id ON CONFLICT (sub_orden_id) DO NOTHING;
END;
$$;
-- Backfill: fecha de la suborden y base histórica del ledger; no recalcular reglas
-- actuales ni revalorizar ventas con precios actuales. La tasa histórica no estaba
-- almacenada: se usa la configuración vigente al migrar (limitación del backfill).
UPDATE public.comisiones_ledger l SET fecha_operacion = s.entregada_en,
  importe_operacion_neto = round(l.base_calculo * 100) / 100,
  iva_operacion = round(round(l.base_calculo * 100) * privado.tasa_iva_operacion()) / 100,
  total_operacion = (round(l.base_calculo * 100) + round(round(l.base_calculo * 100) * privado.tasa_iva_operacion())) / 100
FROM public.sub_ordenes_envio s WHERE s.id = l.sub_orden_id;
CREATE INDEX comisiones_fecha_operacion_idx ON public.comisiones_ledger(fecha_operacion);

CREATE TABLE public.comisiones_pagos_reportados (
  id bigserial PRIMARY KEY,
  refaccionaria_id bigint REFERENCES public.refaccionarias(id),
  establecimiento_id bigint REFERENCES public.establecimientos_servicio(id),
  importe numeric NOT NULL CHECK (importe > 0 AND importe::text NOT IN ('NaN','Infinity','-Infinity')),
  fecha_pago date NOT NULL, referencia text, reportado_por uuid REFERENCES auth.users(id),
  reportado_en timestamptz NOT NULL DEFAULT now(),
  estado text NOT NULL DEFAULT 'reportado' CHECK (estado IN ('reportado','conciliado','rechazado')),
  conciliado_por uuid REFERENCES auth.users(id), conciliado_en timestamptz, notas text,
  CHECK ((refaccionaria_id IS NOT NULL)::integer + (establecimiento_id IS NOT NULL)::integer = 1)
);
CREATE TABLE public.comisiones_pagos_aplicaciones (
  pago_id bigint NOT NULL REFERENCES public.comisiones_pagos_reportados(id),
  ledger_id bigint NOT NULL REFERENCES public.comisiones_ledger(id),
  importe numeric NOT NULL CHECK (importe > 0 AND importe::text NOT IN ('NaN','Infinity','-Infinity')),
  PRIMARY KEY (pago_id,ledger_id)
);
CREATE INDEX pagos_negocio_idx ON public.comisiones_pagos_reportados(refaccionaria_id,establecimiento_id);
CREATE INDEX aplicaciones_ledger_idx ON public.comisiones_pagos_aplicaciones(ledger_id);
ALTER TABLE public.comisiones_pagos_reportados ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.comisiones_pagos_aplicaciones ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.comisiones_pagos_reportados,public.comisiones_pagos_aplicaciones FROM PUBLIC,anon,authenticated;
REVOKE ALL ON SEQUENCE public.comisiones_pagos_reportados_id_seq FROM PUBLIC,anon,authenticated;
GRANT SELECT ON public.comisiones_pagos_reportados,public.comisiones_pagos_aplicaciones TO authenticated;
CREATE POLICY pagos_lectura ON public.comisiones_pagos_reportados FOR SELECT TO authenticated
  USING (privado.es_superadmin() OR privado.administra_refaccionaria(refaccionaria_id));
CREATE POLICY aplicaciones_lectura ON public.comisiones_pagos_aplicaciones FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.comisiones_pagos_reportados p WHERE p.id = pago_id));
-- TODO SRV-1: lectura por administradores de establecimientos. DML solo vía RPC.
CREATE FUNCTION public.negocio_reportar_pago_comision(p_refaccionaria_id bigint,p_importe numeric,p_fecha date,p_referencia text)
RETURNS bigint LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_id bigint;
BEGIN
  IF NOT (coalesce(privado.es_superadmin(),false) OR
      coalesce(privado.administra_refaccionaria(p_refaccionaria_id),false)) THEN
    RAISE EXCEPTION 'Solo el administrador del negocio o superadmin' USING ERRCODE = '42501'; END IF;
  IF p_importe IS NULL OR p_importe <= 0 OR p_importe::text IN ('NaN','Infinity','-Infinity')
      OR p_fecha IS NULL OR NOT isfinite(p_fecha) THEN
    RAISE EXCEPTION 'importe positivo finito y fecha_pago válida requeridos' USING ERRCODE = '22023'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.refaccionarias WHERE id = p_refaccionaria_id) THEN
    RAISE EXCEPTION 'refaccionaria_id: negocio inexistente' USING ERRCODE = '22023'; END IF;
  INSERT INTO public.comisiones_pagos_reportados(refaccionaria_id,importe,fecha_pago,referencia,reportado_por)
    VALUES (p_refaccionaria_id,p_importe,p_fecha,p_referencia,auth.uid()) RETURNING id INTO v_id;
  INSERT INTO public.auditoria_administrativa(actor_id,accion,refaccionaria_id,detalle)
    VALUES (auth.uid(),'reportar_pago_comision',p_refaccionaria_id,jsonb_build_object('pago_id',v_id,'importe',p_importe));
  RETURN v_id;
END;
$$;
CREATE FUNCTION public.admin_conciliar_pago(p_pago_id bigint,p_aplicaciones jsonb)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_pago public.comisiones_pagos_reportados; v_item jsonb; v_ledger public.comisiones_ledger;
  v_id bigint; v_importe numeric; v_suma numeric := 0; v_saldo numeric; v_ids bigint[] := ARRAY[]::bigint[];
BEGIN
  IF NOT coalesce(privado.es_superadmin(),false) THEN RAISE EXCEPTION 'Solo el superadmin' USING ERRCODE = '42501'; END IF;
  SELECT * INTO v_pago FROM public.comisiones_pagos_reportados WHERE id = p_pago_id FOR UPDATE;
  IF NOT FOUND OR v_pago.estado <> 'reportado' THEN
    RAISE EXCEPTION 'El pago debe existir y estar reportado' USING ERRCODE = '22023'; END IF;
  IF jsonb_typeof(p_aplicaciones) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'aplicaciones: arreglo requerido' USING ERRCODE = '22023'; END IF;
  IF jsonb_array_length(p_aplicaciones) = 0 THEN
    RAISE EXCEPTION 'aplicaciones: arreglo vacío' USING ERRCODE = '22023'; END IF;
  FOR v_item IN SELECT value FROM jsonb_array_elements(p_aplicaciones) LOOP
    IF jsonb_typeof(v_item) IS DISTINCT FROM 'object' OR coalesce(v_item->>'ledger_id','') !~ '^[0-9]+$'
        OR jsonb_typeof(v_item->'importe') IS DISTINCT FROM 'number' THEN
      RAISE EXCEPTION 'aplicaciones: ledger_id entero e importe numérico requeridos' USING ERRCODE = '22023'; END IF;
    BEGIN v_id := (v_item->>'ledger_id')::bigint; v_importe := (v_item->>'importe')::numeric;
    EXCEPTION WHEN numeric_value_out_of_range OR invalid_text_representation THEN
      RAISE EXCEPTION 'aplicaciones: identificador o importe fuera de rango' USING ERRCODE = '22023'; END;
    IF v_id = ANY(v_ids) OR v_importe <= 0 OR v_importe::text IN ('NaN','Infinity','-Infinity') THEN
      RAISE EXCEPTION 'aplicaciones: comisión duplicada o importe no positivo finito' USING ERRCODE = '22023'; END IF;
    v_ids := array_append(v_ids,v_id); v_suma := v_suma + v_importe;
  END LOOP;
  IF v_suma > v_pago.importe THEN RAISE EXCEPTION 'La suma aplicada supera el pago' USING ERRCODE = '22023'; END IF;
  -- Orden global de bloqueo: evita sobreaplicación entre pagos concurrentes y
  -- comparte el bloqueo de ledger con admin_ajustar_comision/transiciones.
  PERFORM id FROM public.comisiones_ledger WHERE id = ANY(v_ids) ORDER BY id FOR UPDATE;
  FOR v_item IN SELECT value FROM jsonb_array_elements(p_aplicaciones) LOOP
    v_id := (v_item->>'ledger_id')::bigint; v_importe := (v_item->>'importe')::numeric;
    SELECT * INTO v_ledger FROM public.comisiones_ledger WHERE id = v_id;
    IF NOT FOUND OR v_ledger.refaccionaria_id IS DISTINCT FROM v_pago.refaccionaria_id
        OR v_ledger.establecimiento_id IS DISTINCT FROM v_pago.establecimiento_id
        OR v_ledger.estado NOT IN ('devengada','facturada') OR v_ledger.importe IS NULL THEN
      RAISE EXCEPTION 'Comisión inexistente, de otro negocio o sin saldo conciliable' USING ERRCODE = '22023'; END IF;
    SELECT v_ledger.importe + coalesce((SELECT sum(importe) FROM public.comisiones_ajustes WHERE ledger_id = v_id),0)
      - coalesce((SELECT sum(a.importe) FROM public.comisiones_pagos_aplicaciones a
          JOIN public.comisiones_pagos_reportados p ON p.id = a.pago_id
          WHERE a.ledger_id = v_id AND p.estado = 'conciliado'),0) INTO v_saldo;
    IF v_importe > v_saldo THEN RAISE EXCEPTION 'La aplicación supera el saldo de la comisión' USING ERRCODE = '22023'; END IF;
    INSERT INTO public.comisiones_pagos_aplicaciones(pago_id,ledger_id,importe) VALUES (p_pago_id,v_id,v_importe);
    IF v_importe = v_saldo AND v_ledger.estado = 'facturada' THEN
      PERFORM public.admin_cambiar_estado_comision(v_id,'liquidada'); END IF;
  END LOOP;
  -- Una conciliación final por pago; un remanente no aplicado queda visible como
  -- importe menos aplicaciones. Una conciliación parcial de comisión usa otro pago.
  UPDATE public.comisiones_pagos_reportados SET estado = 'conciliado',conciliado_por = auth.uid(),conciliado_en = now()
    WHERE id = p_pago_id;
  INSERT INTO public.auditoria_administrativa(actor_id,accion,refaccionaria_id,detalle)
    VALUES (auth.uid(),'conciliar_pago',v_pago.refaccionaria_id,jsonb_build_object('pago_id',p_pago_id,'aplicaciones',p_aplicaciones));
END;
$$;
CREATE FUNCTION public.admin_rechazar_pago(p_pago_id bigint,p_motivo text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_pago public.comisiones_pagos_reportados;
BEGIN
  IF NOT coalesce(privado.es_superadmin(),false) THEN RAISE EXCEPTION 'Solo el superadmin' USING ERRCODE = '42501'; END IF;
  SELECT * INTO v_pago FROM public.comisiones_pagos_reportados WHERE id = p_pago_id FOR UPDATE;
  IF NOT FOUND OR v_pago.estado <> 'reportado' OR nullif(btrim(p_motivo),'') IS NULL THEN
    RAISE EXCEPTION 'Pago reportado y motivo no vacío requeridos' USING ERRCODE = '22023'; END IF;
  UPDATE public.comisiones_pagos_reportados SET estado = 'rechazado',notas = p_motivo WHERE id = p_pago_id;
  INSERT INTO public.auditoria_administrativa(actor_id,accion,refaccionaria_id,detalle)
    VALUES (auth.uid(),'rechazar_pago',v_pago.refaccionaria_id,jsonb_build_object('pago_id',p_pago_id,'motivo',p_motivo));
END;
$$;

CREATE FUNCTION public.admin_reporte_operaciones_mes(p_anio int,p_mes int)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_inicio timestamptz; v_fin timestamptz; v_zona text; v_resultado jsonb;
BEGIN
  IF NOT coalesce(privado.es_superadmin(),false) THEN RAISE EXCEPTION 'Solo el superadmin' USING ERRCODE = '42501'; END IF;
  IF p_anio IS NULL OR p_anio NOT BETWEEN 1 AND 9998 OR p_mes IS NULL OR p_mes NOT BETWEEN 1 AND 12 THEN
    RAISE EXCEPTION 'anio/mes inválidos' USING ERRCODE = '22023'; END IF;
  v_zona := privado.config_texto('zona_horaria','America/Monterrey');
  v_inicio := make_date(p_anio,p_mes,1)::timestamp AT TIME ZONE v_zona;
  v_fin := (make_date(p_anio,p_mes,1)::timestamp + interval '1 month') AT TIME ZONE v_zona;
  -- Entregas históricas sin ledger también cuentan: se suman sus partidas,
  -- sin envío, con la tasa configurada. Donde existe instantánea manda el ledger.
  -- Esa reconstrucción comparte la limitación histórica de tasa del backfill.
  WITH negocios AS (
    SELECT id AS refaccionaria_id,NULL::bigint AS establecimiento_id FROM public.refaccionarias
    UNION ALL SELECT NULL::bigint,id FROM public.establecimientos_servicio
  ), operaciones AS (
    SELECT s.refaccionaria_id,s.establecimiento_id,
      coalesce(l.importe_operacion_neto,round(b.base * 100) / 100) AS neto,
      coalesce(l.iva_operacion,round(round(b.base * 100) * privado.tasa_iva_operacion()) / 100) AS iva,
      coalesce(l.total_operacion,(round(b.base * 100) + round(round(b.base * 100) * privado.tasa_iva_operacion())) / 100) AS total,
      CASE WHEN l.estado IN ('devengada','facturada','liquidada') THEN coalesce(l.importe,0) ELSE 0 END AS comision
    FROM public.sub_ordenes_envio s LEFT JOIN public.comisiones_ledger l ON l.sub_orden_id = s.id
    CROSS JOIN LATERAL (SELECT coalesce(sum(i.subtotal),0) AS base FROM public.pedido_items i WHERE i.sub_orden_id = s.id) b
    WHERE s.estado = 'Entregada' AND s.entregada_en >= v_inicio AND s.entregada_en < v_fin
  ), resumen AS (
    SELECT refaccionaria_id,establecimiento_id,count(*) AS numero_operaciones,
      sum(neto) AS neto,sum(iva) AS iva,sum(total) AS total,sum(comision) AS comisiones_devengadas
    FROM operaciones GROUP BY refaccionaria_id,establecimiento_id
  ), filas AS (
    SELECT n.refaccionaria_id,n.establecimiento_id,to_jsonb(d) - 'actualizado_por' AS datos_fiscales,
      privado.fiscales_faltantes(to_jsonb(d)) AS campos_faltantes,
      coalesce(r.numero_operaciones,0) AS numero_operaciones,coalesce(r.neto,0) AS neto,
      coalesce(r.iva,0) AS iva,coalesce(r.total,0) AS total,coalesce(r.comisiones_devengadas,0) AS comisiones_devengadas
    FROM negocios n LEFT JOIN public.datos_fiscales_participante d
      ON (n.refaccionaria_id IS NOT NULL AND d.refaccionaria_id = n.refaccionaria_id)
      OR (n.establecimiento_id IS NOT NULL AND d.establecimiento_id = n.establecimiento_id)
    LEFT JOIN resumen r ON r.refaccionaria_id IS NOT DISTINCT FROM n.refaccionaria_id
      AND r.establecimiento_id IS NOT DISTINCT FROM n.establecimiento_id
  ) SELECT jsonb_build_object('anio',p_anio,'mes',p_mes,'zona_horaria',v_zona,
    'aviso','Insumo para revisión profesional pendiente de aplicación a AutoTech; no es una declaración',
    'negocios',coalesce(jsonb_agg(to_jsonb(f) ORDER BY refaccionaria_id,establecimiento_id),'[]'::jsonb),
    'negocios_incompletos',coalesce(jsonb_agg(jsonb_build_object('refaccionaria_id',refaccionaria_id,
      'establecimiento_id',establecimiento_id,'campos_faltantes',campos_faltantes)
      ORDER BY refaccionaria_id,establecimiento_id) FILTER (WHERE cardinality(campos_faltantes) > 0),'[]'::jsonb))
    INTO v_resultado FROM filas f;
  -- No copiar el reporte ni identificadores fiscales sensibles a auditoría.
  INSERT INTO public.auditoria_administrativa(actor_id,accion,detalle)
    VALUES (auth.uid(),'reporte_operaciones',jsonb_build_object('anio',p_anio,'mes',p_mes,'zona_horaria',v_zona));
  RETURN v_resultado;
END;
$$;
REVOKE ALL ON FUNCTION privado.clabe_valida(text),privado.error_datos_fiscales(text,text,text,text,text,text,text),
  privado.fiscales_faltantes(jsonb),privado.tasa_iva_operacion(),privado.devengar_comision_suborden(bigint)
  FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION public.negocio_guardar_datos_fiscales(bigint,jsonb),public.negocio_ver_datos_fiscales(bigint),
  public.admin_verificar_datos_fiscales(bigint),public.negocio_reportar_pago_comision(bigint,numeric,date,text),
  public.admin_conciliar_pago(bigint,jsonb),public.admin_rechazar_pago(bigint,text),public.admin_reporte_operaciones_mes(int,int)
  FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.negocio_guardar_datos_fiscales(bigint,jsonb),public.negocio_ver_datos_fiscales(bigint),
  public.admin_verificar_datos_fiscales(bigint),public.negocio_reportar_pago_comision(bigint,numeric,date,text),
  public.admin_conciliar_pago(bigint,jsonb),public.admin_rechazar_pago(bigint,text),public.admin_reporte_operaciones_mes(int,int)
  TO authenticated;
COMMIT;

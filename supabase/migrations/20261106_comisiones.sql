-- COM-1: devengo contable; no representa cobro ni pago. Sin tasas sembradas.
BEGIN;
CREATE TABLE public.comisiones_reglas (
  id bigserial PRIMARY KEY,
  linea text NOT NULL CHECK (linea IN ('refacciones','servicios')),
  alcance text NOT NULL CHECK (alcance IN ('global','categoria','negocio','convenio')),
  categoria_id integer REFERENCES public.categorias(id),
  refaccionaria_id bigint REFERENCES public.refaccionarias(id),
  establecimiento_id bigint REFERENCES public.establecimientos_servicio(id),
  tasa numeric(6,5) NOT NULL CHECK (tasa >= 0 AND tasa <= 1),
  vigente_desde timestamptz NOT NULL DEFAULT now(), vigente_hasta timestamptz,
  activa boolean NOT NULL DEFAULT true, notas text,
  creada_en timestamptz NOT NULL DEFAULT now(), creada_por uuid REFERENCES auth.users(id),
  CHECK (vigente_hasta IS NULL OR vigente_hasta > vigente_desde),
  CHECK ((alcance = 'global' AND categoria_id IS NULL AND refaccionaria_id IS NULL AND establecimiento_id IS NULL)
    OR (alcance = 'categoria' AND categoria_id IS NOT NULL AND refaccionaria_id IS NULL AND establecimiento_id IS NULL)
    OR (alcance IN ('negocio','convenio') AND categoria_id IS NULL
      AND ((refaccionaria_id IS NOT NULL)::int + (establecimiento_id IS NOT NULL)::int) = 1))
);
CREATE TABLE public.comisiones_ledger (
  id bigserial PRIMARY KEY,
  linea text NOT NULL CHECK (linea IN ('refacciones','servicios')),
  sub_orden_id bigint UNIQUE REFERENCES public.sub_ordenes_envio(id),
  pedido_id bigint REFERENCES public.pedidos(id), refaccionaria_id bigint REFERENCES public.refaccionarias(id),
  establecimiento_id bigint REFERENCES public.establecimientos_servicio(id),
  base_calculo numeric NOT NULL, regla_id bigint REFERENCES public.comisiones_reglas(id),
  tasa numeric(6,5) CHECK (tasa >= 0 AND tasa <= 1), importe numeric,
  estado text NOT NULL CHECK (estado IN ('sin_tarifa','devengada','anulada','facturada','liquidada')),
  devengada_en timestamptz NOT NULL DEFAULT now(), actualizada_en timestamptz NOT NULL DEFAULT now(), notas text
);
CREATE TABLE public.comisiones_ajustes (
  id bigserial PRIMARY KEY, ledger_id bigint NOT NULL REFERENCES public.comisiones_ledger(id),
  importe numeric NOT NULL, motivo text NOT NULL CHECK (btrim(motivo) <> ''),
  actor_id uuid REFERENCES auth.users(id), creado_en timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.comisiones_reglas ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.comisiones_ledger ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.comisiones_ajustes ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.comisiones_reglas, public.comisiones_ledger, public.comisiones_ajustes FROM PUBLIC, anon, authenticated;
REVOKE ALL ON SEQUENCE public.comisiones_reglas_id_seq, public.comisiones_ledger_id_seq,
  public.comisiones_ajustes_id_seq FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.comisiones_reglas, public.comisiones_ledger, public.comisiones_ajustes TO authenticated;
CREATE POLICY reglas_lectura ON public.comisiones_reglas FOR SELECT TO authenticated USING (privado.es_superadmin());
CREATE POLICY ledger_lectura ON public.comisiones_ledger FOR SELECT TO authenticated
  USING (privado.es_superadmin() OR privado.administra_refaccionaria(refaccionaria_id));
CREATE POLICY ajustes_lectura ON public.comisiones_ajustes FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.comisiones_ledger l WHERE l.id = ledger_id));

-- Vigencia [desde, hasta). Empates del mismo alcance: fecha más reciente y luego id mayor.
CREATE FUNCTION privado.calcular_comision_suborden(p_sub_orden_id bigint)
RETURNS TABLE(base_calculo numeric, regla_id bigint, tasa numeric, importe numeric)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  WITH base AS (
    SELECT coalesce(sum(i.subtotal), 0) AS monto,
      CASE WHEN count(*) = count(p.categoria_id) AND count(DISTINCT p.categoria_id) = 1
        THEN min(p.categoria_id) END AS categoria
    FROM public.pedido_items i LEFT JOIN public.productos p ON p.id = i.producto_id
    WHERE i.sub_orden_id = p_sub_orden_id AND i.tipo_item = 'refaccion'
  )
  SELECT b.monto, r.id, r.tasa, round(b.monto * r.tasa, 2)
  FROM base b JOIN public.sub_ordenes_envio s ON s.id = p_sub_orden_id AND s.tipo_suborden = 'refacciones'
  LEFT JOIN LATERAL (
    SELECT r.* FROM public.comisiones_reglas r
    WHERE r.linea = 'refacciones' AND r.activa AND r.vigente_desde <= now()
      AND (r.vigente_hasta IS NULL OR now() < r.vigente_hasta)
      AND (r.alcance = 'global' OR (r.alcance = 'categoria' AND r.categoria_id = b.categoria)
        OR (r.alcance IN ('negocio','convenio') AND
          (r.refaccionaria_id = s.refaccionaria_id OR r.establecimiento_id = s.establecimiento_id)))
    ORDER BY CASE r.alcance WHEN 'convenio' THEN 4 WHEN 'negocio' THEN 3 WHEN 'categoria' THEN 2 ELSE 1 END DESC,
      r.vigente_desde DESC, r.id DESC LIMIT 1
  ) r ON true;
$$;
CREATE FUNCTION privado.devengar_comision_suborden(p_sub_orden_id bigint)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.sub_ordenes_envio WHERE id = p_sub_orden_id
      AND tipo_suborden = 'refacciones' AND estado = 'Entregada') THEN
    RAISE EXCEPTION 'La sub-orden debe estar entregada' USING ERRCODE = '22023';
  END IF;
  INSERT INTO public.comisiones_ledger
    (linea, sub_orden_id, pedido_id, refaccionaria_id, establecimiento_id, base_calculo, regla_id, tasa, importe, estado)
  SELECT 'refacciones', s.id, s.pedido_id, s.refaccionaria_id, s.establecimiento_id,
    c.base_calculo, c.regla_id, c.tasa, c.importe, CASE WHEN c.regla_id IS NULL THEN 'sin_tarifa' ELSE 'devengada' END
  FROM public.sub_ordenes_envio s CROSS JOIN privado.calcular_comision_suborden(s.id) c
  WHERE s.id = p_sub_orden_id ON CONFLICT (sub_orden_id) DO NOTHING;
END;
$$;
REVOKE ALL ON FUNCTION privado.calcular_comision_suborden(bigint), privado.devengar_comision_suborden(bigint)
  FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.admin_crear_regla_comision(p_linea text, p_alcance text, p_tasa numeric,
  p_categoria_id integer DEFAULT NULL, p_refaccionaria_id bigint DEFAULT NULL, p_establecimiento_id bigint DEFAULT NULL,
  p_vigente_desde timestamptz DEFAULT now(), p_vigente_hasta timestamptz DEFAULT NULL, p_notas text DEFAULT NULL)
RETURNS bigint LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_id bigint;
BEGIN
  IF NOT privado.es_superadmin() THEN RAISE EXCEPTION 'Solo el superadmin' USING ERRCODE = '42501'; END IF;
  IF p_tasa IS NULL OR p_tasa < 0 OR p_tasa > 1 OR p_tasa::text IN ('NaN','Infinity','-Infinity') THEN
    RAISE EXCEPTION 'La tasa debe estar entre cero y uno' USING ERRCODE = '22023';
  END IF;
  BEGIN
    INSERT INTO public.comisiones_reglas (linea, alcance, tasa, categoria_id, refaccionaria_id, establecimiento_id,
      vigente_desde, vigente_hasta, notas, creada_por)
    VALUES (p_linea, p_alcance, p_tasa, p_categoria_id, p_refaccionaria_id, p_establecimiento_id,
      p_vigente_desde, p_vigente_hasta, p_notas, auth.uid()) RETURNING id INTO v_id;
  EXCEPTION WHEN check_violation OR not_null_violation OR foreign_key_violation OR numeric_value_out_of_range THEN
    RAISE EXCEPTION 'Datos de regla de comisión inválidos' USING ERRCODE = '22023';
  END;
  INSERT INTO public.auditoria_administrativa (actor_id, accion, refaccionaria_id, detalle)
    SELECT auth.uid(), 'crear_regla_comision', p_refaccionaria_id, to_jsonb(r) FROM public.comisiones_reglas r WHERE id = v_id;
  RETURN v_id;
END;
$$;
CREATE FUNCTION public.admin_desactivar_regla_comision(p_id bigint)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NOT privado.es_superadmin() THEN RAISE EXCEPTION 'Solo el superadmin' USING ERRCODE = '42501'; END IF;
  UPDATE public.comisiones_reglas SET activa = false WHERE id = p_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'La regla no existe' USING ERRCODE = '22023'; END IF;
  INSERT INTO public.auditoria_administrativa (actor_id, accion, detalle)
    VALUES (auth.uid(), 'desactivar_regla_comision', jsonb_build_object('regla_id', p_id));
END;
$$;
-- Los ajustes son asientos adicionales: nunca alteran tasa, importe base ni estado del ledger.
CREATE FUNCTION public.admin_ajustar_comision(p_ledger_id bigint, p_importe numeric, p_motivo text)
RETURNS bigint LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_id bigint;
BEGIN
  IF NOT privado.es_superadmin() THEN RAISE EXCEPTION 'Solo el superadmin' USING ERRCODE = '42501'; END IF;
  PERFORM 1 FROM public.comisiones_ledger WHERE id = p_ledger_id FOR UPDATE;
  IF NOT FOUND OR p_importe IS NULL OR p_importe::text IN ('NaN','Infinity','-Infinity')
      OR nullif(btrim(p_motivo), '') IS NULL THEN
    RAISE EXCEPTION 'Comisión, importe o motivo inválidos' USING ERRCODE = '22023';
  END IF;
  INSERT INTO public.comisiones_ajustes (ledger_id, importe, motivo, actor_id)
    VALUES (p_ledger_id, p_importe, p_motivo, auth.uid()) RETURNING id INTO v_id;
  UPDATE public.comisiones_ledger SET actualizada_en = now() WHERE id = p_ledger_id;
  INSERT INTO public.auditoria_administrativa (actor_id, accion, detalle)
    VALUES (auth.uid(), 'ajustar_comision', jsonb_build_object('ledger_id', p_ledger_id, 'ajuste_id', v_id,
      'importe', p_importe, 'motivo', p_motivo));
  RETURN v_id;
END;
$$;
CREATE FUNCTION public.admin_cambiar_estado_comision(p_ledger_id bigint, p_estado text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_anterior text;
BEGIN
  IF NOT privado.es_superadmin() THEN RAISE EXCEPTION 'Solo el superadmin' USING ERRCODE = '42501'; END IF;
  SELECT estado INTO v_anterior FROM public.comisiones_ledger WHERE id = p_ledger_id FOR UPDATE;
  IF NOT FOUND OR p_estado IS NULL OR NOT (
    (v_anterior = 'devengada' AND p_estado IN ('facturada','anulada'))
    OR (v_anterior = 'facturada' AND p_estado = 'liquidada')
    OR (v_anterior = 'sin_tarifa' AND p_estado = 'anulada')) THEN
    RAISE EXCEPTION 'Transición de comisión inválida' USING ERRCODE = '22023';
  END IF;
  UPDATE public.comisiones_ledger SET estado = p_estado, actualizada_en = now() WHERE id = p_ledger_id;
  INSERT INTO public.auditoria_administrativa (actor_id, accion, detalle)
    VALUES (auth.uid(), 'cambiar_estado_comision', jsonb_build_object('ledger_id', p_ledger_id,
      'estado_anterior', v_anterior, 'estado_nuevo', p_estado));
END;
$$;
CREATE FUNCTION public.admin_recalcular_comision(p_ledger_id bigint)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_ledger public.comisiones_ledger; v_calc record;
BEGIN
  IF NOT privado.es_superadmin() THEN RAISE EXCEPTION 'Solo el superadmin' USING ERRCODE = '42501'; END IF;
  SELECT * INTO v_ledger FROM public.comisiones_ledger WHERE id = p_ledger_id FOR UPDATE;
  IF NOT FOUND OR v_ledger.estado <> 'sin_tarifa' THEN
    RAISE EXCEPTION 'Solo se recalculan comisiones sin tarifa' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO v_calc FROM privado.calcular_comision_suborden(v_ledger.sub_orden_id);
  IF NOT FOUND THEN RAISE EXCEPTION 'Sub-orden de refacciones inexistente' USING ERRCODE = '22023'; END IF;
  UPDATE public.comisiones_ledger SET base_calculo = v_calc.base_calculo, regla_id = v_calc.regla_id,
    tasa = v_calc.tasa, importe = v_calc.importe,
    estado = CASE WHEN v_calc.regla_id IS NULL THEN 'sin_tarifa' ELSE 'devengada' END, actualizada_en = now()
    WHERE id = p_ledger_id;
  INSERT INTO public.auditoria_administrativa (actor_id, accion, detalle)
    VALUES (auth.uid(), 'recalcular_comision', jsonb_build_object('ledger_id', p_ledger_id,
      'anterior', to_jsonb(v_ledger), 'calculo', to_jsonb(v_calc)));
END;
$$;
REVOKE ALL ON FUNCTION public.admin_crear_regla_comision(text,text,numeric,integer,bigint,bigint,timestamptz,timestamptz,text),
  public.admin_desactivar_regla_comision(bigint), public.admin_ajustar_comision(bigint,numeric,text),
  public.admin_cambiar_estado_comision(bigint,text), public.admin_recalcular_comision(bigint) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_crear_regla_comision(text,text,numeric,integer,bigint,bigint,timestamptz,timestamptz,text),
  public.admin_desactivar_regla_comision(bigint), public.admin_ajustar_comision(bigint,numeric,text),
  public.admin_cambiar_estado_comision(bigint,text), public.admin_recalcular_comision(bigint) TO authenticated;
COMMIT;

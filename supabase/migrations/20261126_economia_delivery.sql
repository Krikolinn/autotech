-- Motor económico de Delivery (Fase 2, invariantes E-1…E-8 de MATRIZ_REQUISITOS_PRUEBAS.md). No inserta tasas,
-- parámetros ni subsidios: los costos sin parámetro vigente quedan como «no cuantificados» y la rentabilidad no se afirma.
-- Margen negativo: una oferta solo se crea con subsidio autorizado y con presupuesto (ADR-N01). No toca el interruptor.
BEGIN;
DO $$ BEGIN
 IF to_regclass('privado.delivery_correcciones_respaldo') IS NULL THEN RAISE EXCEPTION 'Requiere 20261125_delivery_correcciones'; END IF;
END $$;
CREATE TABLE public.economia_parametros (
 id bigserial PRIMARY KEY, clave text NOT NULL CHECK(clave IN ('procesamiento_pct','seguro_entrega','reserva_incidentes_pct','retencion_isr_pct','retencion_iva_pct','costo_laboral_repartidor_pct')),
 valor numeric CHECK(valor IS NULL OR (valor>=0 AND valor<'Infinity'::numeric)),
 vigente_desde timestamptz NOT NULL DEFAULT now(), creado_por uuid NOT NULL REFERENCES auth.users(id), creado_en timestamptz DEFAULT now(), notas text CHECK(length(notas)<=500),
 CHECK(clave='seguro_entrega' OR valor IS NULL OR valor<=100)
);
CREATE INDEX economia_parametros_vigencia ON public.economia_parametros(clave,vigente_desde DESC,id DESC);
CREATE FUNCTION privado.economia_parametro(p_clave text,p_en timestamptz) RETURNS SETOF public.economia_parametros
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT * FROM public.economia_parametros WHERE clave=p_clave AND vigente_desde<=p_en ORDER BY vigente_desde DESC,id DESC LIMIT 1;
$$;
CREATE FUNCTION privado.economia_parametro_inmutable() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN RAISE EXCEPTION 'Parametro inmutable' USING ERRCODE='42501'; END; $$;
CREATE TRIGGER economia_parametros_inmutables BEFORE UPDATE OR DELETE ON public.economia_parametros FOR EACH ROW EXECUTE FUNCTION privado.economia_parametro_inmutable();
CREATE FUNCTION public.admin_guardar_parametro_economico(p_clave text,p_valor numeric,p_desde timestamptz DEFAULT now(),p_notas text DEFAULT NULL) RETURNS bigint LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v bigint;
BEGIN
 PERFORM privado.delivery_usuario();
 IF NOT privado.es_superadmin() THEN RAISE EXCEPTION 'Solo superadmin' USING ERRCODE='42501'; END IF;
 IF p_clave IS NULL OR p_clave NOT IN ('procesamiento_pct','seguro_entrega','reserva_incidentes_pct','retencion_isr_pct','retencion_iva_pct','costo_laboral_repartidor_pct') OR p_desde IS NULL OR NOT isfinite(p_desde) OR length(p_notas)>500 OR (p_valor IS NOT NULL AND NOT(p_valor>=0 AND p_valor<'Infinity'::numeric AND (p_clave='seguro_entrega' OR p_valor<=100))) THEN RAISE EXCEPTION 'Parametro invalido' USING ERRCODE='22023'; END IF;
 INSERT INTO public.economia_parametros(clave,valor,vigente_desde,creado_por,notas) VALUES(p_clave,p_valor,p_desde,auth.uid(),p_notas) RETURNING id INTO v;
 INSERT INTO public.auditoria_administrativa(actor_id,accion,detalle) VALUES(auth.uid(),'economia_parametro',jsonb_build_object('id',v,'clave',p_clave));
 RETURN v;
END; $$;
-- Las retenciones son informativas: no se incluyen en el total de costos.
CREATE FUNCTION privado.economia_envio(p_costo_envio numeric,p_pago_repartidor numeric,p_en timestamptz) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE k text; r public.economia_parametros; importe numeric; total numeric:=0; contribucion numeric; faltantes jsonb:='[]'; parametros jsonb:='{}'; costos jsonb:='{}'; retenciones jsonb:='{}';
BEGIN
 IF p_costo_envio IS NULL OR p_pago_repartidor IS NULL OR NOT(p_costo_envio>=0 AND p_costo_envio<'Infinity'::numeric AND p_pago_repartidor>=0 AND p_pago_repartidor<'Infinity'::numeric) OR p_en IS NULL OR NOT isfinite(p_en) THEN RAISE EXCEPTION 'Importes invalidos' USING ERRCODE='22023'; END IF;
 FOR k IN SELECT unnest(ARRAY['costo_laboral_repartidor_pct','procesamiento_pct','reserva_incidentes_pct','retencion_isr_pct','retencion_iva_pct','seguro_entrega']) LOOP
 SELECT * INTO r FROM privado.economia_parametro(k,p_en);
 IF r.id IS NOT NULL THEN parametros:=parametros||jsonb_build_object(k,r.id); END IF;
 IF r.valor IS NULL THEN faltantes:=faltantes||jsonb_build_array(k); CONTINUE; END IF;
 importe:=CASE WHEN k='seguro_entrega' THEN r.valor WHEN k IN ('costo_laboral_repartidor_pct','retencion_isr_pct','retencion_iva_pct') THEN round(p_pago_repartidor*r.valor/100,2) ELSE round(p_costo_envio*r.valor/100,2) END;
 IF k IN ('retencion_isr_pct','retencion_iva_pct') THEN retenciones:=retenciones||jsonb_build_object(CASE k WHEN 'retencion_isr_pct' THEN 'isr' ELSE 'iva' END,importe);
 ELSE total:=total+importe; costos:=costos||jsonb_build_object(CASE k WHEN 'procesamiento_pct' THEN 'procesamiento' WHEN 'seguro_entrega' THEN 'seguro' WHEN 'reserva_incidentes_pct' THEN 'reserva_incidentes' ELSE 'costo_laboral' END,importe); END IF;
 END LOOP;
 contribucion:=round(p_costo_envio-p_pago_repartidor-total,2);
 RETURN costos||jsonb_build_object('retenciones',retenciones,'contribucion_envio',contribucion,'costos_no_cuantificados',faltantes,'rentabilidad_confirmada',faltantes='[]'::jsonb AND contribucion>=0,'version_calculo',1,'parametros',parametros,'calculado_en',p_en);
END; $$;
CREATE TABLE public.delivery_subsidios (
 id bigserial PRIMARY KEY, pagador text NOT NULL CHECK(pagador IN ('negocio','plataforma')), refaccionaria_id bigint REFERENCES public.refaccionarias(id),
 presupuesto numeric NOT NULL CHECK(presupuesto>0 AND presupuesto<'Infinity'::numeric), consumido numeric NOT NULL DEFAULT 0 CHECK(consumido>=0 AND consumido<=presupuesto),
 tope_por_entrega numeric NOT NULL CHECK(tope_por_entrega>0 AND tope_por_entrega<'Infinity'::numeric), vigente_desde timestamptz NOT NULL DEFAULT now(), vigente_hasta timestamptz,
 activo boolean NOT NULL DEFAULT true, autorizado_por uuid NOT NULL REFERENCES auth.users(id), creado_en timestamptz NOT NULL DEFAULT now(),
 CHECK((pagador='negocio')=(refaccionaria_id IS NOT NULL)), CHECK(vigente_hasta IS NULL OR vigente_hasta>vigente_desde)
);
CREATE TABLE public.delivery_subsidios_consumos (
 id bigserial PRIMARY KEY, subsidio_id bigint NOT NULL REFERENCES public.delivery_subsidios(id), entrega_id bigint NOT NULL REFERENCES public.entregas(id),
 importe numeric NOT NULL CHECK(importe>0 AND importe<'Infinity'::numeric), consumido_en timestamptz NOT NULL DEFAULT now(), liberado_en timestamptz
);
CREATE UNIQUE INDEX delivery_subsidio_consumo_vigente ON public.delivery_subsidios_consumos(entrega_id) WHERE liberado_en IS NULL;
-- El bloqueo de fila reevalúa presupuesto tras esperar a otra aceptación.
CREATE FUNCTION privado.delivery_subsidio_disponible(p_refaccionaria bigint,p_importe numeric,p_bloquear boolean) RETURNS bigint LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v bigint;
BEGIN
 IF p_bloquear THEN
 SELECT id INTO v FROM public.delivery_subsidios WHERE (refaccionaria_id=p_refaccionaria OR pagador='plataforma') AND activo AND vigente_desde<=now() AND (vigente_hasta IS NULL OR vigente_hasta>now()) AND presupuesto-consumido>=p_importe AND tope_por_entrega>=p_importe ORDER BY (pagador='negocio') DESC,id LIMIT 1 FOR UPDATE;
 ELSE
 SELECT id INTO v FROM public.delivery_subsidios WHERE (refaccionaria_id=p_refaccionaria OR pagador='plataforma') AND activo AND vigente_desde<=now() AND (vigente_hasta IS NULL OR vigente_hasta>now()) AND presupuesto-consumido>=p_importe AND tope_por_entrega>=p_importe ORDER BY (pagador='negocio') DESC,id LIMIT 1;
 END IF;
 RETURN v;
END; $$;
CREATE FUNCTION privado.economia_crear_subsidio(p_negocio bigint,p_presupuesto numeric,p_tope numeric,p_hasta timestamptz) RETURNS bigint LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v bigint;
BEGIN
 IF p_presupuesto IS NULL OR p_tope IS NULL OR NOT(p_presupuesto>0 AND p_presupuesto<'Infinity'::numeric AND p_tope>0 AND p_tope<'Infinity'::numeric) OR (p_hasta IS NOT NULL AND (NOT isfinite(p_hasta) OR p_hasta<=now())) THEN RAISE EXCEPTION 'Subsidio invalido' USING ERRCODE='22023'; END IF;
 INSERT INTO public.delivery_subsidios(pagador,refaccionaria_id,presupuesto,tope_por_entrega,vigente_hasta,autorizado_por) VALUES(CASE WHEN p_negocio IS NULL THEN 'plataforma' ELSE 'negocio' END,p_negocio,p_presupuesto,p_tope,p_hasta,auth.uid()) RETURNING id INTO v;
 INSERT INTO public.auditoria_administrativa(actor_id,accion,detalle) VALUES(auth.uid(),'delivery_crear_subsidio',jsonb_build_object('id',v)); RETURN v;
END; $$;
CREATE FUNCTION public.negocio_crear_subsidio_delivery(p_refaccionaria_id bigint,p_presupuesto numeric,p_tope numeric,p_hasta timestamptz DEFAULT NULL) RETURNS bigint LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 PERFORM privado.delivery_negocio(p_refaccionaria_id);
 IF p_refaccionaria_id IS NULL THEN RAISE EXCEPTION 'Negocio requerido' USING ERRCODE='22023'; END IF;
 IF NOT (privado.es_superadmin() OR EXISTS(SELECT 1 FROM public.personal_refaccionaria WHERE refaccionaria_id=p_refaccionaria_id AND usuario_id=auth.uid() AND activo AND rol_negocio='admin')) THEN RAISE EXCEPTION 'Solo administradores del negocio' USING ERRCODE='42501'; END IF;
 RETURN privado.economia_crear_subsidio(p_refaccionaria_id,p_presupuesto,p_tope,p_hasta);
END; $$;
CREATE FUNCTION public.admin_crear_subsidio_delivery(p_presupuesto numeric,p_tope numeric,p_hasta timestamptz DEFAULT NULL) RETURNS bigint LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 PERFORM privado.delivery_usuario(); IF NOT privado.es_superadmin() THEN RAISE EXCEPTION 'Solo superadmin' USING ERRCODE='42501'; END IF;
 RETURN privado.economia_crear_subsidio(NULL,p_presupuesto,p_tope,p_hasta);
END; $$;
CREATE FUNCTION privado.economia_desactivar_subsidio(p_id bigint,p_admin boolean) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE s public.delivery_subsidios;
BEGIN
 PERFORM privado.delivery_usuario();
 SELECT * INTO s FROM public.delivery_subsidios WHERE id=p_id FOR UPDATE;
 IF p_admin THEN
 IF NOT privado.es_superadmin() THEN RAISE EXCEPTION 'Solo superadmin' USING ERRCODE='42501'; END IF;
 ELSE
 IF s.refaccionaria_id IS NULL THEN RAISE EXCEPTION 'Subsidio ajeno' USING ERRCODE='42501'; END IF;
 PERFORM privado.delivery_negocio(s.refaccionaria_id);
 IF NOT (privado.es_superadmin() OR EXISTS(SELECT 1 FROM public.personal_refaccionaria WHERE refaccionaria_id=s.refaccionaria_id AND usuario_id=auth.uid() AND activo AND rol_negocio='admin')) THEN RAISE EXCEPTION 'Solo administradores del negocio' USING ERRCODE='42501'; END IF;
 END IF;
 IF s.id IS NULL THEN RAISE EXCEPTION 'Subsidio inexistente' USING ERRCODE='22023'; END IF;
 UPDATE public.delivery_subsidios SET activo=false WHERE id=p_id;
 INSERT INTO public.auditoria_administrativa(actor_id,accion,detalle) VALUES(auth.uid(),'delivery_desactivar_subsidio',jsonb_build_object('id',p_id));
END; $$;
CREATE FUNCTION public.negocio_desactivar_subsidio_delivery(p_id bigint) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$ BEGIN PERFORM privado.economia_desactivar_subsidio(p_id,false); END; $$;
CREATE FUNCTION public.admin_desactivar_subsidio_delivery(p_id bigint) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$ BEGIN PERFORM privado.economia_desactivar_subsidio(p_id,true); END; $$;
ALTER TABLE public.ofertas_entrega ADD COLUMN condiciones_economicas jsonb;
ALTER TABLE public.entregas ADD COLUMN condiciones_economicas jsonb;
CREATE FUNCTION privado.economia_oferta() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE s public.sub_ordenes_envio; c jsonb; deficit numeric;
BEGIN
 IF TG_OP='UPDATE' THEN
 IF NEW.pago_repartidor IS DISTINCT FROM OLD.pago_repartidor OR NEW.condiciones_economicas IS DISTINCT FROM OLD.condiciones_economicas THEN RAISE EXCEPTION 'Oferta inmutable' USING ERRCODE='42501'; END IF; RETURN NEW;
 END IF;
 SELECT * INTO s FROM public.sub_ordenes_envio WHERE id=NEW.sub_orden_id;
 c:=privado.economia_envio(s.costo_envio,NEW.pago_repartidor,now()); deficit:=-(c->>'contribucion_envio')::numeric;
 IF deficit>0 THEN
 IF privado.delivery_subsidio_disponible(s.refaccionaria_id,deficit,false) IS NULL THEN RAISE EXCEPTION 'margen_negativo' USING ERRCODE='P0001',HINT='Requiere subsidio autorizado con presupuesto'; END IF;
 c:=c||jsonb_build_object('subsidio_requerido',deficit);
 END IF;
 NEW.condiciones_economicas:=c||jsonb_build_object('tarifa_id',NEW.tarifa_id,'oferta_expira_en',NEW.expira_en); RETURN NEW;
END; $$;
CREATE TRIGGER economia_oferta BEFORE INSERT OR UPDATE ON public.ofertas_entrega FOR EACH ROW EXECUTE FUNCTION privado.economia_oferta();
CREATE FUNCTION privado.economia_entrega_antes() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE s public.sub_ordenes_envio; c jsonb; reasignacion boolean:=false;
BEGIN
 IF TG_OP='UPDATE' THEN
 reasignacion:=OLD.estado='cancelada' AND NEW.estado='asignada';
 IF NOT reasignacion THEN
 IF NEW.pago_repartidor<OLD.pago_repartidor OR NEW.tarifa_id IS DISTINCT FROM OLD.tarifa_id THEN RAISE EXCEPTION 'Pago y tarifa protegidos' USING ERRCODE='42501'; END IF;
 IF OLD.condiciones_economicas IS NOT NULL AND NEW.condiciones_economicas IS DISTINCT FROM OLD.condiciones_economicas THEN
 -- Solo se admite el agregado interno, respaldado por el consumo de esta entrega.
 IF NOT (pg_trigger_depth()>1 AND NOT(OLD.condiciones_economicas ? 'subsidio') AND NEW.condiciones_economicas-'subsidio'=OLD.condiciones_economicas AND EXISTS(SELECT 1 FROM public.delivery_subsidios_consumos x WHERE x.entrega_id=NEW.id AND x.liberado_en IS NULL AND NEW.condiciones_economicas->'subsidio'=jsonb_build_object('id',x.subsidio_id,'importe',x.importe))) THEN RAISE EXCEPTION 'Condiciones inmutables' USING ERRCODE='42501'; END IF;
 END IF;
 RETURN NEW;
 END IF;
 END IF;
 SELECT condiciones_economicas INTO c FROM public.ofertas_entrega WHERE sub_orden_id=NEW.sub_orden_id AND repartidor=NEW.repartidor AND estado IN ('ofrecida','aceptada') ORDER BY id DESC LIMIT 1;
 IF c IS NULL THEN
 SELECT * INTO s FROM public.sub_ordenes_envio WHERE id=NEW.sub_orden_id;
 c:=privado.economia_envio(s.costo_envio,NEW.pago_repartidor,now())||jsonb_build_object('tarifa_id',NEW.tarifa_id);
 IF (c->>'contribucion_envio')::numeric<0 THEN c:=c||jsonb_build_object('subsidio_requerido',-(c->>'contribucion_envio')::numeric); END IF;
 END IF;
 NEW.condiciones_economicas:=c; RETURN NEW;
END; $$;
CREATE TRIGGER economia_entrega_antes BEFORE INSERT OR UPDATE ON public.entregas FOR EACH ROW EXECUTE FUNCTION privado.economia_entrega_antes();
CREATE FUNCTION privado.economia_entrega_despues() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE importe numeric; v bigint; negocio bigint; x public.delivery_subsidios_consumos; asignacion boolean;
BEGIN
 -- La actualización interna solo agrega subsidio; no es asignación ni cancelación.
 IF TG_OP='UPDATE' AND pg_trigger_depth()>1 AND NEW.estado=OLD.estado THEN RETURN NEW; END IF;
 asignacion:=TG_OP='INSERT';
 IF TG_OP='UPDATE' THEN asignacion:=OLD.estado='cancelada' AND NEW.estado='asignada'; END IF;
 IF asignacion THEN
 importe:=(NEW.condiciones_economicas->>'subsidio_requerido')::numeric;
 IF importe>0 THEN
 SELECT refaccionaria_id INTO negocio FROM public.sub_ordenes_envio WHERE id=NEW.sub_orden_id;
 v:=privado.delivery_subsidio_disponible(negocio,importe,true);
 IF v IS NULL THEN RAISE EXCEPTION 'subsidio_agotado' USING ERRCODE='P0001'; END IF;
 UPDATE public.delivery_subsidios SET consumido=consumido+importe WHERE id=v;
 INSERT INTO public.delivery_subsidios_consumos(subsidio_id,entrega_id,importe) VALUES(v,NEW.id,importe);
 UPDATE public.entregas SET condiciones_economicas=condiciones_economicas||jsonb_build_object('subsidio',jsonb_build_object('id',v,'importe',importe)) WHERE id=NEW.id;
 INSERT INTO public.auditoria_administrativa(actor_id,accion,detalle) VALUES(auth.uid(),'delivery_consumir_subsidio',jsonb_build_object('subsidio',v,'entrega',NEW.id,'importe',importe));
 END IF;
 ELSIF TG_OP='UPDATE' AND NEW.estado='cancelada' AND OLD.estado<>'cancelada' THEN
 FOR x IN SELECT * FROM public.delivery_subsidios_consumos WHERE entrega_id=NEW.id AND liberado_en IS NULL FOR UPDATE LOOP
 UPDATE public.delivery_subsidios SET consumido=consumido-x.importe WHERE id=x.subsidio_id;
 UPDATE public.delivery_subsidios_consumos SET liberado_en=now() WHERE id=x.id;
 INSERT INTO public.auditoria_administrativa(actor_id,accion,detalle) VALUES(auth.uid(),'delivery_liberar_subsidio',jsonb_build_object('consumo',x.id,'entrega',NEW.id));
 END LOOP;
 END IF;
 RETURN NEW;
END; $$;
CREATE TRIGGER economia_entrega_despues AFTER INSERT OR UPDATE ON public.entregas FOR EACH ROW EXECUTE FUNCTION privado.economia_entrega_despues();
CREATE FUNCTION privado.delivery_pago_simulado(p_refaccionaria_id bigint,p_modalidad text,p_costo_envio numeric,p_distancia_km numeric) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE t public.delivery_tarifas; pago numeric;
BEGIN
 IF p_refaccionaria_id IS NULL OR NOT EXISTS(SELECT 1 FROM public.refaccionarias WHERE id=p_refaccionaria_id) OR p_modalidad IS NULL OR p_modalidad NOT IN ('envio_directo','auxilio_vial_express') OR p_costo_envio IS NULL OR NOT(p_costo_envio>=0 AND p_costo_envio<'Infinity'::numeric) OR (p_distancia_km IS NOT NULL AND NOT(p_distancia_km>=0 AND p_distancia_km<'Infinity'::numeric)) THEN RAISE EXCEPTION 'Simulacion invalida' USING ERRCODE='22023'; END IF;
 SELECT dt.* INTO t FROM public.delivery_tarifas dt WHERE dt.activa AND dt.vigente_desde<=now() AND dt.modalidad=p_modalidad AND (dt.refaccionaria_id=p_refaccionaria_id OR dt.refaccionaria_id IS NULL) ORDER BY (dt.refaccionaria_id IS NOT NULL) DESC,dt.vigente_desde DESC,dt.id DESC LIMIT 1;
 pago:=CASE WHEN t.id IS NULL THEN round(p_costo_envio*(SELECT porcentaje_repartidor FROM privado.ajustes_delivery)/100,2) ELSE round(greatest(t.minimo,t.base+t.por_km*coalesce(p_distancia_km,0))*t.porcentaje_repartidor/100,2) END;
 RETURN jsonb_build_object('pago_repartidor',pago,'tarifa_id',t.id);
END; $$;
CREATE FUNCTION public.admin_simular_economia_envio(p_refaccionaria_id bigint,p_modalidad text,p_costo_envio numeric,p_distancia_km numeric) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE p jsonb; c jsonb; deficit numeric;
BEGIN
 PERFORM privado.delivery_supervisor();
 p:=privado.delivery_pago_simulado(p_refaccionaria_id,p_modalidad,p_costo_envio,p_distancia_km);
 c:=privado.economia_envio(p_costo_envio,(p->>'pago_repartidor')::numeric,now()); deficit:=-(c->>'contribucion_envio')::numeric;
 RETURN c||p||jsonb_build_object('subsidio_disponible',deficit>0 AND privado.delivery_subsidio_disponible(p_refaccionaria_id,deficit,false) IS NOT NULL);
END; $$;
-- Las políticas no pueden llamar funciones de privado (authenticated no las ejecuta): helper público acotado.
CREATE FUNCTION public.economia_puede_supervisar() RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
BEGIN RETURN privado.es_superadmin() OR privado.tiene_permiso_interno('supervisor_operaciones'); END; $$;
REVOKE ALL ON FUNCTION public.economia_puede_supervisar() FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.economia_puede_supervisar() TO authenticated;
ALTER TABLE public.economia_parametros ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.economia_parametros FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON public.economia_parametros TO authenticated;
REVOKE ALL ON SEQUENCE public.economia_parametros_id_seq FROM PUBLIC,anon,authenticated,service_role;
ALTER TABLE public.delivery_subsidios ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.delivery_subsidios FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON public.delivery_subsidios TO authenticated;
REVOKE ALL ON SEQUENCE public.delivery_subsidios_id_seq FROM PUBLIC,anon,authenticated,service_role;
ALTER TABLE public.delivery_subsidios_consumos ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.delivery_subsidios_consumos FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON public.delivery_subsidios_consumos TO authenticated;
REVOKE ALL ON SEQUENCE public.delivery_subsidios_consumos_id_seq FROM PUBLIC,anon,authenticated,service_role;
CREATE POLICY economia_parametros_leer ON public.economia_parametros FOR SELECT TO authenticated USING(public.economia_puede_supervisar());
CREATE POLICY delivery_subsidios_leer ON public.delivery_subsidios FOR SELECT TO authenticated USING(public.economia_puede_supervisar() OR EXISTS(SELECT 1 FROM public.personal_refaccionaria p WHERE p.refaccionaria_id=delivery_subsidios.refaccionaria_id AND p.usuario_id=auth.uid() AND p.activo AND p.rol_negocio='admin'));
CREATE POLICY delivery_consumos_leer ON public.delivery_subsidios_consumos FOR SELECT TO authenticated USING(EXISTS(SELECT 1 FROM public.delivery_subsidios s WHERE s.id=subsidio_id));
REVOKE ALL ON FUNCTION privado.economia_parametro(text,timestamptz) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION privado.economia_parametro_inmutable() FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.admin_guardar_parametro_economico(text,numeric,timestamptz,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.admin_guardar_parametro_economico(text,numeric,timestamptz,text) TO authenticated;
REVOKE ALL ON FUNCTION privado.economia_envio(numeric,numeric,timestamptz) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION privado.delivery_subsidio_disponible(bigint,numeric,boolean) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION privado.economia_crear_subsidio(bigint,numeric,numeric,timestamptz) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.negocio_crear_subsidio_delivery(bigint,numeric,numeric,timestamptz) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.negocio_crear_subsidio_delivery(bigint,numeric,numeric,timestamptz) TO authenticated;
REVOKE ALL ON FUNCTION public.admin_crear_subsidio_delivery(numeric,numeric,timestamptz) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.admin_crear_subsidio_delivery(numeric,numeric,timestamptz) TO authenticated;
REVOKE ALL ON FUNCTION privado.economia_desactivar_subsidio(bigint,boolean) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.negocio_desactivar_subsidio_delivery(bigint) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.negocio_desactivar_subsidio_delivery(bigint) TO authenticated;
REVOKE ALL ON FUNCTION public.admin_desactivar_subsidio_delivery(bigint) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.admin_desactivar_subsidio_delivery(bigint) TO authenticated;
REVOKE ALL ON FUNCTION privado.economia_oferta() FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION privado.economia_entrega_antes() FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION privado.economia_entrega_despues() FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION privado.delivery_pago_simulado(bigint,text,numeric,numeric) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.admin_simular_economia_envio(bigint,text,numeric,numeric) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.admin_simular_economia_envio(bigint,text,numeric,numeric) TO authenticated;
COMMIT;

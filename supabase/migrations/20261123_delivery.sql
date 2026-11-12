-- AutoTech Delivery v1. Implementación propia: no incluye código externo.
-- Solo migración local; sin cobros, pagos reales, archivos ni historial de rastreo.
BEGIN;
CREATE TABLE privado.ajustes_delivery (
 id boolean PRIMARY KEY DEFAULT true CHECK(id), habilitado boolean NOT NULL DEFAULT false,
 porcentaje_repartidor numeric NOT NULL DEFAULT 80 CHECK(porcentaje_repartidor BETWEEN 0 AND 100),
 oferta_segundos int NOT NULL DEFAULT 90 CHECK(oferta_segundos BETWEEN 10 AND 3600),
 intervalo_ubicacion_segundos int NOT NULL DEFAULT 15 CHECK(intervalo_ubicacion_segundos BETWEEN 5 AND 3600)
);
INSERT INTO privado.ajustes_delivery DEFAULT VALUES;
ALTER TABLE privado.ajustes_delivery ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON privado.ajustes_delivery FROM PUBLIC,anon,authenticated,service_role;
CREATE TABLE public.repartidores (
 usuario_id uuid PRIMARY KEY REFERENCES auth.users(id), modalidad text NOT NULL CHECK(modalidad IN ('independiente','asociado')),
 estado text NOT NULL DEFAULT 'pendiente' CHECK(estado IN ('pendiente','aprobado','suspendido','rechazado')),
 nombre_publico text NOT NULL CHECK(length(btrim(nombre_publico)) BETWEEN 2 AND 100),
 telefono text NOT NULL CHECK(length(telefono) BETWEEN 7 AND 25), disponible boolean NOT NULL DEFAULT false,
 ultima_lat double precision CHECK(ultima_lat BETWEEN -90 AND 90), ultima_lng double precision CHECK(ultima_lng BETWEEN -180 AND 180), ultima_en timestamptz,
 revisado_por uuid REFERENCES auth.users(id), revisado_en timestamptz, motivo text CHECK(length(motivo)<=500)
);
CREATE TABLE public.repartidor_vehiculos (
 id bigserial PRIMARY KEY, repartidor uuid NOT NULL REFERENCES public.repartidores(usuario_id),
 tipo text NOT NULL CHECK(tipo IN ('moto','auto','bicicleta','camioneta')), placas text CHECK(length(placas)<=20),
 descripcion text CHECK(length(descripcion)<=300), activo boolean NOT NULL DEFAULT true
);
CREATE TABLE public.repartidor_documentos (
 id bigserial PRIMARY KEY, repartidor uuid NOT NULL REFERENCES public.repartidores(usuario_id),
 tipo text NOT NULL CHECK(tipo IN ('identificacion','licencia','tarjeta_circulacion','seguro')),
 estado text NOT NULL DEFAULT 'pendiente' CHECK(estado IN ('pendiente','aprobado','rechazado')),
 vence_en date, notas text CHECK(length(notas)<=500), UNIQUE(repartidor,tipo)
);
CREATE TABLE public.repartidor_negocios (
 repartidor uuid NOT NULL REFERENCES public.repartidores(usuario_id), refaccionaria_id bigint NOT NULL REFERENCES public.refaccionarias(id),
 estado text NOT NULL DEFAULT 'solicitada' CHECK(estado IN ('solicitada','activa','rechazada','revocada')),
 resuelto_por uuid REFERENCES auth.users(id), resuelto_en timestamptz, PRIMARY KEY(repartidor,refaccionaria_id)
);
CREATE INDEX repartidor_negocios_despacho ON public.repartidor_negocios(refaccionaria_id,estado);
CREATE TABLE public.ofertas_entrega (
 id bigserial PRIMARY KEY, sub_orden_id bigint NOT NULL REFERENCES public.sub_ordenes_envio(id),
 repartidor uuid NOT NULL REFERENCES public.repartidores(usuario_id),
 estado text NOT NULL DEFAULT 'ofrecida' CHECK(estado IN ('ofrecida','aceptada','rechazada','expirada','retirada')),
 expira_en timestamptz NOT NULL, pago_repartidor numeric NOT NULL CHECK(pago_repartidor>=0)
);
CREATE UNIQUE INDEX ofertas_entrega_vigente ON public.ofertas_entrega(sub_orden_id,repartidor) WHERE estado='ofrecida';
CREATE INDEX ofertas_entrega_vencimiento ON public.ofertas_entrega(expira_en) WHERE estado='ofrecida';
CREATE INDEX ofertas_entrega_panel ON public.ofertas_entrega(repartidor,estado,expira_en);
CREATE TABLE public.entregas (
 id bigserial PRIMARY KEY, sub_orden_id bigint NOT NULL UNIQUE REFERENCES public.sub_ordenes_envio(id),
 repartidor uuid NOT NULL REFERENCES public.repartidores(usuario_id),
 estado text NOT NULL DEFAULT 'asignada' CHECK(estado IN ('asignada','recogida','entregada','cancelada')),
 asignada_en timestamptz NOT NULL DEFAULT now(), recogida_en timestamptz, entregada_en timestamptz,
 pago_repartidor numeric NOT NULL CHECK(pago_repartidor>=0), ganancia_registrada_en timestamptz,
 cancelada_motivo text CHECK(length(cancelada_motivo)<=500),
 ultima_lat double precision CHECK(ultima_lat BETWEEN -90 AND 90), ultima_lng double precision CHECK(ultima_lng BETWEEN -180 AND 180),
 ultima_en timestamptz, precision_m double precision CHECK(precision_m BETWEEN 0 AND 1000)
);
CREATE UNIQUE INDEX entregas_una_activa ON public.entregas(repartidor) WHERE estado IN ('asignada','recogida');
CREATE TABLE privado.delivery_definiciones_previas (firma text PRIMARY KEY, definicion text NOT NULL);
ALTER TABLE privado.delivery_definiciones_previas ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON privado.delivery_definiciones_previas FROM PUBLIC,anon,authenticated,service_role;
INSERT INTO privado.delivery_definiciones_previas SELECT firma,pg_get_functiondef(firma::regprocedure)
FROM unnest(ARRAY['public.negocio_bandeja_pedidos(bigint,integer)','public.mis_permisos_internos()',
 'public.admin_otorgar_permiso_interno(uuid,text)','privado.notificacion_destinatario_vigente(public.notificaciones)']) firma;
ALTER TABLE public.operadores_internos DROP CONSTRAINT operadores_internos_permiso_check;
ALTER TABLE public.operadores_internos ADD CONSTRAINT operadores_internos_permiso_check CHECK(permiso IN
 ('revisar_negocios','revisar_prestadores','soporte_pedidos','disputas','supervisor_operaciones','atender_arco','revisar_repartidores'));
CREATE OR REPLACE FUNCTION public.mis_permisos_internos()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Inicia sesión' USING ERRCODE='42501'; END IF;
  RETURN jsonb_build_object('superadmin',privado.es_superadmin(),'permisos',
    (SELECT coalesce(jsonb_agg(p),'[]') FROM unnest(ARRAY['revisar_negocios','revisar_prestadores','soporte_pedidos','disputas','supervisor_operaciones','atender_arco','revisar_repartidores']) p
      WHERE privado.tiene_permiso_interno(p)));
END;
$$;
CREATE OR REPLACE FUNCTION public.admin_otorgar_permiso_interno(p_usuario_id uuid,p_permiso text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  IF NOT privado.es_superadmin() OR p_usuario_id=auth.uid() THEN
    RAISE EXCEPTION 'Solo superadmin, nunca a sí mismo' USING ERRCODE='42501'; END IF;
  IF p_usuario_id IS NULL OR p_permiso IS NULL OR p_permiso NOT IN
    ('revisar_negocios','revisar_prestadores','soporte_pedidos','disputas','supervisor_operaciones','atender_arco','revisar_repartidores')
    OR NOT EXISTS (SELECT 1 FROM auth.users WHERE id=p_usuario_id) THEN
    RAISE EXCEPTION 'Usuario o permiso inválido' USING ERRCODE='22023'; END IF;
  INSERT INTO public.operadores_internos(usuario_id,permiso,otorgado_por) VALUES(p_usuario_id,p_permiso,auth.uid())
    ON CONFLICT(usuario_id,permiso) DO UPDATE SET otorgado_por=auth.uid(),otorgado_en=clock_timestamp(),revocado_en=NULL;
  INSERT INTO public.auditoria_administrativa(actor_id,accion,usuario_objetivo,detalle)
    VALUES(auth.uid(),'otorgar_permiso_interno',p_usuario_id,jsonb_build_object('permiso',p_permiso));
END;
$$;

CREATE FUNCTION privado.delivery_usuario() RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$

BEGIN
PERFORM public.verificar_cuenta_activa(); IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Inicia sesión' USING ERRCODE='42501'; END IF; RETURN auth.uid();
END; $$;

CREATE FUNCTION privado.delivery_operativa() RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$

BEGIN
PERFORM privado.delivery_usuario(); IF NOT (SELECT habilitado FROM privado.ajustes_delivery) THEN RAISE EXCEPTION 'delivery_deshabilitado' USING ERRCODE='P0001'; END IF;
END; $$;

CREATE FUNCTION privado.delivery_negocio(p_id bigint) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$

BEGIN
PERFORM privado.delivery_usuario(); IF NOT (privado.gestiona_refaccionaria(p_id) OR EXISTS(SELECT 1 FROM public.personal_refaccionaria WHERE refaccionaria_id=p_id AND usuario_id=auth.uid() AND activo AND rol_negocio='admin')) THEN RAISE EXCEPTION 'No tienes acceso al negocio' USING ERRCODE='42501'; END IF;
END; $$;

CREATE FUNCTION privado.delivery_revisor() RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$

BEGIN
PERFORM privado.delivery_usuario(); IF NOT privado.tiene_permiso_interno('revisar_repartidores') THEN RAISE EXCEPTION 'Sin permiso para revisar repartidores' USING ERRCODE='42501'; END IF;
END; $$;

CREATE FUNCTION privado.delivery_vencer() RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$

BEGIN
UPDATE public.ofertas_entrega SET estado='expirada' WHERE estado='ofrecida' AND expira_en<=clock_timestamp();
END; $$;

CREATE FUNCTION privado.delivery_apto(p_usuario uuid) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$

BEGIN
RETURN EXISTS(SELECT 1 FROM public.repartidor_vehiculos v WHERE v.repartidor=p_usuario AND v.activo
 AND EXISTS(SELECT 1 FROM public.repartidor_documentos d WHERE d.repartidor=p_usuario AND d.tipo='identificacion' AND d.estado='aprobado' AND (d.vence_en IS NULL OR d.vence_en>=current_date))
 AND (v.tipo='bicicleta' OR EXISTS(SELECT 1 FROM public.repartidor_documentos d WHERE d.repartidor=p_usuario AND d.tipo='licencia' AND d.estado='aprobado' AND (d.vence_en IS NULL OR d.vence_en>=current_date))));
END; $$;

CREATE FUNCTION public.repartidor_registrarse(p_modalidad text,p_nombre_publico text,p_telefono text) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$

BEGIN
PERFORM privado.delivery_usuario();
 IF p_modalidad IS NULL OR p_modalidad NOT IN ('independiente','asociado') OR length(btrim(coalesce(p_nombre_publico,''))) NOT BETWEEN 2 AND 100 OR length(btrim(coalesce(p_telefono,''))) NOT BETWEEN 7 AND 25 THEN RAISE EXCEPTION 'Datos de registro inválidos' USING ERRCODE='22023'; END IF;
 INSERT INTO public.repartidores(usuario_id,modalidad,nombre_publico,telefono) VALUES(auth.uid(),p_modalidad,btrim(p_nombre_publico),btrim(p_telefono)) ON CONFLICT(usuario_id) DO NOTHING;

END; $$;

CREATE FUNCTION public.repartidor_disponibilidad(p_disponible boolean) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$

BEGIN
PERFORM privado.delivery_usuario();
 IF p_disponible IS NULL THEN RAISE EXCEPTION 'Disponibilidad inválida' USING ERRCODE='22023'; END IF;
 UPDATE public.repartidores SET disponible=p_disponible WHERE usuario_id=auth.uid();
 IF NOT FOUND THEN RAISE EXCEPTION 'Regístrate como repartidor' USING ERRCODE='22023'; END IF;

END; $$;

CREATE FUNCTION public.repartidor_guardar_vehiculo(p_tipo text,p_placas text DEFAULT NULL,p_descripcion text DEFAULT NULL,p_activo boolean DEFAULT true,p_id bigint DEFAULT NULL) RETURNS bigint LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_id bigint;
BEGIN
PERFORM privado.delivery_usuario();
 PERFORM 1 FROM public.repartidores WHERE usuario_id=auth.uid() FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Regístrate como repartidor' USING ERRCODE='42501'; END IF;
 IF p_tipo IS NULL OR p_tipo NOT IN ('moto','auto','bicicleta','camioneta') OR length(coalesce(p_placas,''))>20 OR length(coalesce(p_descripcion,''))>300 OR p_activo IS NULL THEN RAISE EXCEPTION 'Vehículo inválido' USING ERRCODE='22023'; END IF;
 IF EXISTS(SELECT 1 FROM public.entregas WHERE repartidor=auth.uid() AND estado IN ('asignada','recogida')) THEN RAISE EXCEPTION 'Termina tu entrega antes de editar vehículos' USING ERRCODE='22023'; END IF;
 IF p_id IS NULL THEN INSERT INTO public.repartidor_vehiculos(repartidor,tipo,placas,descripcion,activo) VALUES(auth.uid(),p_tipo,p_placas,p_descripcion,p_activo) RETURNING id INTO v_id;
 ELSE UPDATE public.repartidor_vehiculos SET tipo=p_tipo,placas=p_placas,descripcion=p_descripcion,activo=p_activo WHERE id=p_id AND repartidor=auth.uid() RETURNING id INTO v_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'Vehículo ajeno' USING ERRCODE='42501'; END IF; END IF;
 UPDATE public.repartidores SET estado='pendiente',disponible=false WHERE usuario_id=auth.uid() AND estado='aprobado'; RETURN v_id;

END; $$;

CREATE FUNCTION public.repartidor_registrar_documento(p_tipo text,p_vence_en date DEFAULT NULL,p_notas text DEFAULT NULL) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$

BEGIN
PERFORM privado.delivery_usuario();
 PERFORM 1 FROM public.repartidores WHERE usuario_id=auth.uid() FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Regístrate como repartidor' USING ERRCODE='42501'; END IF;
 IF p_tipo IS NULL OR p_tipo NOT IN ('identificacion','licencia','tarjeta_circulacion','seguro') OR length(coalesce(p_notas,''))>500 OR p_vence_en<current_date THEN RAISE EXCEPTION 'Documento inválido' USING ERRCODE='22023'; END IF;
 IF EXISTS(SELECT 1 FROM public.entregas WHERE repartidor=auth.uid() AND estado IN ('asignada','recogida')) THEN RAISE EXCEPTION 'Termina tu entrega antes de editar documentos' USING ERRCODE='22023'; END IF;
 INSERT INTO public.repartidor_documentos(repartidor,tipo,vence_en,notas) VALUES(auth.uid(),p_tipo,p_vence_en,p_notas)
 ON CONFLICT(repartidor,tipo) DO UPDATE SET estado='pendiente',vence_en=excluded.vence_en,notas=excluded.notas;
 UPDATE public.repartidores SET estado='pendiente',disponible=false WHERE usuario_id=auth.uid() AND estado='aprobado';

END; $$;

CREATE FUNCTION public.interno_revisar_documento_repartidor(p_documento bigint,p_decision text,p_notas text DEFAULT NULL) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE u uuid;
BEGIN
PERFORM privado.delivery_revisor();
 IF p_decision IS NULL OR p_decision NOT IN ('aprobado','rechazado') OR length(coalesce(p_notas,''))>500 THEN RAISE EXCEPTION 'Decisión inválida' USING ERRCODE='22023'; END IF;
 SELECT repartidor INTO u FROM public.repartidor_documentos WHERE id=p_documento;
 PERFORM 1 FROM public.repartidores WHERE usuario_id=u FOR UPDATE;
 UPDATE public.repartidor_documentos SET estado=p_decision,notas=p_notas WHERE id=p_documento;
 IF NOT FOUND THEN RAISE EXCEPTION 'Documento inexistente' USING ERRCODE='22023'; END IF;
 IF p_decision='rechazado' THEN UPDATE public.repartidores SET estado='pendiente',disponible=false WHERE usuario_id=u AND estado='aprobado'; END IF;

END; $$;

CREATE FUNCTION public.interno_revisar_repartidor(p_usuario uuid,p_decision text,p_motivo text DEFAULT NULL) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$

BEGIN
PERFORM privado.delivery_revisor();
 PERFORM 1 FROM public.repartidores WHERE usuario_id=p_usuario FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Repartidor inexistente' USING ERRCODE='22023'; END IF;
 IF p_decision IS NULL OR p_decision NOT IN ('aprobado','suspendido','rechazado') OR length(coalesce(p_motivo,''))>500 THEN RAISE EXCEPTION 'Decisión inválida' USING ERRCODE='22023'; END IF;
 IF p_decision='aprobado' AND NOT privado.delivery_apto(p_usuario) THEN RAISE EXCEPTION 'Faltan vehículo activo o documentos aprobados vigentes' USING ERRCODE='22023'; END IF;
 UPDATE public.repartidores SET estado=p_decision,disponible=false,revisado_por=auth.uid(),revisado_en=now(),motivo=p_motivo WHERE usuario_id=p_usuario;

END; $$;

CREATE FUNCTION public.repartidor_solicitar_vinculo(p_refaccionaria_id bigint) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$

BEGIN
PERFORM privado.delivery_usuario();
 PERFORM 1 FROM public.repartidores WHERE usuario_id=auth.uid() FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Regístrate como repartidor' USING ERRCODE='42501'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.refaccionarias WHERE id=p_refaccionaria_id AND publicado_en IS NOT NULL) THEN RAISE EXCEPTION 'Negocio no disponible' USING ERRCODE='22023'; END IF;
 INSERT INTO public.repartidor_negocios(repartidor,refaccionaria_id) VALUES(auth.uid(),p_refaccionaria_id)
 ON CONFLICT(repartidor,refaccionaria_id) DO UPDATE SET estado='solicitada',resuelto_por=NULL,resuelto_en=NULL WHERE repartidor_negocios.estado IN ('rechazada','revocada');

END; $$;

CREATE FUNCTION public.negocio_resolver_vinculo_repartidor(p_repartidor uuid,p_refaccionaria_id bigint,p_decision text) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE r public.repartidores;
BEGIN
PERFORM privado.delivery_negocio(p_refaccionaria_id);
 SELECT * INTO r FROM public.repartidores WHERE usuario_id=p_repartidor FOR UPDATE;
 IF p_decision IS NULL OR p_decision NOT IN ('activa','rechazada','revocada') THEN RAISE EXCEPTION 'Decisión inválida' USING ERRCODE='22023'; END IF;
 IF p_decision='activa' AND r.modalidad='asociado' AND EXISTS(SELECT 1 FROM public.repartidor_negocios WHERE repartidor=p_repartidor AND estado='activa' AND refaccionaria_id<>p_refaccionaria_id) THEN RAISE EXCEPTION 'El asociado ya tiene un vínculo activo' USING ERRCODE='22023'; END IF;
 UPDATE public.repartidor_negocios SET estado=p_decision,resuelto_por=auth.uid(),resuelto_en=now() WHERE repartidor=p_repartidor AND refaccionaria_id=p_refaccionaria_id AND (estado='solicitada' OR p_decision='revocada' AND estado='activa');
 IF NOT FOUND THEN RAISE EXCEPTION 'Solicitud no disponible' USING ERRCODE='22023'; END IF;

END; $$;

CREATE FUNCTION public.negocio_repartidores(p_refaccionaria_id bigint) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$

BEGIN
PERFORM privado.delivery_negocio(p_refaccionaria_id);
 RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object('repartidor',r.usuario_id,'nombre_publico',r.nombre_publico,'modalidad',r.modalidad,'disponible',r.disponible,'vinculo',v.estado) ORDER BY r.nombre_publico),'[]') FROM public.repartidor_negocios v JOIN public.repartidores r ON r.usuario_id=v.repartidor WHERE v.refaccionaria_id=p_refaccionaria_id);

END; $$;

CREATE FUNCTION privado.delivery_avisar(p_sub bigint,p_evento text,p_repartidor uuid,p_motivo text) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE s public.sub_ordenes_envio; clave text;
BEGIN

 SELECT * INTO s FROM public.sub_ordenes_envio WHERE id=p_sub;
 clave:='delivery:'||p_sub||':'||p_evento||':'||coalesce(p_motivo,'');
 PERFORM privado.notificar(p_evento,clave,p_repartidor,NULL,NULL,'sub_orden',p_sub::text,jsonb_build_object('parte',p_sub,'motivo',p_motivo),ARRAY['app']);
 PERFORM privado.notificar_negocio(p_evento,clave,'refaccionaria',s.refaccionaria_id,'sub_orden',p_sub::text,jsonb_build_object('parte',p_sub,'motivo',p_motivo),ARRAY['app']);
 PERFORM privado.notificar(p_evento,clave,(SELECT user_id FROM public.pedidos WHERE id=s.pedido_id),NULL,NULL,'sub_orden',p_sub::text,jsonb_build_object('parte',p_sub,'motivo',p_motivo),ARRAY['app']);

END; $$;

CREATE FUNCTION public.negocio_solicitar_repartidor(p_sub_orden_id bigint) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE s public.sub_ordenes_envio; a privado.ajustes_delivery; r record; modalidad text; cantidad int:=0; oferta bigint;
BEGIN
PERFORM privado.delivery_operativa();
 SELECT * INTO s FROM public.sub_ordenes_envio WHERE id=p_sub_orden_id;
 PERFORM privado.delivery_negocio(s.refaccionaria_id);
 s:=privado.bloquear_suborden(p_sub_orden_id);
 IF s.tipo_suborden<>'refacciones' OR s.estado<>'Confirmada' OR s.modalidad_entrega NOT IN ('envio_directo','auxilio_vial_express') OR s.expira_en<now() THEN RAISE EXCEPTION 'Solo refacciones confirmadas a domicilio con reserva vigente' USING ERRCODE='22023'; END IF;
 IF s.repartidor_id IS NOT NULL OR EXISTS(SELECT 1 FROM public.entregas WHERE sub_orden_id=s.id AND estado<>'cancelada') THEN RAISE EXCEPTION 'La sub-orden ya tiene entrega' USING ERRCODE='22023'; END IF;
 PERFORM privado.delivery_vencer();
 IF EXISTS(SELECT 1 FROM public.ofertas_entrega WHERE sub_orden_id=s.id AND estado='ofrecida') THEN RETURN jsonb_build_object('ok',true); END IF;
 SELECT * INTO a FROM privado.ajustes_delivery;
 FOR r IN SELECT u.* FROM public.repartidores u JOIN public.repartidor_negocios v ON v.repartidor=u.usuario_id
 WHERE v.refaccionaria_id=s.refaccionaria_id AND v.estado='activa' AND u.estado='aprobado' AND u.disponible
 AND privado.delivery_apto(u.usuario_id) AND NOT EXISTS(SELECT 1 FROM public.entregas e WHERE e.repartidor=u.usuario_id AND e.estado IN ('asignada','recogida'))
 AND NOT EXISTS(SELECT 1 FROM public.cuentas_estado c WHERE c.usuario_id=u.usuario_id AND c.estado IN ('desactivada','anonimizada'))
 ORDER BY (u.modalidad='asociado') DESC,u.usuario_id LOOP
 IF modalidad IS NOT NULL AND modalidad<>r.modalidad THEN EXIT; END IF;
 modalidad:=r.modalidad;
 INSERT INTO public.ofertas_entrega(sub_orden_id,repartidor,expira_en,pago_repartidor) VALUES(s.id,r.usuario_id,clock_timestamp()+make_interval(secs=>a.oferta_segundos),round(s.costo_envio*a.porcentaje_repartidor/100,2)) RETURNING id INTO oferta;
 PERFORM privado.delivery_avisar(s.id,'pedido_confirmado',r.usuario_id,'Oferta de entrega #'||oferta); cantidad:=cantidad+1;
 END LOOP;
 IF cantidad=0 THEN RAISE EXCEPTION 'No hay repartidores vinculados, aprobados y disponibles' USING ERRCODE='P0001'; END IF;
 RETURN jsonb_build_object('ofertas',cantidad);

END; $$;

CREATE FUNCTION public.repartidor_aceptar_oferta(p_oferta bigint) RETURNS bigint LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE o public.ofertas_entrega; r public.repartidores; s public.sub_ordenes_envio; e bigint;
BEGIN
PERFORM privado.delivery_operativa();
 SELECT * INTO o FROM public.ofertas_entrega WHERE id=p_oferta AND repartidor=auth.uid();
 IF NOT FOUND THEN RAISE EXCEPTION 'Oferta ajena o inexistente' USING ERRCODE='42501'; END IF;
 s:=privado.bloquear_suborden(o.sub_orden_id);
 SELECT * INTO r FROM public.repartidores WHERE usuario_id=auth.uid() FOR UPDATE;
 SELECT * INTO o FROM public.ofertas_entrega WHERE id=p_oferta FOR UPDATE;
 IF o.estado<>'ofrecida' OR o.expira_en<=clock_timestamp() THEN RAISE EXCEPTION 'Oferta vencida o retirada' USING ERRCODE='22023'; END IF;
 IF s.estado<>'Confirmada' OR s.repartidor_id IS NOT NULL OR s.expira_en<now() OR r.estado<>'aprobado' OR NOT r.disponible OR NOT privado.delivery_apto(auth.uid()) OR NOT EXISTS(SELECT 1 FROM public.repartidor_negocios WHERE repartidor=auth.uid() AND refaccionaria_id=s.refaccionaria_id AND estado='activa') THEN RAISE EXCEPTION 'Oferta no disponible' USING ERRCODE='22023'; END IF;
 IF EXISTS(SELECT 1 FROM public.entregas WHERE repartidor=auth.uid() AND estado IN ('asignada','recogida')) OR EXISTS(SELECT 1 FROM public.entregas WHERE sub_orden_id=s.id AND estado<>'cancelada') THEN RAISE EXCEPTION 'Ya existe una entrega activa' USING ERRCODE='22023'; END IF;
 INSERT INTO public.entregas(sub_orden_id,repartidor,pago_repartidor) VALUES(s.id,auth.uid(),o.pago_repartidor)
 ON CONFLICT(sub_orden_id) DO UPDATE SET repartidor=excluded.repartidor,estado='asignada',asignada_en=now(),pago_repartidor=excluded.pago_repartidor,cancelada_motivo=NULL WHERE entregas.estado='cancelada' RETURNING id INTO e;
 UPDATE public.ofertas_entrega SET estado=CASE WHEN id=p_oferta THEN 'aceptada' ELSE 'retirada' END WHERE sub_orden_id=s.id AND estado='ofrecida';
 UPDATE public.sub_ordenes_envio SET repartidor_id=auth.uid() WHERE id=s.id;
 PERFORM privado.delivery_avisar(s.id,'pedido_confirmado',auth.uid(),'Repartidor asignado'); RETURN e;

END; $$;

CREATE FUNCTION public.repartidor_rechazar_oferta(p_oferta bigint) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$

BEGIN
PERFORM privado.delivery_usuario(); PERFORM privado.delivery_vencer(); UPDATE public.ofertas_entrega SET estado='rechazada' WHERE id=p_oferta AND repartidor=auth.uid() AND estado='ofrecida'; IF NOT FOUND THEN RAISE EXCEPTION 'Oferta ajena o no disponible' USING ERRCODE='42501'; END IF;
END; $$;

CREATE FUNCTION privado.delivery_entrega(p_entrega bigint) RETURNS public.entregas LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE e public.entregas;
BEGIN
PERFORM privado.delivery_operativa();
 SELECT * INTO e FROM public.entregas WHERE id=p_entrega AND repartidor=auth.uid();
 IF NOT FOUND THEN RAISE EXCEPTION 'Entrega ajena o inexistente' USING ERRCODE='42501'; END IF;
 PERFORM privado.bloquear_suborden(e.sub_orden_id);
 SELECT * INTO e FROM public.entregas WHERE id=p_entrega FOR UPDATE; RETURN e;

END; $$;

CREATE FUNCTION public.repartidor_confirmar_recogida(p_entrega bigint) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE e public.entregas;
BEGIN

 e:=privado.delivery_entrega(p_entrega);
 IF e.estado<>'asignada' THEN RAISE EXCEPTION 'La entrega no está asignada' USING ERRCODE='22023'; END IF;
 PERFORM privado.cambiar_estado_suborden(e.sub_orden_id,'En ruta',NULL);
 UPDATE public.entregas SET estado='recogida',recogida_en=now() WHERE id=e.id;
 PERFORM privado.delivery_avisar(e.sub_orden_id,'pedido_listo',auth.uid(),'Repartidor en camino');

END; $$;

CREATE FUNCTION public.repartidor_reportar_ubicacion(p_entrega bigint,p_lat double precision,p_lng double precision,p_precision_m double precision) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE e public.entregas;
BEGIN

 e:=privado.delivery_entrega(p_entrega);
 IF e.estado<>'recogida' THEN RAISE EXCEPTION 'La entrega no está recogida' USING ERRCODE='22023'; END IF;
 IF p_lat IS NULL OR NOT(p_lat BETWEEN -90 AND 90) OR p_lng IS NULL OR NOT(p_lng BETWEEN -180 AND 180) OR p_precision_m IS NULL OR NOT(p_precision_m BETWEEN 0 AND 1000) THEN RAISE EXCEPTION 'Ubicación o precisión inválida' USING ERRCODE='22023'; END IF;
 IF e.ultima_en IS NOT NULL AND e.ultima_en+make_interval(secs=>(SELECT intervalo_ubicacion_segundos FROM privado.ajustes_delivery))>clock_timestamp() THEN RETURN false; END IF;
 UPDATE public.entregas SET ultima_lat=p_lat,ultima_lng=p_lng,ultima_en=clock_timestamp(),precision_m=p_precision_m WHERE id=e.id; RETURN true;

END; $$;

CREATE FUNCTION public.repartidor_confirmar_entrega(p_entrega bigint,p_codigo text) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE e public.entregas; c public.codigos_entrega; v_sub public.sub_ordenes_envio; v_res record;
BEGIN

 e:=privado.delivery_entrega(p_entrega);
 IF e.estado<>'recogida' OR (SELECT estado FROM public.sub_ordenes_envio WHERE id=e.sub_orden_id)<>'En ruta' THEN RAISE EXCEPTION 'La entrega no está en camino' USING ERRCODE='22023'; END IF;
 SELECT * INTO v_sub FROM public.sub_ordenes_envio WHERE id=e.sub_orden_id;
 SELECT * INTO c FROM public.codigos_entrega WHERE sub_orden_id=e.sub_orden_id FOR UPDATE;
 IF NOT FOUND OR c.usado_en IS NOT NULL THEN RAISE EXCEPTION 'Código no disponible' USING ERRCODE='22023'; END IF;
 IF c.intentos>=5 THEN RETURN jsonb_build_object('ok',false,'intentos_restantes',0); END IF;
 IF p_codigo IS DISTINCT FROM c.codigo THEN
 UPDATE public.codigos_entrega SET intentos=intentos+1 WHERE sub_orden_id=e.sub_orden_id;
 IF c.intentos=4 THEN PERFORM privado.delivery_avisar(e.sub_orden_id,'pedido_listo',auth.uid(),'Código bloqueado: el cliente debe regenerarlo'); END IF;
 RETURN jsonb_build_object('ok',false,'intentos_restantes',4-c.intentos); END IF;
 UPDATE public.codigos_entrega SET usado_en=now() WHERE sub_orden_id=e.sub_orden_id;
  FOR v_res IN SELECT r.*, i.precio_unitario FROM public.reservas_stock r
      JOIN public.pedido_items i ON i.id = r.pedido_item_id
      WHERE r.sub_orden_id = e.sub_orden_id AND r.estado = 'activa' ORDER BY r.producto_id, r.id FOR UPDATE OF r LOOP
    UPDATE public.productos SET stock_reservado = stock_reservado - v_res.cantidad WHERE id = v_res.producto_id;
    UPDATE public.reservas_stock SET estado = 'consumida', motivo_cierre = 'Entregada', cerrada_en = now() WHERE id = v_res.id;
    INSERT INTO public.movimientos_inventario (producto_id, tipo_movimiento, cantidad, precio_unitario, pedido_id, usuario_id, notas)
      VALUES (v_res.producto_id, 'salida_venta', v_res.cantidad, v_res.precio_unitario, v_sub.pedido_id,
        auth.uid(), 'Entrega sub-orden #' || e.sub_orden_id || ', item #' || v_res.pedido_item_id);
  END LOOP;
  UPDATE public.sub_ordenes_envio SET entregada_en = now() WHERE id = e.sub_orden_id;
  PERFORM privado.cambiar_estado_suborden(e.sub_orden_id, 'Entregada', NULL);
  PERFORM privado.devengar_comision_suborden(e.sub_orden_id);

 UPDATE public.entregas SET estado='entregada',entregada_en=now(),ganancia_registrada_en=now(),ultima_lat=NULL,ultima_lng=NULL,ultima_en=NULL,precision_m=NULL WHERE id=e.id;
 PERFORM privado.delivery_avisar(e.sub_orden_id,'pedido_entregado',auth.uid(),'Entrega confirmada');
 RETURN jsonb_build_object('ok',true);

END; $$;

CREATE FUNCTION public.negocio_cancelar_entrega(p_entrega bigint,p_motivo text DEFAULT NULL) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE e public.entregas; negocio bigint;
BEGIN
PERFORM privado.delivery_usuario();
 SELECT * INTO e FROM public.entregas WHERE id=p_entrega;
 SELECT refaccionaria_id INTO negocio FROM public.sub_ordenes_envio WHERE id=e.sub_orden_id;
 PERFORM privado.delivery_negocio(negocio); PERFORM privado.bloquear_suborden(e.sub_orden_id);
 SELECT * INTO e FROM public.entregas WHERE id=p_entrega FOR UPDATE;
 IF e.estado<>'asignada' OR length(coalesce(p_motivo,''))>500 THEN RAISE EXCEPTION 'Solo se cancela antes de recoger' USING ERRCODE='22023'; END IF;
 UPDATE public.entregas SET estado='cancelada',cancelada_motivo=p_motivo WHERE id=e.id;
 UPDATE public.sub_ordenes_envio SET repartidor_id=NULL WHERE id=e.sub_orden_id;
 UPDATE public.ofertas_entrega SET estado='retirada' WHERE sub_orden_id=e.sub_orden_id AND estado IN ('aceptada','ofrecida');
 PERFORM privado.delivery_avisar(e.sub_orden_id,'pedido_confirmado',e.repartidor,'Asignación cancelada');

END; $$;

CREATE FUNCTION public.cliente_seguimiento_entrega(p_sub_orden_id bigint) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$

BEGIN
PERFORM privado.delivery_usuario();
 IF NOT EXISTS(SELECT 1 FROM public.sub_ordenes_envio s JOIN public.pedidos p ON p.id=s.pedido_id WHERE s.id=p_sub_orden_id AND p.user_id=auth.uid()) THEN RAISE EXCEPTION 'Pedido ajeno o inexistente' USING ERRCODE='42501'; END IF;
 RETURN (SELECT jsonb_build_object('estado',e.estado,'nombre_publico',r.nombre_publico,'ultima_lat',CASE WHEN e.estado='recogida' AND s.estado='En ruta' THEN e.ultima_lat END,'ultima_lng',CASE WHEN e.estado='recogida' AND s.estado='En ruta' THEN e.ultima_lng END,'ultima_en',CASE WHEN e.estado='recogida' AND s.estado='En ruta' THEN e.ultima_en END) FROM public.entregas e JOIN public.repartidores r ON r.usuario_id=e.repartidor JOIN public.sub_ordenes_envio s ON s.id=e.sub_orden_id WHERE e.sub_orden_id=p_sub_orden_id);

END; $$;

CREATE FUNCTION public.repartidor_mi_panel() RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$

BEGIN
PERFORM privado.delivery_usuario();
 PERFORM privado.delivery_vencer();
 RETURN jsonb_build_object('habilitado',(SELECT habilitado FROM privado.ajustes_delivery),'intervalo_ubicacion_segundos',(SELECT intervalo_ubicacion_segundos FROM privado.ajustes_delivery),
 'servidor_en',clock_timestamp(),'perfil',(SELECT to_jsonb(r) FROM public.repartidores r WHERE usuario_id=auth.uid()),
 'vehiculos',(SELECT coalesce(jsonb_agg(to_jsonb(v) ORDER BY id),'[]') FROM public.repartidor_vehiculos v WHERE repartidor=auth.uid()),
 'documentos',(SELECT coalesce(jsonb_agg(to_jsonb(d) ORDER BY id),'[]') FROM public.repartidor_documentos d WHERE repartidor=auth.uid()),
 'vinculos',(SELECT coalesce(jsonb_agg(to_jsonb(v)||jsonb_build_object('nombre',r.nombre_comercial)),'[]') FROM public.repartidor_negocios v JOIN public.refaccionarias r ON r.id=v.refaccionaria_id WHERE repartidor=auth.uid()),
 'oferta',(SELECT to_jsonb(o)||jsonb_build_object('refaccionaria',r.nombre_comercial) FROM public.ofertas_entrega o JOIN public.sub_ordenes_envio s ON s.id=o.sub_orden_id JOIN public.refaccionarias r ON r.id=s.refaccionaria_id WHERE o.repartidor=auth.uid() AND o.estado='ofrecida' ORDER BY o.expira_en,o.id LIMIT 1),
 'entrega',(SELECT to_jsonb(e)||jsonb_build_object('destino_lat',s.destino_gps_lat,'destino_lng',s.destino_gps_lng,'destino_texto',s.destino_texto,'origen_lat',s.origen_lat,'origen_lng',s.origen_lng,'refaccionaria',(SELECT nombre_comercial FROM public.refaccionarias WHERE id=s.refaccionaria_id)) FROM public.entregas e JOIN public.sub_ordenes_envio s ON s.id=e.sub_orden_id WHERE e.repartidor=auth.uid() AND e.estado IN ('asignada','recogida')),
 'historial',(SELECT coalesce(jsonb_agg(to_jsonb(h)),'[]') FROM (SELECT id,sub_orden_id,estado,entregada_en,pago_repartidor,ganancia_registrada_en FROM public.entregas WHERE repartidor=auth.uid() AND estado IN ('entregada','cancelada') ORDER BY asignada_en DESC LIMIT 50) h),
 'ganancias',(SELECT coalesce(sum(pago_repartidor),0) FROM public.entregas WHERE repartidor=auth.uid() AND estado='entregada' AND ganancia_registrada_en IS NOT NULL));

END; $$;

CREATE OR REPLACE FUNCTION public.negocio_bandeja_pedidos(
  p_refaccionaria_id bigint DEFAULT NULL, p_limite integer DEFAULT 50)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  IF p_refaccionaria_id IS NULL THEN
    IF NOT privado.es_superadmin() THEN RAISE EXCEPTION 'Solo el superadmin' USING ERRCODE = '42501'; END IF;
  ELSIF NOT privado.gestiona_refaccionaria(p_refaccionaria_id) THEN
    RAISE EXCEPTION 'No tienes acceso a esta refaccionaria' USING ERRCODE = '42501';
  END IF;
  RETURN (
    SELECT coalesce(jsonb_agg(b.entrada ORDER BY b.created_at DESC, b.id DESC), '[]'::jsonb)
    FROM (
      SELECT s.id, s.created_at, jsonb_build_object(
        'entrega', (SELECT jsonb_build_object('id',e.id,'estado',e.estado,'nombre_publico',u.nombre_publico) FROM public.entregas e JOIN public.repartidores u ON u.usuario_id=e.repartidor WHERE e.sub_orden_id=s.id),
        'sub_orden_id', s.id, 'pedido_id', s.pedido_id,
        'refaccionaria_id', s.refaccionaria_id, 'refaccionaria', r.nombre_comercial,
        'creado_en', s.created_at, 'estado_sub_orden', s.estado, 'estado_pedido', p.estado,
        'sin_horario', privado.sin_horario_negocio(s.refaccionaria_id, now()),
        'es_demo', p.es_demo, 'modalidad_entrega', s.modalidad_entrega,
        'expira_en', s.expira_en, 'entregada_en', s.entregada_en, 'cobro_reportado', s.cobro_reportado,
        'vence_por', CASE WHEN s.expira_en IS NULL THEN NULL
          WHEN s.estado = 'Pendiente' THEN 'respuesta'
          WHEN s.estado IN ('Confirmada','Lista para recoger') THEN 'recogida' ELSE NULL END,
        'transiciones_permitidas', CASE
          WHEN s.estado IN ('Pendiente','Confirmada','Lista para recoger') AND s.expira_en < now() THEN ARRAY[]::text[]
          WHEN s.estado = 'Pendiente' THEN ARRAY['Confirmada','Rechazada']
          WHEN s.estado = 'Confirmada' AND s.modalidad_entrega = 'recoger_tienda' THEN ARRAY['Lista para recoger']
          WHEN s.estado = 'Confirmada' THEN ARRAY['En ruta']
          WHEN s.estado IN ('Lista para recoger','En ruta') THEN ARRAY['Entregada']
          ELSE ARRAY[]::text[] END,
        'destino_tipo', s.destino_tipo, 'destino_texto', s.destino_texto,
        'destino_lat', CASE WHEN s.modalidad_entrega <> 'recoger_tienda' THEN s.destino_gps_lat END,
        'destino_lng', CASE WHEN s.modalidad_entrega <> 'recoger_tienda' THEN s.destino_gps_lng END,
        'distancia_km', s.distancia_km, 'costo_envio', s.costo_envio, 'notas_cliente', p.notas_cliente,
        'items', (SELECT coalesce(jsonb_agg(jsonb_build_object(
          'producto_id', i.producto_id, 'nombre_producto', i.nombre_producto, 'sku', i.sku,
          'cantidad', i.cantidad, 'precio_unitario', i.precio_unitario, 'subtotal', i.subtotal)
          ORDER BY i.id), '[]'::jsonb) FROM public.pedido_items i WHERE i.sub_orden_id = s.id)
      ) AS entrada
      FROM public.sub_ordenes_envio s
      JOIN public.pedidos p ON p.id = s.pedido_id
      LEFT JOIN public.refaccionarias r ON r.id = s.refaccionaria_id
      WHERE s.tipo_suborden = 'refacciones'
        AND (p_refaccionaria_id IS NULL OR s.refaccionaria_id = p_refaccionaria_id)
      ORDER BY s.created_at DESC, s.id DESC
      LIMIT greatest(1, least(coalesce(p_limite, 50), 200))
    ) b
  );
END;
$$;
CREATE OR REPLACE FUNCTION privado.notificacion_destinatario_vigente(n public.notificaciones)
RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
BEGIN
  IF n.clave_idempotencia LIKE 'delivery:%' AND n.entidad='sub_orden' AND n.tipo_negocio IS NULL
    AND (EXISTS(SELECT 1 FROM public.ofertas_entrega WHERE sub_orden_id=n.entidad_id::bigint AND repartidor=n.destinatario_id)
      OR EXISTS(SELECT 1 FROM public.entregas WHERE sub_orden_id=n.entidad_id::bigint AND repartidor=n.destinatario_id)) THEN RETURN true; END IF;
  IF n.evento='invitacion_personal' THEN
    RETURN EXISTS (SELECT 1 FROM public.invitaciones_negocio i JOIN auth.users u ON u.id=n.destinatario_id
      WHERE i.id=n.entidad_id::uuid AND lower(btrim(u.email))=i.correo);
  END IF;
  IF n.tipo_negocio IS NOT NULL THEN
    RETURN privado.notificacion_personal(n.destinatario_id,n.tipo_negocio,n.negocio_id);
  END IF;
  RETURN CASE n.entidad
    WHEN 'sub_orden' THEN EXISTS (SELECT 1 FROM public.sub_ordenes_envio s JOIN public.pedidos p ON p.id=s.pedido_id
      WHERE s.id=n.entidad_id::bigint AND p.user_id=n.destinatario_id)
    WHEN 'solicitud_servicio' THEN EXISTS (SELECT 1 FROM public.solicitudes_servicio WHERE id=n.entidad_id::bigint AND cliente_id=n.destinatario_id)
    WHEN 'oferta_servicio' THEN EXISTS (SELECT 1 FROM public.ofertas_servicio o JOIN public.solicitudes_servicio s ON s.id=o.solicitud_id
      WHERE o.id=n.entidad_id::bigint AND s.cliente_id=n.destinatario_id)
    WHEN 'alta_comercial' THEN EXISTS (SELECT 1 FROM public.solicitudes_alta_comercial WHERE id=n.entidad_id::bigint AND solicitante_id=n.destinatario_id)
    ELSE false END;
END;
$$;
-- Cancelaciones o vencimientos por la máquina existente retiran el despacho.
CREATE FUNCTION privado.delivery_sincronizar_suborden() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF NEW.estado IN ('Cancelada','Expirada','Rechazada') THEN
  UPDATE public.ofertas_entrega SET estado='retirada' WHERE sub_orden_id=NEW.id AND estado='ofrecida';
  IF EXISTS(SELECT 1 FROM public.entregas WHERE sub_orden_id=NEW.id AND estado IN ('asignada','recogida')) THEN
   UPDATE public.entregas SET estado='cancelada',cancelada_motivo=NEW.estado,ultima_lat=NULL,ultima_lng=NULL,ultima_en=NULL,precision_m=NULL WHERE sub_orden_id=NEW.id AND estado IN ('asignada','recogida');
   NEW.repartidor_id:=NULL;
  END IF;
 ELSIF NEW.estado IN ('En ruta','Entregada') AND EXISTS(SELECT 1 FROM public.entregas WHERE sub_orden_id=NEW.id AND estado IN ('asignada','recogida') AND repartidor<>auth.uid()) THEN
  RAISE EXCEPTION 'La entrega asignada debe confirmarla el repartidor' USING ERRCODE='42501';
 END IF;
 RETURN NEW;
END; $$;
CREATE TRIGGER delivery_estado_suborden BEFORE UPDATE OF estado ON public.sub_ordenes_envio FOR EACH ROW EXECUTE FUNCTION privado.delivery_sincronizar_suborden();
REVOKE ALL ON FUNCTION privado.delivery_sincronizar_suborden() FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON SEQUENCE public.repartidor_vehiculos_id_seq,public.repartidor_documentos_id_seq,public.ofertas_entrega_id_seq,public.entregas_id_seq FROM PUBLIC,anon,authenticated,service_role;
ALTER TABLE public.repartidores ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.repartidores FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON public.repartidores TO authenticated;
CREATE POLICY delivery_propia ON public.repartidores FOR SELECT TO authenticated USING (usuario_id=(SELECT auth.uid()));
ALTER TABLE public.repartidor_vehiculos ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.repartidor_vehiculos FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON public.repartidor_vehiculos TO authenticated;
CREATE POLICY delivery_propia ON public.repartidor_vehiculos FOR SELECT TO authenticated USING (repartidor=(SELECT auth.uid()));
ALTER TABLE public.repartidor_documentos ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.repartidor_documentos FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON public.repartidor_documentos TO authenticated;
CREATE POLICY delivery_propia ON public.repartidor_documentos FOR SELECT TO authenticated USING (repartidor=(SELECT auth.uid()));
ALTER TABLE public.repartidor_negocios ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.repartidor_negocios FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON public.repartidor_negocios TO authenticated;
CREATE POLICY delivery_propia ON public.repartidor_negocios FOR SELECT TO authenticated USING (repartidor=(SELECT auth.uid()));
ALTER TABLE public.ofertas_entrega ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.ofertas_entrega FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON public.ofertas_entrega TO authenticated;
CREATE POLICY delivery_propia ON public.ofertas_entrega FOR SELECT TO authenticated USING (repartidor=(SELECT auth.uid()));
ALTER TABLE public.entregas ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.entregas FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON public.entregas TO authenticated;
CREATE POLICY delivery_propia ON public.entregas FOR SELECT TO authenticated USING (repartidor=(SELECT auth.uid()));
REVOKE ALL ON FUNCTION privado.delivery_usuario() FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION privado.delivery_operativa() FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION privado.delivery_negocio(bigint) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION privado.delivery_revisor() FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION privado.delivery_vencer() FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION privado.delivery_apto(uuid) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.repartidor_registrarse(text,text,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.repartidor_registrarse(text,text,text) TO authenticated;
REVOKE ALL ON FUNCTION public.repartidor_disponibilidad(boolean) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.repartidor_disponibilidad(boolean) TO authenticated;
REVOKE ALL ON FUNCTION public.repartidor_guardar_vehiculo(text,text,text,boolean,bigint) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.repartidor_guardar_vehiculo(text,text,text,boolean,bigint) TO authenticated;
REVOKE ALL ON FUNCTION public.repartidor_registrar_documento(text,date,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.repartidor_registrar_documento(text,date,text) TO authenticated;
REVOKE ALL ON FUNCTION public.interno_revisar_documento_repartidor(bigint,text,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.interno_revisar_documento_repartidor(bigint,text,text) TO authenticated;
REVOKE ALL ON FUNCTION public.interno_revisar_repartidor(uuid,text,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.interno_revisar_repartidor(uuid,text,text) TO authenticated;
REVOKE ALL ON FUNCTION public.repartidor_solicitar_vinculo(bigint) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.repartidor_solicitar_vinculo(bigint) TO authenticated;
REVOKE ALL ON FUNCTION public.negocio_resolver_vinculo_repartidor(uuid,bigint,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.negocio_resolver_vinculo_repartidor(uuid,bigint,text) TO authenticated;
REVOKE ALL ON FUNCTION public.negocio_repartidores(bigint) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.negocio_repartidores(bigint) TO authenticated;
REVOKE ALL ON FUNCTION privado.delivery_avisar(bigint,text,uuid,text) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.negocio_solicitar_repartidor(bigint) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.negocio_solicitar_repartidor(bigint) TO authenticated;
REVOKE ALL ON FUNCTION public.repartidor_aceptar_oferta(bigint) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.repartidor_aceptar_oferta(bigint) TO authenticated;
REVOKE ALL ON FUNCTION public.repartidor_rechazar_oferta(bigint) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.repartidor_rechazar_oferta(bigint) TO authenticated;
REVOKE ALL ON FUNCTION privado.delivery_entrega(bigint) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.repartidor_confirmar_recogida(bigint) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.repartidor_confirmar_recogida(bigint) TO authenticated;
REVOKE ALL ON FUNCTION public.repartidor_reportar_ubicacion(bigint,double precision,double precision,double precision) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.repartidor_reportar_ubicacion(bigint,double precision,double precision,double precision) TO authenticated;
REVOKE ALL ON FUNCTION public.repartidor_confirmar_entrega(bigint,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.repartidor_confirmar_entrega(bigint,text) TO authenticated;
REVOKE ALL ON FUNCTION public.negocio_cancelar_entrega(bigint,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.negocio_cancelar_entrega(bigint,text) TO authenticated;
REVOKE ALL ON FUNCTION public.cliente_seguimiento_entrega(bigint) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.cliente_seguimiento_entrega(bigint) TO authenticated;
REVOKE ALL ON FUNCTION public.repartidor_mi_panel() FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.repartidor_mi_panel() TO authenticated;
COMMIT;

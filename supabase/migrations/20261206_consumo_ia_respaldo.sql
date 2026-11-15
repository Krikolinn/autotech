-- AT-SEC-7 (corrección incremental sobre 20261205, ya aplicada en staging).
-- Hallazgo de la revisión independiente, confirmado con tests/consumo-ia-respaldo.test.mjs: ia_reservar_consumo reserva UN
-- intento (con el costo del candidato más caro), pero ia_finalizar_consumo suma cada intento incierto u ok. Con un timeout
-- seguido de un modelo de respaldo, el consumo registrado superaba lo reservado y los techos de tokens y USD se rebasaban.
-- Corrección: antes de llamar a otro modelo tras un intento que pudo consumir, la Edge Function amplía la reserva con
-- ia_ampliar_reserva, que bloquea los mismos contadores en el mismo orden y comprueba los mismos límites. Si no cabe, el
-- respaldo no se llama. El caso común (un solo intento) sigue reservando lo mismo que antes.
-- max_tokens_reserva conserva su semántica de 20261205 («una solicitud no puede reservar más»): es el tope ACUMULADO de
-- la solicitud, así que la reserva inicial más sus ampliaciones nunca lo superan (segunda observación de la revisión).
-- Las reservas son estimaciones conservadoras (caracteres/3, salida máxima, tokens por foto), no una garantía sobre la
-- facturación del proveedor: el cierre registra el consumo real que informe el proveedor, aunque supere lo estimado.
BEGIN;
DO $$ BEGIN
 IF to_regprocedure('public.ia_finalizar_consumo(uuid,jsonb)') IS NULL THEN RAISE EXCEPTION 'Requiere 20261205_consumo_ia'; END IF;
END $$;

-- Intentos cubiertos por la reserva (las existentes cubren uno, que es lo que reservaron).
ALTER TABLE privado.ia_reservas ADD COLUMN intentos_reservados int NOT NULL DEFAULT 1
  CONSTRAINT ia_reservas_intentos_reservados_check CHECK (intentos_reservados BETWEEN 1 AND 5);

CREATE FUNCTION public.ia_ampliar_reserva(p_reserva uuid, p_proveedor text, p_modelo text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
 r privado.ia_reservas; cfg privado.ia_config; gm privado.ia_contadores; gd privado.ia_contadores; ud privado.ia_contadores;
 tar record; tokens int; costo numeric;
BEGIN
 IF p_reserva IS NULL OR p_proveedor IS NULL OR p_modelo IS NULL THEN RAISE EXCEPTION 'ia_parametros_invalidos' USING ERRCODE = '22023'; END IF;
 -- Usuario, día y mes no cambian: se leen sin bloqueo para tomar los contadores en el orden de ia_reservar_consumo.
 SELECT * INTO r FROM privado.ia_reservas WHERE id = p_reserva;
 IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'codigo', 'reserva_inexistente'); END IF;
 gm := privado.ia_contador('global', 'mes', r.mes);
 gd := privado.ia_contador('global', 'dia', r.dia);
 ud := privado.ia_contador(r.usuario::text, 'dia', r.dia);
 SELECT * INTO r FROM privado.ia_reservas WHERE id = p_reserva FOR UPDATE;
 -- Solo una reserva abierta, sin cierre y vigente: nunca se amplía algo ya contabilizado.
 IF r.estado <> 'reservada' OR r.intentos IS NOT NULL OR r.vence < clock_timestamp() THEN
   RETURN jsonb_build_object('ok', false, 'codigo', 'reserva_cerrada');
 END IF;
 IF r.intentos_reservados >= 5 THEN RETURN jsonb_build_object('ok', false, 'codigo', 'intentos_agotados'); END IF;
 SELECT * INTO cfg FROM privado.ia_config WHERE id;
 IF NOT FOUND OR NOT cfg.activo THEN RETURN jsonb_build_object('ok', false, 'codigo', 'ia_desactivada'); END IF;

 -- Un intento más del modelo de respaldo, estimado igual que el primero (entrada estimada + salida máxima).
 tokens := r.tokens_entrada_est + r.tokens_salida_max;
 SELECT * INTO tar FROM privado.ia_tarifa(p_proveedor, p_modelo);
 costo := round((r.tokens_entrada_est * tar.entrada + r.tokens_salida_max * tar.salida) / 1000000, 6);
 -- Tope acumulado por solicitud; la fila está bloqueada, así que ampliaciones simultáneas de la misma solicitud se serializan.
 IF r.tokens_reservados + tokens > cfg.max_tokens_reserva THEN RETURN jsonb_build_object('ok', false, 'codigo', 'limite_por_solicitud'); END IF;
 IF ud.tokens + tokens > cfg.usuario_tokens_dia THEN RETURN jsonb_build_object('ok', false, 'codigo', 'limite_usuario_tokens'); END IF;
 IF gd.tokens + tokens > cfg.global_tokens_dia OR gd.costo_usd + costo > cfg.global_usd_dia OR gm.costo_usd + costo > cfg.global_usd_mes THEN
   RETURN jsonb_build_object('ok', false, 'codigo', 'presupuesto_global');
 END IF;

 -- Mismo intento de la solicitud: suma tokens y costo, no solicitudes ni fotos.
 PERFORM privado.ia_sumar(r.usuario, r.dia, r.mes, 0, 0, tokens, costo);
 UPDATE privado.ia_reservas SET tokens_reservados = tokens_reservados + tokens, costo_reservado_usd = costo_reservado_usd + costo,
   intentos_reservados = intentos_reservados + 1 WHERE id = p_reserva;
 RETURN jsonb_build_object('ok', true, 'intentos_reservados', r.intentos_reservados + 1, 'tokens_reservados', r.tokens_reservados + tokens);
END $$;

REVOKE ALL ON FUNCTION public.ia_ampliar_reserva(uuid, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ia_ampliar_reserva(uuid, text, text) TO service_role;
COMMIT;

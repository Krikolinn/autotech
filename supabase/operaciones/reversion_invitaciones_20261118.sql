-- AUTO-2: conserva todas las membresías, perfiles promovidos y auditoría histórica.
-- Descarta invitaciones pendientes; sus enlaces dejan de funcionar al reaplicar.
BEGIN;
DROP FUNCTION public.negocio_auditoria(text,bigint,integer);
DROP FUNCTION public.negocio_revocar_personal(text,bigint,uuid);
DROP FUNCTION public.negocio_cambiar_rol_personal(text,bigint,uuid,text);
DROP FUNCTION public.negocio_personal(text,bigint);
DROP FUNCTION public.negocio_revocar_invitacion(uuid);
DROP FUNCTION public.invitacion_aceptar(text);
DROP FUNCTION public.invitacion_consultar(text);
DROP FUNCTION public.negocio_invitar(text,bigint,text,text,integer);
DROP TRIGGER zz_perfil_aceptacion_invitacion ON public.profiles;
DROP FUNCTION privado.perfil_aceptacion_invitacion();
DROP FUNCTION privado.invitacion_validar(text,boolean);
DROP FUNCTION privado.equipo_modificar(text,bigint,uuid,text,boolean);
DROP FUNCTION privado.equipo_auditar(text,bigint,text,uuid,jsonb);
DROP FUNCTION privado.equipo_bloquear(text,bigint,boolean);
DROP FUNCTION privado.equipo_autorizar(text,bigint);
DROP TABLE public.invitaciones_negocio;
COMMIT;

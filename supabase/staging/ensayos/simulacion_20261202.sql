  -- Sin usuario (postgres, service_role, limpieza E2E): no se cuenta.
  PERFORM privado.limitar('ensayo_limite',2,3600);
  v:=jsonb_build_object('sin_usuario_no_cuenta',(SELECT count(*)=0 FROM privado.limites_uso));
  -- Con usuario en los claims: 2 permitidas, la 3.ª se rechaza con limite_uso.
  PERFORM set_config('request.jwt.claims','{"sub":"00000000-0000-4000-8000-00000000e2e0","role":"authenticated"}',true);
  PERFORM privado.limitar('ensayo_limite',2,3600); PERFORM privado.limitar('ensayo_limite',2,3600);
  BEGIN PERFORM privado.limitar('ensayo_limite',2,3600); v:=v||'{"tercera_rechazada":false}';
  EXCEPTION WHEN OTHERS THEN v:=v||jsonb_build_object('tercera_rechazada',SQLERRM='limite_uso'); END;

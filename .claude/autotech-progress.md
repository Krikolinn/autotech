# AutoTech — progreso (continuidad para Claude)

Objetivo: auditar, endurecer y terminar AutoTech (ver AUDITORIA_AUTOTECH.md, ARQUITECTURA_AUTOTECH.md).

## Hecho (2026-11-02)
- Baseline 241/241 → ahora 248/248 (`node --test tests/`).
- Gemini fuera del navegador; ai-agent.js → Edge Function asesor-ia (fetch + JWT + AbortSignal).
- Rol desde profiles.rol; quitados selector de rol en registro y botón "Cambiar Rol".
- CONFIG_NEGOCIO vuelto a null (sin datos inventados); MOCK_PRODUCTS eliminado.
- Fix Number(null)→(0,0) en ai-agent-core.listarCandidatosPorPieza (+test).
- supabase-js fijado 2.45.4. Hero sin promesa "25 min".
- tests/seguridad-regresion.test.mjs (invariantes de seguridad).
- Migración 20261102_endurecimiento_rls.sql APLICADA 2026-11-03 (aprobada por el usuario). Advisors: solo quedan pg_trgm en public y leaked password protection.

## Pendiente (orden)
1. Probar ERP con sesión de empleado bajo las nuevas políticas.
2. Checkout server-side (RPC transaccional; hoy totales del cliente, sin descuento de stock).
3. Desplegar asesor-ia + secret GEMINI_API_KEY; usuario debe rotar la clave expuesta.
4. Partir logistics-ecosystem.js; delegación de eventos; Tailwind build; E2E Playwright.

## Datos útiles
- Live Server del usuario ocupa 127.0.0.1:5501 (sirve el árbol de trabajo).
- Base en vivo: 2 perfiles (ambos empleado, legítimos), 13 productos, 3 refaccionarias sin propietario, 7 establecimientos verificados, 0 pedidos.
- Cambios sin commit originales del usuario respaldados en el scratchpad de la sesión 03117314 (cambios-usuario-sin-commit.diff).

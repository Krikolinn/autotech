/* ============================================
   AUTOTECH PRO — config-publica.js
   Configuración PÚBLICA del navegador (proyecto estático, sin backend)
   ============================================
   Todo lo que hay aquí viaja al navegador y es visible para cualquiera que abra
   la página. NO pongas aquí secretos: la clave de Gemini (secret de la Edge
   Function `asesor-ia`) y cualquier
   credencial privada de Supabase NO van en este archivo.

   Se importa como módulo ES (`import { CONFIG_MAPAS } from './config-publica.js'`),
   así que el navegador lo carga y evalúa ANTES de ejecutar el código que lo usa.

   MAPAS (MapTiler): la clave de MapTiler es una clave pública de navegador. La
   protección real es limitar sus orígenes autorizados en el panel de MapTiler
   (Account → API keys → Allowed HTTP origins), por ejemplo:
     - http://127.0.0.1:5501   (Live Server, ver .vscode/settings.json)
     - http://localhost:5501
     - el dominio de producción
   ============================================ */

/** Proveedor del mapa base (teselas raster XYZ para Leaflet 1.9.4). */
export const CONFIG_MAPAS = Object.freeze({
  proveedor: 'maptiler',
  // Clave pública de MapTiler. Vacía ('') → el mapa base no se carga y el directorio sigue disponible.
  claveApi: '6wI4iPmEWW4sXuH8ggvQ',
  // Estilo oscuro de MapTiler (id de https://api.maptiler.com/maps/{estilo}/).
  estilo: 'dataviz-dark',
  // Las teselas raster recomendadas por MapTiler son de 512 px: Leaflet necesita
  // tileSize 512 y zoomOffset -1 (si cambias a /256/ usa tileSize 256 y zoomOffset 0).
  tamanoTesela: 512,
  zoomMinimo: 1,
  zoomMaximo: 20,
  // Respaldo OpenStreetMap si MapTiler falta o rechaza la clave. Solo desarrollo/staging (lo activa el
  // empaquetado de staging); en producción debe quedar en false por la política de uso de OpenStreetMap.
  respaldoDesarrollo: false,
});

/**
 * Datos comerciales de AutoTech que SOLO el propietario puede validar.
 * Mientras un valor sea null la página dice honestamente que falta configurarlo;
 * no se inventan políticas, plazos, teléfonos ni afiliaciones.
 *
 * Pendiente de configurar por el propietario:
 *   - politicaGarantia: { resumen, plazoDias, condiciones[] } validada por AutoTech.
 *   - contacto: { telefono, whatsapp, correo, direccion, horario } reales de AutoTech.
 *     (Los teléfonos de las sucursales semilla de Supabase NO son soporte de AutoTech.)
 *   - urlPrivacidad / urlTerminos: URL (o ruta) de los documentos legales publicados.
 */
export const CONFIG_NEGOCIO = Object.freeze({
  politicaGarantia: null,
  contacto: Object.freeze({
    telefono: null,
    whatsapp: null,
    correo: null,
    direccion: null,
    horario: null,
  }),
  urlPrivacidad: null,
  urlTerminos: null,
});

/**
 * Módulos que dependen de servicios con costo o claves propias por entorno. El empaquetado de staging apaga el
 * asesor IA salvo que se construya con AUTOTECH_ASESOR_IA=activo (requiere su propia Edge Function, clave y tope).
 */
export const CONFIG_FUNCIONES = Object.freeze({ asesorIA: true });

export const CONFIG_SUPABASE = Object.freeze({ url: 'https://uiizllxjrsstefjesmny.supabase.co', claveAnonima: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InVpaXpsbHhqcnNzdGVmamVzbW55Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODkwOTQ5MDYsImV4cCI6MjEwNDY3MDkwNn0.NwIZf1pwpDUpEfdP7_Gb0D4rlC-EpmMKp14dsByAyqc' });
export const entorno = 'produccion';

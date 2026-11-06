import { conDisparador } from '../../dialogos.js';
export function simularDialogos(confirmacion = () => true, texto = () => '') {
  return {
    conDisparador,
    confirmar: async opciones => confirmacion(opciones.mensaje, opciones),
    solicitarTexto: async opciones => texto(opciones.etiqueta, opciones),
  };
}

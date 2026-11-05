// Síncrono y anterior a SDKs externos: el secreto sale de la URL antes del arranque.
(() => {
  const url = new URL(window.location.href);
  let token = url.searchParams.get('invitacion');
  if (url.searchParams.has('invitacion')) {
    url.searchParams.delete('invitacion');
    window.history.replaceState(window.history.state, '', url.pathname + url.search + url.hash);
  }
  window.consumirInvitacionInicial = () => {
    const pendiente = token;
    token = null;
    return pendiente;
  };
})();

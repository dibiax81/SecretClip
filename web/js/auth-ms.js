// SecretClip — return page of the Microsoft sign-in (web version): hands the code to the app window.
(() => {
  const p = Object.fromEntries(new URLSearchParams(location.search));
  if (window.opener) {
    window.opener.postMessage({ source: 'sc-ms', code: p.code, state: p.state, error: p.error, error_description: p.error_description }, location.origin);
    window.close();
  }
})();

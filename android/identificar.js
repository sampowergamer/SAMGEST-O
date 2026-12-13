/* Executado na raiz antes da sessão web. Se o Supabase escolher a raiz como
   destino de contingência, só a aba que iniciou o login Android pode devolver o código. */
(()=>{
  'use strict';
  let t=0;
  try{t=Number(sessionStorage.getItem('sam-android-inicio-v1'));}catch{}
  if(!t||Date.now()-t<0||Date.now()-t>900000)return;
  const params=new URLSearchParams(location.search);
  const codes=params.getAll('code');
  const error=params.has('error')||new URLSearchParams(location.hash.slice(1)).has('error');
  if(!error&&(codes.length!==1||!/^[A-Za-z0-9._~-]{8,512}$/.test(codes[0])))return;
  if(!['/','/index.html'].includes(location.pathname))return;
  try{sessionStorage.removeItem('sam-android-inicio-v1');}catch{}
  window.samReturningToAndroid=true;
  document.documentElement.hidden=true;
  history.replaceState(null,'','/');
  location.replace('/android/voltar/?'+(error?'error=cancelled':'code='+encodeURIComponent(codes[0])));
})();

/* O verificador PKCE permanece no Android. O navegador transporta apenas o desafio e o código. */
(()=>{
  'use strict';
  const site='https://samgestaopacoteiros.netlify.app';
  const supabase='https://bmlwbscjjonbhwyvhzmc.supabase.co';
  const marker='sam-android-inicio-v1';
  const current=new URL(location.href);
  const title=document.getElementById('titulo');
  const message=document.getElementById('mensagem');
  const open=document.getElementById('abrir');
  const clear=()=>{try{sessionStorage.removeItem(marker);}catch{}};
  history.replaceState(null,'',current.pathname);
  function invalid(){
    title.textContent='Entre pelo aplicativo';
    message.textContent='Volte ao SAM Gestão e toque em Continuar com Google para tentar de novo.';
  }
  if(current.origin!==site){invalid();return;}
  if(current.pathname==='/android/iniciar/'){
    const challenge=current.hash.slice(1);
    if(!/^[A-Za-z0-9_-]{43}$/.test(challenge))return invalid();
    try{sessionStorage.setItem(marker,String(Date.now()));}catch{}
    const login=new URL('/auth/v1/authorize',supabase);
    login.searchParams.set('provider','google');
    login.searchParams.set('redirect_to',site+'/android/voltar/');
    login.searchParams.set('code_challenge_method','s256');
    login.searchParams.set('code_challenge',challenge);
    location.replace(login.href);
    return;
  }
  clear();
  const payment=current.pathname==='/android/pagamento/';
  if(!payment&&current.pathname!=='/android/voltar/')return invalid();
  const params=current.searchParams,hash=new URLSearchParams(current.hash.slice(1));
  const error=params.has('error')||hash.has('error');
  const codes=params.getAll('code');
  if(!payment&&!error&&(codes.length!==1||!/^[A-Za-z0-9._~-]{8,512}$/.test(codes[0])))return invalid();
  const path=payment?'pagamento/voltar':'login/callback?'+(error?'error=cancelled':'code='+encodeURIComponent(codes[0]));
  title.textContent=payment?'Confira a assinatura no app':error?'Entrada interrompida':'Voltando ao SAM Gestão';
  message.textContent='Se o navegador pedir sua confirmação, toque no botão abaixo.';
  // Usa sempre o pacote fixo, sem aceitar URLs, tokens ou destinos da consulta.
  open.href='br.com.samgestao.app://'+path;
  open.hidden=false;
  if(/Android/i.test(navigator.userAgent)){
    location.replace('intent://'+path+'#Intent;scheme=br.com.samgestao.app;package=br.com.samgestao.app;end');
  }
})();

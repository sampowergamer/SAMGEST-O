/* Sessão compartilhada pela tela de assinatura, pelo ADM e pela consulta de usuários. */
(() => {
  'use strict';
  const again=()=>new Error('Abra sua conta novamente para continuar.');
  let refreshing;
  async function current(uid){
    const {data,error}=await db.auth.getSession();
    if(error||!uid||data?.session?.user?.id!==uid||!data.session.access_token)throw again();
    return data.session;
  }
  async function renew(previous,uid){
    const now=await current(uid);
    if(now.access_token!==previous.access_token)return now;
    if(!refreshing)refreshing=db.auth.refreshSession().finally(()=>{refreshing=null;});
    const {data,error}=await refreshing;
    if(error||!data?.session?.access_token||data.session.user?.id!==uid)throw again();
    return data.session;
  }
  async function call(name,body,query=''){
    if(!['billing','mp-admin'].includes(name))throw new Error('Operação desconhecida.');
    const uid=session?.user?.id;
    let token=await current(uid),renewed=false;
    if(token.expires_at && token.expires_at*1000<Date.now()+45000){
      token=await renew(token,uid);renewed=true;
    }
    while(true){
      if(session?.user?.id!==uid)throw again();
      let response,out;
      try{
        response=await fetch('/.netlify/functions/'+name+query,{
          method:body?'POST':'GET',cache:'no-store',redirect:'error',credentials:'omit',
          referrerPolicy:'strict-origin',headers:{Authorization:'Bearer '+token.access_token,
            ...(body?{'Content-Type':'application/json'}:{})},
          body:body?JSON.stringify(body):undefined,signal:AbortSignal.timeout(30000)
        });
      }catch{throw new Error('Sem resposta do servidor. Atualize a situação antes de repetir.');}
      try{out=await response.json();}catch{throw new Error('Confira se a versão 2.3.2 foi publicada com as funções do servidor.');}
      if(session?.user?.id!==uid)throw again();
      if(response.ok)return out;
      // Repetir só quando a autenticação falhou antes de executar qualquer operação.
      if(response.status===401&&out.code==='session_expired'&&!renewed){
        token=await renew(token,uid);renewed=true;continue;
      }
      const error=new Error(out.error||'Não foi possível concluir a operação.');
      error.code=out.code; throw error;
    }
  }
  window.SamApi={billing:(body,query)=>call('billing',body,query),panel:body=>call('mp-admin',body)};
})();

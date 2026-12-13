'use strict';
// Apenas GET e verificações públicas. Nenhum token, usuário ou pagamento é enviado.
const fingerprint=require('../android/assetlinks.json')[0].target.sha256_cert_fingerprints[0];
const base='https://samgestaopacoteiros.netlify.app';
async function check(path,test,success,failure){
  try{
    const r=await fetch(base+path,{cache:'no-store',signal:AbortSignal.timeout(12000)});
    const body=await r.text();
    if(!test(r,body))throw new Error(failure+' (HTTP '+r.status+')');
    console.log('OK • '+success);
  }catch(e){console.error('Pendente • '+e.message);process.exitCode=1;}
}
(async()=>{
  await check('/.well-known/assetlinks.json',(r,s)=>r.ok&&!r.redirected&&r.headers.get('content-type')?.includes('application/json')&&JSON.parse(s).some(x=>x.target?.package_name==='br.com.samgestao.app'&&x.target.sha256_cert_fingerprints?.includes(fingerprint)),'Vínculo Android publicado','Publicar a associação do Android');
  for(const path of ['iniciar','voltar','pagamento'])await check('/android/'+path+'/',(r,s)=>r.ok&&s.includes('sam-android-pkce-v1'),'Rota Android '+path,'Publicar a rota Android '+path);
  await check('/',(r,s)=>r.ok&&s.includes('id="mpWebhook"')&&s.includes('ATUALIZAÇÃO 2.3.2'),'Página 2.3.2 publicada','Publicar a página da versão 2.3.2');
  await check('/.netlify/functions/mercadopago-webhook',(r,s)=>r.ok&&JSON.parse(s).version==='2.3.2','Webhook instalado','Publicar o webhook');
  await check('/.netlify/functions/billing',(r,s)=>r.status===401&&!!JSON.parse(s).error,'Cobrança exige login','Conferir a função billing e a chave do Supabase');
  await check('/.netlify/functions/mp-admin',(r,s)=>r.status===401&&JSON.parse(s).code==='login_required','Painel de chaves exige login','Publicar a função mp-admin');
  console.log('Confirme a conta no painel e aguarde uma notificação real. A instalação sozinha não confirma uma venda.');
})();

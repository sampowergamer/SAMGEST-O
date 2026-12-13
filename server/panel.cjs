'use strict';
const {PublicError,bodyOf,headers,upstream,privateHeaders,validPrivateKey,ownerSession,wrongService}=require('./access.cjs');
const {conflict}=require('./secure-store.cjs');
const project=require('./project.json');
const mask=seller=>seller?'•••• '+String(seller).slice(-4):null;
const field=(value,max)=>{
  if (value==null) return '';
  if (typeof value!=='string'||value.length>max||/[^\x21-\x7e]/.test(value.trim()))
    throw new PublicError(400,'Cole somente o valor de cada chave, sem espaços internos.','field_error');
  return value.trim();
};
const valueOf=v=>String(v||'').trim().replace(/^(['"])(.*)\1$/,'$2').trim();
function effective(env,state){
  const pair=state.active;
  return {...env,SUPABASE_URL:project.url,SUPABASE_ANON_KEY:project.publicKey,APP_URL:project.site,
    SUPABASE_SERVICE_ROLE_KEY:state.service||valueOf(env.SUPABASE_SERVICE_ROLE_KEY),
    MERCADO_PAGO_ACCESS_TOKEN:pair?.token||valueOf(env.MERCADO_PAGO_ACCESS_TOKEN),
    MERCADO_PAGO_WEBHOOK_SECRET:pair?.secret||valueOf(env.MERCADO_PAGO_WEBHOOK_SECRET),
    MP_MODE:pair?'production':valueOf(env.MP_MODE)||'production',
    SAM_SELLER:pair?.seller||''};
}
async function database(key,uid,request){
  if(!key) throw new PublicError(503,'Adicione a chave de servidor do Supabase abaixo.','missing_database_config');
  if(!validPrivateKey(key)) throw new PublicError(503,'Use Secret keys ou service_role do projeto SAM Gestão. A chave pública não serve para esta conexão.','database_key');
  const read=path=>upstream(request,project.url+'/rest/v1/'+path,{headers:privateHeaders(key)},'database');
  const match=await read('sam22_owners?select=user_id&user_id=eq.'+uid+'&limit=1');
  if(!Array.isArray(match)||match[0]?.user_id!==uid) throw wrongService();
  const config=await read('sam22_platform_settings?select=mp_last_webhook_at&id=eq.true&limit=1');
  if(!config?.[0]) throw wrongService();
  return config[0];
}
async function account(token,request){
  if(!token||!/^APP_USR-[A-Za-z0-9_-]+$/.test(token))
    throw new PublicError(400,'Use o Access Token de produção da conta brasileira que vai receber.','token_required');
  const m=await upstream(request,'https://api.mercadopago.com/users/me',{headers:{Authorization:'Bearer '+token}},'mercadopago');
  if(!/^\d{1,24}$/.test(String(m?.id))||m.site_id!=='MLB'||m.test_user===true||m.tags?.includes('test_user'))
    throw new PublicError(409,'Confira a conta recebedora. Use uma conta brasileira de produção.','merchant_required');
  return String(m.id);
}
async function preventSwitch(snap,active,key,token,seller,request) {
  if(token===active.MERCADO_PAGO_ACCESS_TOKEN || seller===snap.state.active?.seller) return;
  const rows=await upstream(request,project.url+'/rest/v1/sam22_checkouts?select=id&status=in.(creating,pending,authorized,paused)&limit=1',
    {headers:privateHeaders(key)},'database');
  if(Array.isArray(rows)&&rows.length===0) return;
  let prior=snap.state.active?.seller;
  if(!prior&&active.MERCADO_PAGO_ACCESS_TOKEN){
    try{prior=await account(active.MERCADO_PAGO_ACCESS_TOKEN,request);}catch{}
  }
  if(seller!==prior)throw new PublicError(409,'Há assinaturas em andamento. Para preservá-las, use credenciais da mesma conta recebedora.','merchant_conflict');
}
function describe(state,env,db,problem=null){
  const merged=effective(env,state);
  return {revision:state.revision,service_ok:!!db,service_issue:problem,origin:state.active?'painel':'servidor',
    token_present:/^APP_USR-[A-Za-z0-9_-]+$/.test(merged.MERCADO_PAGO_ACCESS_TOKEN),
    secret_present:!!merged.MERCADO_PAGO_WEBHOOK_SECRET,
    seller:mask(state.active?.seller),verified_at:state.active?.verifiedAt||null,
    checked_at:state.active?.checkedAt||null,last_webhook_at:db?.mp_last_webhook_at||null,
    webhook_url:project.site+'/.netlify/functions/mercadopago-webhook'};
}
async function panel(event,{store,env,request}) {
  if (event.httpMethod!=='POST')throw new PublicError(405,'Use o painel de administração.','method');
  const h=headers(event);
  if(h.origin!==project.site||(h['sec-fetch-site'] && h['sec-fetch-site']!=='same-origin')||
     !/^application\/json(?:\s*;|$)/i.test(h['content-type']||''))
    throw new PublicError(403,'Use o painel no endereço principal do SAM Gestão.','origin');
  // Mesmo com uma chave de serviço incorreta, o Supabase pode validar o ADM pelo JWT.
  const {uid}=await ownerSession(event,request);
  const b=bodyOf(event);
  if(!['status','verify','save','service'].includes(b.action))throw new PublicError(400,'Ação inválida.');
  const snap=await store.read(), st=snap.state, active=effective(env,st);
  if(['save','service'].includes(b.action)&&b.revision!==st.revision)throw conflict();
  if(b.action==='status'){
    try {return describe(st,env,await database(active.SUPABASE_SERVICE_ROLE_KEY,uid,request));}
    catch(e) {if(e instanceof PublicError)return describe(st,env,null,e.message);throw e;}
  }
  const change=field(b.service_key,3000);
  const key=change||active.SUPABASE_SERVICE_ROLE_KEY;
  const db=await database(key,uid,request);
  if(b.action==='service'){
    if(!change)throw new PublicError(400,'Cole a nova chave de servidor.','missing_database_config');
    const next=await store.write(snap,{service:change});
    return describe(next,env,db);
  }
  const token=field(b.access_token,1500)||active.MERCADO_PAGO_ACCESS_TOKEN;
  const secret=field(b.webhook_secret,600)||active.MERCADO_PAGO_WEBHOOK_SECRET;
  if(b.action==='save'&&(!secret||secret.length<8||/^(?:sb_|APP_USR-|TEST-|Bearer |eyJ)/i.test(secret)))
    throw new PublicError(400,'Cole a assinatura secreta que aparece em Webhooks no Mercado Pago.','webhook_required');
  if(/^(?:sb_|eyJ|Bearer )/i.test(token)||(token&&token===secret))
    throw new PublicError(400,'Confira os campos do Mercado Pago. A assinatura e o Access Token são diferentes.','token_required');
  const seller=await account(token,request);
  // Consulta sem criação ou alteração de assinatura. Não devolva a lista ao navegador.
  const permission=await upstream(request,'https://api.mercadopago.com/preapproval/search?status=authorized&limit=1&offset=0',
    {headers:{Authorization:'Bearer '+token}},'mercadopago');
  if(!Array.isArray(permission?.results))throw new PublicError(502,'O Mercado Pago não confirmou a consulta de assinaturas. Confira a aplicação.','subscriptions_unavailable');
  if(b.action==='verify')return {checked:true,seller:mask(seller)};
  await preventSwitch(snap,active,key,token,seller,request);
  const same=token===st.active?.token&&secret===st.active?.secret&&seller===st.active?.seller;
  const pair={token,secret,seller,checkedAt:new Date().toISOString(),verifiedAt:same?st.active.verifiedAt:null};
  const next=await store.write(snap,{...(change?{service:change}:{}),active:pair});
  return describe(next,env,db);
}
module.exports={effective,panel};

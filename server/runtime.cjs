'use strict';
const project=require('./project.json');
const mp=require('./mercadopago.cjs');
const {json,PublicError,validPrivateKey,wrongService,ownerSession,upstream,userHeaders}=require('./access.cjs');
const {makeStore}=require('./secure-store.cjs');
const {panel,effective}=require('./panel.cjs');
const reply=result=>new Response(result.body,{status:result.statusCode,headers:result.headers});
async function webhook(event,env,request,store,snap){
  const active=effective(env,snap.state);
  const r=await mp.makeHandler('webhook',active,request)(event);
  // A confirmação pertence à versão que assinou o evento, nunca a uma chave nova.
  const pair=snap.state.active;
  if(pair&&!pair.verifiedAt&&r.statusCode===200&&JSON.parse(r.body).confirmed===true){
    try{await store.write(snap,{active:{...pair,verifiedAt:new Date().toISOString()}});}
    catch(e){if(e.code!=='configuration_changed')throw e;}
  }
  return r;
}
function handler(action, deps={}) {
  return async function handle(req,context){
    try{
      const env=deps.env||process.env, request=deps.request||global.fetch, store=deps.store||makeStore();
      const u=new URL(req.url);
      if(action==='webhook'&&req.method==='GET')return reply(await mp.makeHandler('webhook')({httpMethod:'GET'}));
      // Nenhum segredo de produção pode ser usado por uma prévia ou em outro domínio.
      if(u.origin!==project.site||(context?.deploy?.context && context.deploy.context!=='production'))
        throw new PublicError(403,'Abra o site publicado do SAM Gestão.','production_only');
      const h=Object.fromEntries(req.headers);
      if(!['GET','POST'].includes(req.method)||(action==='webhook'&&req.method!=='POST'))throw new PublicError(405,'Método não permitido.','method');
      if(['billing','panel'].includes(action)&&!h.authorization)
        throw new PublicError(401,'Entre na sua conta para continuar.','login_required');
      if(action==='webhook'&&(!h['x-signature']||!h['x-request-id']))throw new PublicError(401,'Notificação sem assinatura válida.','invalid_signature');
      if(action==='webhook'&&['data.id','type'].some(k=>u.searchParams.getAll(k).length>1))
        throw new PublicError(400,'Parâmetros de notificação inválidos.','notification_query');
      const max=action==='stripe'?1024*1024:12000;
      if(Number(h['content-length'])>max)throw new PublicError(413,'Solicitação muito grande.');
      const body=req.method==='POST'?await req.text():'';
      if(Buffer.byteLength(body)>max) throw new PublicError(413,'Solicitação muito grande.');
      const event={httpMethod:req.method,headers:h,queryStringParameters:Object.fromEntries(u.searchParams),body};
      if(action==='panel')return reply(json(200,await panel(event,{env,request,store})));
      if(action==='billing'&&req.method==='GET'&&u.searchParams.get('action')==='admin-users'){
        // A listagem continua disponível se for necessário corrigir a chave privada.
        const {jwt}=await ownerSession(event,request);
        const p_search=String(u.searchParams.get('search')||'').slice(0,150);
        const p_offset=Math.max(0,parseInt(u.searchParams.get('offset')||'0',10)||0);
        const result=await upstream(request,project.url+'/rest/v1/rpc/sam23_admin_users',{
          method:'POST',headers:{...userHeaders(project.publicKey,jwt),'Content-Type':'application/json'},
          body:JSON.stringify({p_search,p_offset})
        },'user_query');
        return reply(json(200,result));
      }
      const snap=await store.read();
      if(action==='webhook')return reply(await webhook(event,env,request,store,snap));
      const config=effective(env,snap.state);
      if(!validPrivateKey(config.SUPABASE_SERVICE_ROLE_KEY))throw wrongService();
      if(action==='stripe'){
        return reply(await require('./billing.cjs').makeHandler('webhook',config,request)(event));
      }
      return reply(await mp.makeHandler('billing',config,request)(event));
    }catch(e){
      const err=e instanceof PublicError?e:new PublicError(500,'Não foi possível concluir. Confira a situação antes de repetir.','internal_error');
      return reply(json(err.status,{error:err.message,code:err.code}));
    }
  };
}
module.exports={handler};

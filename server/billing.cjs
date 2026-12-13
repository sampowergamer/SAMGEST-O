'use strict';
const { userHeaders, privateHeaders }=require('./access.cjs');
const project=require('./project.json');
const Stripe=require('stripe');
const {randomBytes}=require('node:crypto');
const API_VERSION='2026-11-18.endive';
const OPEN=['creating','open','complete','trialing','active','past_due','unpaid','incomplete','paused'];
const SUB_EVENTS=new Set(['customer.subscription.created','customer.subscription.updated','customer.subscription.deleted','customer.subscription.paused','customer.subscription.resumed']);
const CHECKOUT_EVENTS=new Set(['checkout.session.completed','checkout.session.async_payment_succeeded','checkout.session.async_payment_failed','checkout.session.expired']);
const INVOICE_EVENTS=new Set(['invoice.paid','invoice.payment_failed','invoice.payment_action_required']);
const RISK_EVENTS=new Set(['charge.refunded','charge.dispute.created','radar.early_fraud_warning.created']);
const id=x=>typeof x==='string'?x:x?.id;
const cents=x=>Math.round(Number(x)*100);
const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(x);
const header=e=>Object.fromEntries(Object.entries(e.headers||{}).map(([k,v])=>[k.toLowerCase(),v]));
class PublicError extends Error{constructor(status,message,code='request_failed'){super(message);this.status=status;this.code=code;}}
const reply=(statusCode,body)=>({statusCode,headers:{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'},body:JSON.stringify(body)});
function rawBody(e){return e.isBase64Encoded?Buffer.from(e.body||'','base64'):Buffer.from(e.body||'','utf8');}
function parse(e){const raw=rawBody(e);if(raw.length>12000)throw new PublicError(413,'Solicitação muito grande.');try{const b=JSON.parse(raw.toString()||'{}');if(!b||Array.isArray(b)||typeof b!=='object')throw 0;return b;}catch{throw new PublicError(400,'Solicitação inválida.');}}
function validStripeURL(value,portal=false){try{const u=new URL(value);return u.protocol==='https:'&&!u.username&&!u.password&&u.hostname===(portal?'billing.stripe.com':'checkout.stripe.com');}catch{return false;}}
function trialParams(until,now=Date.now()){
 const end=Math.floor(Date.parse(until)/1000),current=Math.floor(now/1000);
 if(!Number.isFinite(end)||end<=current)return {};
 if(end-current>172800+3600)return {trial_end:end};
 // Checkout exige 48 h para trial_end. O início do ciclo sem rateio preserva o prazo menor.
 if(end-current<3600)throw new PublicError(409,'Seu teste está nas últimas horas. Aguarde o término para contratar sem antecipar a cobrança.');
 return {billing_cycle_anchor:end,proration_behavior:'none'};
}
function config(env){
 const base=String(env.SUPABASE_URL||'').replace(/\/$/,'');
 if(!/^https:\/\/[a-z0-9-]+\.supabase\.co$/.test(base)||!env.SUPABASE_SERVICE_ROLE_KEY)throw new PublicError(503,'O serviço de assinatura está sendo configurado.','database_config');
 let url;try{url=new URL(env.APP_URL);if(url.protocol!=='https:'||url.username||url.password||url.search||url.hash)throw 0;}catch{url=null;}
 return {base,key:env.SUPABASE_SERVICE_ROLE_KEY,url:url?.origin,apiKey:env.STRIPE_RESTRICTED_KEY||env.STRIPE_SECRET_KEY,
  secret:env.STRIPE_WEBHOOK_SECRET,live:env.STRIPE_MODE==='production',mode:env.STRIPE_MODE||'test'};
}
const ready=c=>!!(c.url&&c.secret&&c.apiKey&&['test','production'].includes(c.mode)&&new RegExp('^[rs]k_'+(c.live?'live':'test')+'_').test(c.apiKey));
function createService(env=process.env,request=global.fetch,injectedStripe){
 const c=config(env);let sdk=injectedStripe;
 function stripe(){if(!ready(c))throw new PublicError(503,'A assinatura Stripe ainda está sendo configurada.','stripe_config');return sdk||=(new Stripe(c.apiKey,{apiVersion:API_VERSION,maxNetworkRetries:1,timeout:12000}));}
 async function fetchJSON(url,options={}){
  let r;try{r=await request(url,{...options,signal:AbortSignal.timeout(12000)});}catch{throw new PublicError(503,'Serviço temporariamente indisponível. Tente novamente.','database_connection');}
  let data;try{data=await r.json();}catch{data=null;}
  if(!r.ok)throw new PublicError(r.status===401?401:502,r.status===401?'Entre novamente na sua conta.':'Não foi possível concluir a operação. Tente novamente.','database_'+r.status);return data;
 }
 const db=(path,options={},jwt)=>fetchJSON(c.base+'/rest/v1/'+path,{...options,headers:{...(jwt?userHeaders(env.SUPABASE_ANON_KEY||project.publicKey,jwt):privateHeaders(c.key)),'Content-Type':'application/json',Prefer:'return=representation',...options.headers}});
 const rpc=(name,p={},jwt)=>db('rpc/'+name,{method:'POST',body:JSON.stringify(p)},jwt);
 const one=async(table,query)=>(await db(table+'?'+query+'&limit=1'))?.[0]||null;
 const patch=(key,p)=>db('sam23_stripe_checkouts?id=eq.'+key,{method:'PATCH',body:JSON.stringify({...p,updated_at:new Date().toISOString()})});
 const modeQuery='&livemode=eq.'+c.live;
 const currentCheckout=user=>one('sam23_stripe_checkouts','user_id=eq.'+user+modeQuery+'&order=created_at.desc');
 const openCheckout=user=>one('sam23_stripe_checkouts','user_id=eq.'+user+modeQuery+'&status=in.('+OPEN.join(',')+')&order=created_at.desc');
 const legacy=user=>one('sam22_checkouts','user_id=eq.'+user+'&status=in.(creating,pending,authorized,paused)&order=created_at.desc');
 function mode(object){if(object?.livemode!==c.live)throw new PublicError(409,'O ambiente da cobrança precisa ser conferido.','mode_mismatch');}
 async function auth(e){const token=/^Bearer (\S+)$/i.exec(header(e).authorization||'')?.[1];if(!token)throw new PublicError(401,'Entre na sua conta.');
  const user=await fetchJSON(c.base+'/auth/v1/user',{headers:userHeaders(env.SUPABASE_ANON_KEY||project.publicKey,token)});
  if(!uuid(user?.id)||!user.email_confirmed_at)throw new PublicError(403,'Confirme o e-mail da sua conta.');return {user,jwt:token};}
 async function customerFor(user){
  let customer=await one('sam23_stripe_customers','user_id=eq.'+user.id+modeQuery);if(customer)return customer.customer_id;
  const remote=await stripe().customers.create({description:'Cliente SAM GESTÃO'},{idempotencyKey:'sam-gestao-customer-'+user.id});mode(remote);
  await db('sam23_stripe_customers?on_conflict=user_id,livemode',{method:'POST',headers:{Prefer:'resolution=merge-duplicates,return=representation'},body:JSON.stringify({user_id:user.id,livemode:c.live,customer_id:remote.id})});return remote.id;
 }
 async function priceMatches(priceId,amount,requireActive=false){const p=await stripe().prices.retrieve(priceId);mode(p);
  if((requireActive&&!p.active)||p.currency!=='brl'||p.unit_amount!==cents(amount)||p.recurring?.interval!=='month'||p.recurring?.interval_count!==1)throw new PublicError(409,'O valor mensal precisa ser conferido.','price_mismatch');return p;}
 async function acceptSession(session){
  mode(session);const row=await one('sam23_stripe_checkouts','session_id=eq.'+session.id+modeQuery);
  if(!row)return null;
  if(id(session.customer)!==row.customer_id||session.client_reference_id!==row.id||session.mode!=='subscription')throw new PublicError(409,'Checkout divergente.','session_mismatch');
  const subId=id(session.subscription);
  if(row.subscription_id&&subId!==row.subscription_id)throw new PublicError(409,'Assinatura divergente.');
  if(session.status==='expired'){await patch(row.id,{status:'expired',checkout_url:null});return {...row,status:'expired'};}
  await patch(row.id,{...(subId?{subscription_id:subId}:{}),status:session.status==='complete'?'complete':'open'});
  return {...row,subscription_id:subId||null};
 }
 async function acceptSubscription(sub){
  mode(sub);const owner=await one('sam23_stripe_customers','customer_id=eq.'+id(sub.customer)+modeQuery);if(!owner)return null;
  let row=await one('sam23_stripe_checkouts','subscription_id=eq.'+sub.id+modeQuery);
  if(!row){row=await openCheckout(owner.user_id);if(!row?.session_id)throw new PublicError(503,'Assinatura aguardando vinculação.','subscription_not_bound');
   const session=await stripe().checkout.sessions.retrieve(row.session_id);await acceptSession(session);
   if(id(session.subscription)!==sub.id)throw new PublicError(503,'Assinatura aguardando checkout.','subscription_not_bound');}
  const items=sub.items?.data||[],item=items[0];
  if(row.user_id!==owner.user_id||row.customer_id!==id(sub.customer)||items.length!==1||item.quantity!==1||id(item.price)!==row.price_id)throw new PublicError(409,'Assinatura divergente.','subscription_mismatch');
  await priceMatches(row.price_id,row.amount);
  await patch(row.id,{subscription_id:sub.id,status:sub.status,cancel_at_period_end:!!sub.cancel_at_period_end||!!sub.cancel_at});
  return {...row,subscription_id:sub.id,status:sub.status,cancel_at_period_end:!!sub.cancel_at_period_end||!!sub.cancel_at};
 }
 async function listAll(resource,params){let all=[],last;
  for(;;){const page=await resource.list({...params,limit:100,...(last?{starting_after:last}:{})});all.push(...page.data);
   if(!page.has_more||!page.data.length)return all;last=page.data.at(-1).id;}
 }
 const invoiceSub=invoice=>invoice.parent?.type==='subscription_details'?id(invoice.parent.subscription_details?.subscription):null;
 async function risk(invoice,row,reason,eventId){
  await db('sam23_stripe_risks?on_conflict=invoice_id',{method:'POST',headers:{Prefer:'resolution=merge-duplicates,return=representation'},
   body:JSON.stringify({invoice_id:invoice.id,user_id:row.user_id,reason,event_id:eventId})});
 }
 async function acceptInvoice(invoice,eventId='reconciliation'){
  mode(invoice);const subId=invoiceSub(invoice);if(!subId)return;
  const sub=await stripe().subscriptions.retrieve(subId),row=await acceptSubscription(sub);if(!row)return;
  if(id(invoice.customer)!==row.customer_id)throw new PublicError(409,'Cliente da fatura divergente.');
  // Fatura de teste gratuito/ciclo sem rateio não concede um mês pago.
  if(invoice.total===0)return;
  if(invoice.currency!=='brl'||invoice.total!==cents(row.amount)||invoice.amount_due!==cents(row.amount))throw new PublicError(409,'Valor da fatura divergente.','invoice_mismatch');
  const lines=await listAll({list:p=>stripe().invoices.listLineItems(invoice.id,p)},{});
  const billed=lines.filter(line=>id(line.pricing?.price_details?.price)===row.price_id&&line.quantity===1&&!line.parent?.subscription_item_details?.proration);
  if(billed.length!==1||lines.length!==1)throw new PublicError(409,'Itens de fatura divergentes.','invoice_lines');
  const end=billed[0].period?.end;if(!Number.isInteger(end))throw new PublicError(409,'Período de fatura inválido.');
  let paid=invoice.status==='paid'&&invoice.amount_paid===cents(row.amount)&&!invoice.paid_out_of_band;
  if(paid){
   const payments=await listAll(stripe().invoicePayments,{invoice:invoice.id,status:'paid'});let funded=false;
   for(const entry of payments){
    const piId=entry.payment?.type==='payment_intent'?id(entry.payment.payment_intent):null;if(!piId)continue;
    const pi=await stripe().paymentIntents.retrieve(piId,{expand:['latest_charge']});mode(pi);
    if(pi.status==='succeeded'&&pi.currency==='brl'&&pi.amount_received>=cents(row.amount))funded=true;
    const charge=typeof pi.latest_charge==='object'?pi.latest_charge:pi.latest_charge?await stripe().charges.retrieve(pi.latest_charge):null;
    if(charge&&(charge.disputed||charge.refunded||charge.amount_refunded>0))await risk(invoice,row,charge.disputed?'disputed':'refunded',eventId);
   }
   paid=funded;
  }
  await rpc('sam23_record_invoice',{p_checkout:row.id,p_invoice:invoice.id,p_status:paid?'paid':invoice.status==='paid'?'unconfirmed':invoice.status,
   p_amount:Number(row.amount),p_currency:invoice.currency,p_end:new Date(end*1000).toISOString()});
  if(paid)await rpc('sam23_award_referral',{p_invoice:invoice.id});
 }
 async function sync(row){
  if(!row)return;
  if(row.session_id){const s=await stripe().checkout.sessions.retrieve(row.session_id);row=await acceptSession(s);}
  if(!row?.subscription_id)return;
  await acceptSubscription(await stripe().subscriptions.retrieve(row.subscription_id));
  const invoices=await stripe().invoices.list({subscription:row.subscription_id,limit:20});for(const invoice of invoices.data)await acceptInvoice(invoice);
 }
 async function status(jwt,user){const a=await rpc('sam22_access_status',{},jwt),row=await currentCheckout(user.id),old=await legacy(user.id),settings=await one('sam22_platform_settings','id=eq.true');
  return {...a,checkout_ready:ready(c)&&!!settings?.stripe_price_id&&settings.stripe_livemode===c.live,payment_mode:c.mode,billing_provider:'stripe',portal_ready:ready(c)&&!!row?.customer_id,
   ...(a.is_owner?{stripe_setup:{api_key_configured:!!c.apiKey,webhook_configured:!!c.secret,app_url_configured:!!c.url,mode:c.mode}}:{}),
   subscription:row?{status:row.status,amount:row.amount,cancel_at_period_end:row.cancel_at_period_end}:null,
   legacy_subscription:old?{status:old.status}:null};}
 async function billing(e){
  if(!['GET','POST'].includes(e.httpMethod))throw new PublicError(405,'Método não permitido.');const {user,jwt}=await auth(e);
  if(e.httpMethod==='GET'){
   if(e.queryStringParameters?.action==='admin-users')return rpc('sam23_admin_users',{p_search:String(e.queryStringParameters.search||'').slice(0,150),p_offset:Math.max(0,parseInt(e.queryStringParameters.offset)||0)},jwt);
   return status(jwt,user);
  }
  const b=parse(e);
  if(b.action==='referral-settings')return rpc('sam24_configure_referrals',{p_enabled:b.enabled,p_reward:Number(b.reward),p_title:b.title},jwt);
  if(b.action==='referral-paid')return rpc('sam23_mark_referral_paid',{p_reward:b.reward_id},jwt);
  if(b.action==='settings'){
   if(!await one('sam22_owners','user_id=eq.'+user.id))throw new PublicError(403,'Configuração exclusiva do responsável.');
   if(!Number.isFinite(b.monthly_price)||b.monthly_price<0.01||b.monthly_price>99999||typeof b.enabled!=='boolean')throw new PublicError(400,'Informe uma mensalidade válida.');
   const settings=await one('sam22_platform_settings','id=eq.true');
   if(b.plan_title!==undefined&&typeof b.plan_title!=='string')throw new PublicError(400,'Informe um título válido.');
   const planTitle=typeof b.plan_title==='string'?b.plan_title.trim():settings.subscription_title||'SAM GESTÃO — Plano mensal';
   if(!planTitle||planTitle.length>80)throw new PublicError(400,'Informe um título de 1 a 80 caracteres.');
   if(!b.enabled){await rpc('sam24_set_plan_title',{p_title:planTitle},jwt);await rpc('sam22_configure_billing',{p_price:b.monthly_price,p_enabled:false});return status(jwt,user);}
   let productId=settings.stripe_livemode===c.live?settings.stripe_product_id:null;
   if(!productId){const p=await stripe().products.create({name:'SAM GESTÃO — Plano mensal'},{idempotencyKey:'sam-gestao-monthly-product'});mode(p);productId=p.id;}
   await stripe().products.update(productId,{name:planTitle});
   const p=await stripe().prices.create({product:productId,unit_amount:cents(b.monthly_price),currency:'brl',recurring:{interval:'month'}},
    {idempotencyKey:'sam-gestao-price-'+productId+'-'+cents(b.monthly_price)});mode(p);
   await rpc('sam23_configure_stripe',{p_price:Number(b.monthly_price),p_product:productId,p_price_id:p.id,p_enabled:b.enabled,p_live:c.live});
   await rpc('sam24_set_plan_title',{p_title:planTitle},jwt);return status(jwt,user);
  }
  const row=await openCheckout(user.id);
  if(b.action==='checkout'){
   if(await one('sam22_owners','user_id=eq.'+user.id))throw new PublicError(403,'A conta principal do ADM é gratuita e não precisa contratar assinatura.');
   const settings=await one('sam22_platform_settings','id=eq.true');
   if(!settings?.billing_enabled||!settings.stripe_price_id||settings.stripe_livemode!==c.live||!ready(c))throw new PublicError(503,'As assinaturas Stripe ainda não foram liberadas.');
   if(await legacy(user.id))throw new PublicError(409,'Cancele a renovação anterior antes de contratar pela Stripe. O período já pago será preservado.');
   if(b.accepted!==true||cents(b.expected_price)!==cents(row?.amount??settings.monthly_price))throw new PublicError(400,'Confira o valor e autorize a assinatura mensal.');
   if(row&&row.status!=='creating'){
    await sync(row);const fresh=await currentCheckout(user.id);
    if(fresh.status==='open'&&validStripeURL(fresh.checkout_url))return {checkout_url:fresh.checkout_url};
    throw new PublicError(409,'Sua assinatura já está vinculada. Atualize a situação ou abra Gerenciar assinatura.');
   }
   const customer=await customerFor(user);
   const result=await rpc('sam23_reserve_checkout',{p_user:user.id,p_customer:customer,p_price:settings.stripe_price_id,p_amount:Number(settings.monthly_price),p_live:c.live});
   const local=result.checkout;if(result.busy)throw new PublicError(409,'Aguarde um minuto e tente continuar a assinatura.');
   await priceMatches(local.price_id,local.amount,true);
   let params=local.request_params;
   if(!params){const a=await rpc('sam22_access_status',{},jwt),until=new Date(Math.max(Date.parse(a.trial_ends_at)||0,Date.parse(a.paid_until)||0)).toISOString();
    params={mode:'subscription',customer,line_items:[{price:local.price_id,quantity:1}],client_reference_id:local.id,
     integration_identifier:'sam_gestao_'+[...randomBytes(8)].map(n=>String.fromCharCode(97+n%26)).join(''),
     subscription_data:trialParams(until),success_url:c.url+'/?subscription=returned',cancel_url:c.url+'/?subscription=cancelled'};
    await patch(local.id,{request_params:params});
   }
   const session=await stripe().checkout.sessions.create(params,{idempotencyKey:'sam-gestao-checkout-'+local.id});mode(session);
   if(!validStripeURL(session.url))throw new PublicError(502,'A Stripe não devolveu um link válido.');
   await patch(local.id,{session_id:session.id,checkout_url:session.url,status:'open'});return {checkout_url:session.url};
  }
  if(b.action==='portal'){
   const customer=await one('sam23_stripe_customers','user_id=eq.'+user.id+modeQuery);if(!customer)throw new PublicError(409,'Ainda não há assinatura Stripe nesta conta.');
   const portal=await stripe().billingPortal.sessions.create({customer:customer.customer_id,return_url:c.url+'/?subscription=returned'});
   if(!validStripeURL(portal.url,true))throw new PublicError(502,'Portal indisponível.');return {portal_url:portal.url};
  }
  if(b.action==='sync'||b.action==='cancel'){
   if(b.action==='cancel'){
    if(b.confirmed!==true)throw new PublicError(400,'Confirme o cancelamento da renovação.');
    const last=row||await currentCheckout(user.id);
    if(last?.subscription_id){const sub=await stripe().subscriptions.retrieve(last.subscription_id);await acceptSubscription(sub);
     if(sub.status!=='canceled')await acceptSubscription(await stripe().subscriptions.update(sub.id,{cancel_at_period_end:true}));}
    else if(last?.session_id){const session=await stripe().checkout.sessions.retrieve(last.session_id);await acceptSession(session);
     if(session.status==='open')await acceptSession(await stripe().checkout.sessions.expire(session.id));
     else if(id(session.subscription))await acceptSubscription(await stripe().subscriptions.update(id(session.subscription),{cancel_at_period_end:true}));}
    else if(await legacy(user.id)){throw new PublicError(409,'Confira a assinatura anterior.');}
   }
   await sync(await currentCheckout(user.id));return status(jwt,user);
  }
  throw new PublicError(400,'Ação inválida.');
 }
 async function handleRisk(event){
  const object=event.data.object;let chargeId=event.type==='charge.refunded'?object.id:id(object.charge);
  const charge=await stripe().charges.retrieve(chargeId);mode(charge);const pi=id(charge.payment_intent);if(!pi)return;
  if(event.type==='charge.refunded'&&!charge.refunded&&!charge.amount_refunded)return;
  const payments=await listAll(stripe().invoicePayments,{payment:{type:'payment_intent',payment_intent:pi},status:'paid'});
  for(const p of payments){const invoice=await stripe().invoices.retrieve(id(p.invoice));mode(invoice);const subId=invoiceSub(invoice);if(!subId)continue;
   const row=await acceptSubscription(await stripe().subscriptions.retrieve(subId));if(!row)continue;
   if(id(invoice.customer)!==row.customer_id)throw new PublicError(409,'Cliente divergente.');await risk(invoice,row,event.type,event.id);}
 }
 async function webhook(e){
  if(e.httpMethod!=='POST')throw new PublicError(405,'Método não permitido.');const raw=rawBody(e);if(raw.length>2*1024*1024)throw new PublicError(413,'Evento muito grande.');
  let event;try{event=stripe().webhooks.constructEvent(raw,header(e)['stripe-signature'],c.secret,300);}catch{throw new PublicError(400,'Assinatura da notificação inválida.','invalid_signature');}
  mode(event);if(await one('sam23_stripe_events','event_id=eq.'+event.id))return {received:true,duplicate:true};
  if(CHECKOUT_EVENTS.has(event.type)){const session=await stripe().checkout.sessions.retrieve(event.data.object.id),row=await acceptSession(session);if(row&&id(session.subscription))await sync(row);}
  else if(SUB_EVENTS.has(event.type))await acceptSubscription(await stripe().subscriptions.retrieve(event.data.object.id));
  else if(INVOICE_EVENTS.has(event.type))await acceptInvoice(await stripe().invoices.retrieve(event.data.object.id),event.id);
  else if(RISK_EVENTS.has(event.type))await handleRisk(event);
  else return {received:true,ignored:true};
  await db('sam23_stripe_events?on_conflict=event_id',{method:'POST',headers:{Prefer:'resolution=ignore-duplicates,return=representation'},body:JSON.stringify({event_id:event.id,event_type:event.type})});
  return {received:true};
 }
 return {billing,webhook,acceptInvoice,handleRisk};
}
function makeHandler(action,env=process.env,request=global.fetch,sdk){return async event=>{try{return reply(200,await createService(env,request,sdk)[action](event));}
 catch(error){console.error('billing_event',{action,code:error.code||error.type||'internal_error'});return reply(error instanceof PublicError?error.status:502,{error:error instanceof PublicError?error.message:'Não foi possível concluir a operação com a Stripe. Tente novamente.'});}};}
module.exports={makeHandler,createService,PublicError,validStripeURL,trialParams,API_VERSION};

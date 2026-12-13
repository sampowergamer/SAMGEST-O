'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),{createHmac}=require('node:crypto');
const {makeHandler,verifySignature,validCheckoutURL}=require('../server/mercadopago.cjs');
const uid='11111111-1111-4111-8111-111111111111',reference='22222222-2222-4222-8222-222222222222';
const env={SUPABASE_URL:'https://example.supabase.co',SUPABASE_SERVICE_ROLE_KEY:'private-test-key',APP_URL:'https://sam.example.test',MERCADO_PAGO_ACCESS_TOKEN:'private-test-token',MERCADO_PAGO_WEBHOOK_SECRET:'test-secret',MP_MODE:'production'};
const user={id:uid,email:'user@example.test',email_confirmed_at:'2026-11-01T00:00:00Z'};
const checkout={id:reference,user_id:uid,consent_version:'mp-30d-v1',amount:25,mp_preapproval_id:'sub123',status:'authorized'};
const subscription={id:'sub123',collector_id:77,external_reference:reference,status:'authorized',init_point:'https://www.mercadopago.com.br/subscriptions/checkout?preapproval_id=sub123',auto_recurring:{frequency:30,frequency_type:'days',transaction_amount:25,currency_id:'BRL'}};
const invoice={id:456,preapproval_id:'sub123',external_reference:reference,currency_id:'BRL',transaction_amount:25,payment:{id:789}};
const payment={id:789,collector_id:77,currency_id:'BRL',transaction_amount:25,status:'approved',live_mode:true,date_approved:'2026-11-22T20:00:00Z',date_last_updated:'2026-11-22T20:01:00Z'};
function signed(type='subscription_authorized_payment',id='456',time=Date.now()){
 const ts=String(Math.floor(time/1000)),requestId='req-123';
 const v1=createHmac('sha256',env.MERCADO_PAGO_WEBHOOK_SECRET).update(`id:${id.toLowerCase()};request-id:${requestId};ts:${ts};`).digest('hex');
 return {httpMethod:'POST',headers:{'x-signature':`ts=${ts},v1=${v1}`,'x-request-id':requestId},queryStringParameters:{'data.id':id,type},body:JSON.stringify({type,data:{id}})};
}
function mock(overrides={}){
 const calls=[];
 const fetch=async(url,options={})=>{
  const u=new URL(url),route=u.pathname+(options.method==='POST'?' POST':options.method==='PATCH'?' PATCH':options.method==='PUT'?' PUT':'');
  calls.push({url:u,options,body:options.body?JSON.parse(options.body):null});
  const defaults={
   '/auth/v1/user':user,'/rest/v1/sam22_owners':[],
   '/rest/v1/sam22_platform_settings':[{monthly_price:25,billing_enabled:true,billing_provider:'mercadopago'}],
   '/rest/v1/sam23_stripe_checkouts':[], '/rest/v1/sam22_platform_settings PATCH':[],
   '/rest/v1/rpc/sam25_configure_mp POST':null,
   '/rest/v1/sam22_checkouts':[checkout],'/rest/v1/sam22_checkouts PATCH':[checkout],
   '/rest/v1/sam22_memberships':[{trial_ends_at:'2099-12-22T12:00:00Z'}],
   '/rest/v1/rpc/sam22_reserve_checkout POST':{checkout,busy:false},
   '/rest/v1/rpc/sam22_access_status POST':{can_write:true,monthly_price:25,billing_provider:'mercadopago',trial_ends_at:new Date(Date.now()+30*86400000).toISOString()},
   '/rest/v1/rpc/sam22_record_subscription_payment POST':null,
   '/rest/v1/rpc/sam22_configure_billing POST':null,
   '/users/me':{id:77},'/preapproval/sub123':subscription,
   '/preapproval/sub123 PUT':{...subscription,status:'cancelled'},
   '/authorized_payments/456':invoice,'/authorized_payments/search':{results:[invoice]},
   '/v1/payments/789':payment,'/preapproval/search':{results:[]},'/preapproval POST':q=>({...subscription,status:'pending',auto_recurring:q.body.auto_recurring})
  };
  const item=Object.hasOwn(overrides,route)?overrides[route]:defaults[route];
  if(item===undefined)throw new Error('Unhandled route '+route);
  const data=typeof item==='function'?item(calls.at(-1)):item;
  return new Response(JSON.stringify(data),{status:200,headers:{'Content-Type':'application/json'}});
 };
 return {fetch,calls};
}
const request=body=>({httpMethod:'POST',headers:{authorization:'Bearer verified-user-token'},body:JSON.stringify(body)});
test('assinatura HMAC válida, id alfanumérico em minúsculas e ts em segundos',()=>{
 assert.equal(verifySignature(signed('subscription_preapproval','ABC123'),env.MERCADO_PAGO_WEBHOOK_SECRET),true);
});
test('HMAC rejeita alterações do recurso, segredo, timestamp e assinatura',()=>{
 const event=signed();assert.equal(verifySignature(event,'wrong-secret'),false);
 event.queryStringParameters['data.id']='other';assert.equal(verifySignature(event,env.MERCADO_PAGO_WEBHOOK_SECRET),false);
 assert.equal(verifySignature(signed('payment','789',Date.now()-3600000),env.MERCADO_PAGO_WEBHOOK_SECRET),false);
 assert.equal(verifySignature({headers:{},queryStringParameters:{}},env.MERCADO_PAGO_WEBHOOK_SECRET),false);
});
test('link de checkout aceita somente HTTPS do Mercado Pago Brasil',()=>{
 assert.equal(validCheckoutURL(subscription.init_point),true);
 for(const url of ['http://mercadopago.com.br/a','https://mercadopago.com.br.evil.test','https://evil.test','javascript:alert(1)','https://user@mercadopago.com.br/a'])assert.equal(validCheckoutURL(url),false);
});
test('webhook sem assinatura não consulta API nem banco',async()=>{
 const m=mock(),res=await makeHandler('webhook',env,m.fetch)(request({type:'payment',data:{id:789},status:'approved'}));
 assert.equal(res.statusCode,401);assert.equal(m.calls.length,0);
});
test('body divergente do ID assinado é rejeitado',async()=>{
 const m=mock(),event=signed();event.body=JSON.stringify({type:'subscription_authorized_payment',data:{id:999}});
 assert.equal((await makeHandler('webhook',env,m.fetch)(event)).statusCode,400);assert.equal(m.calls.length,0);
});
test('pagamento confirmado é consultado no provedor e gravado com ID idempotente',async()=>{
 const m=mock(),res=await makeHandler('webhook',env,m.fetch)(signed());
 assert.equal(res.statusCode,200);const call=m.calls.find(x=>x.url.pathname.endsWith('sam22_record_subscription_payment'));
 assert.deepEqual(call.body,{p_checkout:reference,p_payment_id:'789',p_amount:25,p_currency:'BRL',p_status:'approved',p_approved_at:payment.date_approved,p_updated_at:payment.date_last_updated});
});
for(const [label,mutation] of Object.entries({subpagamento:{transaction_amount:1},moeda:{currency_id:'USD'},recebedor:{collector_id:88},ambiente:{live_mode:false}})){
 test(`pagamento com ${label} divergente não libera acesso`,async()=>{
  const m=mock({'/v1/payments/789':{...payment,...mutation}}),res=await makeHandler('webhook',env,m.fetch)(signed());
  assert.equal(res.statusCode,409);assert.equal(m.calls.some(x=>x.url.pathname.endsWith('sam22_record_subscription_payment')),false);
 });
}
test('autorização de assinatura atualiza estado sem conceder mês pago',async()=>{
 const m=mock(),res=await makeHandler('webhook',env,m.fetch)(signed('subscription_preapproval','sub123'));
 assert.equal(res.statusCode,200);assert.equal(m.calls.some(x=>x.url.pathname.endsWith('sam22_record_subscription_payment')),false);
});
test('estorno parcial é tratado como estorno no acesso',async()=>{
 const m=mock({'/v1/payments/789':{...payment,transaction_amount_refunded:1}});
 assert.equal((await makeHandler('webhook',env,m.fetch)(signed())).statusCode,200);
 assert.equal(m.calls.find(x=>x.url.pathname.endsWith('sam22_record_subscription_payment')).body.p_status,'refunded');
});
test('usuário não autenticado não acessa assinatura',async()=>{
 const m=mock();assert.equal((await makeHandler('billing',env,m.fetch)({httpMethod:'GET',headers:{}})).statusCode,401);assert.equal(m.calls.length,0);
});
test('usuário comum não muda mensalidade nem se promove pelo body',async()=>{
 const m=mock();assert.equal((await makeHandler('billing',env,m.fetch)(request({action:'settings',monthly_price:1,enabled:true,is_owner:true}))).statusCode,403);
 assert.equal(m.calls.some(x=>x.url.pathname.endsWith('sam22_configure_billing')),false);
});
test('preço adulterado e falta de consentimento impedem checkout',async()=>{
 for(const b of [{action:'checkout',cycle_days:30,expected_price:1,accepted:true},{action:'checkout',cycle_days:30,expected_price:25,accepted:false}]){
  const m=mock();assert.equal((await makeHandler('billing',env,m.fetch)(request(b))).statusCode,400);
  assert.equal(m.calls.some(x=>x.url.pathname.endsWith('sam22_reserve_checkout')),false);
 }
});
test('checkout de nova assinatura usa preço do servidor e preserva fim do teste',async()=>{
 const m=mock({'/rest/v1/rpc/sam22_reserve_checkout POST':{checkout:{...checkout,mp_preapproval_id:null,status:'creating'},busy:false}});
 const res=await makeHandler('billing',env,m.fetch)(request({action:'checkout',cycle_days:30,expected_price:25,accepted:true}));
 assert.equal(res.statusCode,200);const call=m.calls.find(x=>x.url.pathname==='/preapproval'&&x.options.method==='POST');
 assert.equal(call.body.auto_recurring.transaction_amount,25);assert.ok(Math.abs(Date.parse(call.body.auto_recurring.start_date)-Date.now()-30*86400000)<5000);
 assert.equal(call.body.auto_recurring.frequency,30);assert.equal(call.body.auto_recurring.frequency_type,'days');
 assert.equal(call.body.external_reference,reference);assert.equal(call.body.status,'pending');assert.equal(call.body.payer_email,user.email);
});
test('duas solicitações simultâneas não criam outra assinatura',async()=>{
 const m=mock({'/rest/v1/rpc/sam22_reserve_checkout POST':{checkout,busy:true}});
 assert.equal((await makeHandler('billing',env,m.fetch)(request({action:'checkout',cycle_days:30,expected_price:25,accepted:true}))).statusCode,409);
 assert.equal(m.calls.some(x=>x.url.pathname==='/preapproval'),false);
});
test('checkout pendente conserva o preço contratado após mudança da oferta',async()=>{
 const m=mock({'/rest/v1/sam22_platform_settings':[{monthly_price:30,billing_enabled:true,billing_provider:'mercadopago'}],
  '/rest/v1/sam22_checkouts':[{...checkout,status:'pending'}],'/preapproval/sub123':{...subscription,status:'pending',auto_recurring:{...subscription.auto_recurring,start_date:new Date(Date.now()+31*86400000).toISOString()}},
  '/rest/v1/rpc/sam22_reserve_checkout POST':{checkout:{...checkout,status:'pending'},busy:false}});
 const res=await makeHandler('billing',env,m.fetch)(request({action:'checkout',cycle_days:30,expected_price:25,accepted:true}));
 assert.equal(res.statusCode,200);assert.equal(JSON.parse(res.body).checkout_url,subscription.init_point);
 assert.equal(m.calls.some(x=>x.url.pathname==='/preapproval'&&x.options.method==='POST'),false);
});
test('cancelar exige confirmação e preserva os períodos pagos',async()=>{
 const m=mock();assert.equal((await makeHandler('billing',env,m.fetch)(request({action:'cancel'}))).statusCode,400);
 const n=mock();assert.equal((await makeHandler('billing',env,n.fetch)(request({action:'cancel',confirmed:true}))).statusCode,200);
 assert.equal(n.calls.find(x=>x.options.method==='PUT').body.status,'cancelled');
 assert.equal(n.calls.some(x=>x.url.pathname.includes('sam22_memberships')&&x.options.method==='PATCH'),false);
});
test('segredos nunca são retornados no status ao usuário',async()=>{
 const m=mock(),res=await makeHandler('billing',env,m.fetch)({...request(),httpMethod:'GET'});
 assert.equal(res.statusCode,200);assert.equal(res.body.includes(env.SUPABASE_SERVICE_ROLE_KEY),false);assert.equal(res.body.includes(env.MERCADO_PAGO_ACCESS_TOKEN),false);
});
test('proprietário precisa configurar pagamento antes de ativar cobrança',async()=>{
 const m=mock({'/rest/v1/sam22_owners':[{user_id:uid}]});
 const res=await makeHandler('billing',{...env,MERCADO_PAGO_WEBHOOK_SECRET:''},m.fetch)(request({action:'settings',monthly_price:25,enabled:true}));
 assert.equal(res.statusCode,503);assert.equal(m.calls.some(x=>x.url.pathname.endsWith('sam22_configure_billing')),false);
});
test('uma notificação de pagamento confere a fatura antes de liberar',async()=>{
 const m=mock();
 const result=await makeHandler('webhook',env,m.fetch)(signed('payment','789'));
 assert.equal(result.statusCode,200);
 assert.equal(m.calls.filter(x=>x.url.pathname.endsWith('sam22_record_subscription_payment')).length,1);
 assert.ok(m.calls.some(x=>x.url.searchParams.get('payment_id')==='789'&&Number(x.url.searchParams.get('limit'))<=15));
});
test('simulação assinada registra o teste e não libera acesso',async()=>{
 const m=mock(),e=signed();e.body=JSON.stringify({data:{id:456},live_mode:false});
 const r=await makeHandler('webhook',env,m.fetch)(e);
 assert.equal(r.statusCode,200);assert.equal(m.calls.length,1);assert.ok(m.calls[0].body.mp_last_simulation_at);
});
test('acesso de produção não aceita chave TEST nem modo de testes',async()=>{
 for(const cfg of [{MP_MODE:'test'},{MERCADO_PAGO_ACCESS_TOKEN:'TEST-000'}]){
 const m=mock(),r=await makeHandler('webhook',{...env,...cfg},m.fetch)(signed());
 assert.equal(r.statusCode,503);assert.equal(m.calls.length,0);
 }
});
test('webhook rejeita fatura ou vínculo de pagamento divergente',async()=>{
 for(const patch of [{'/authorized_payments/456':{...invoice,id:100}},
 {'/v1/payments/789':{...payment,external_reference:uid}},
 {'/preapproval/sub123':{...subscription,auto_recurring:{...subscription.auto_recurring,frequency:1,frequency_type:'months'}}}]){
 const m=mock(patch);assert.equal((await makeHandler('webhook',env,m.fetch)(signed())).statusCode,409);
 assert.equal(m.calls.some(x=>x.url.pathname.endsWith('sam22_record_subscription_payment')),false);
 }
});
test('assinaturas antigas de um mês continuam aceitando eventos',async()=>{
 const m=mock({'/rest/v1/sam22_checkouts':[{...checkout,consent_version:'monthly-2.2'}],
 '/preapproval/sub123':{...subscription,auto_recurring:{...subscription.auto_recurring,frequency:1,frequency_type:'months'}}});
 assert.equal((await makeHandler('webhook',env,m.fetch)(signed())).statusCode,200);
});
test('configuração do ADM é atômica e não retorna segredos',async()=>{
 const m=mock({'/rest/v1/sam22_owners':[{user_id:uid}],'/rest/v1/rpc/sam22_access_status POST':{is_owner:true,can_write:true,monthly_price:14.90}});
 const r=await makeHandler('billing',env,m.fetch)(request({action:'settings',monthly_price:14.9,cycle_days:30,enabled:true,plan_title:'Meu plano'}));
 assert.equal(r.statusCode,200);const a=JSON.parse(r.body);
 assert.deepEqual(m.calls.find(x=>x.url.pathname.endsWith('sam25_configure_mp')).body,{p_owner:uid,p_price:14.9,p_enabled:true,p_title:'Meu plano'});
 assert.equal(a.mp_setup.webhook_url,env.APP_URL+'/.netlify/functions/mercadopago-webhook');
 for (const t of [env.SUPABASE_SERVICE_ROLE_KEY,env.MERCADO_PAGO_ACCESS_TOKEN,env.MERCADO_PAGO_WEBHOOK_SECRET])assert.equal(r.body.includes(t),false);
});
test('não cobra ADM nem duplica uma assinatura Stripe',async()=>{
 for(const [table,status] of [['sam22_owners',403],['sam23_stripe_checkouts',409]]){
 const m=mock({['/rest/v1/'+table]:[{user_id:uid}]});
 const r=await makeHandler('billing',env,m.fetch)(request({action:'checkout',expected_price:25,accepted:true,cycle_days:30}));
 assert.equal(r.statusCode,status);assert.equal(m.calls.some(x=>x.url.pathname.endsWith('sam22_reserve_checkout')),false);
 }
});
test('R$ 14,90, e-mail da conta e primeira cobrança após o maior prazo',async()=>{
 const amount=14.90,held={...checkout,status:'creating',amount,mp_preapproval_id:null};
 const until=new Date(Date.now()+12*86400000).toISOString();
 const m=mock({'/rest/v1/sam22_platform_settings':[{monthly_price:amount,subscription_title:'SAM Gestão',billing_provider:'mercadopago',billing_enabled:true}],
 '/rest/v1/sam22_checkouts':q=>q.url.searchParams.has('id')?[held]:[],
 '/rest/v1/rpc/sam22_access_status POST':{paid_until:until,trial_ends_at:new Date(Date.now()+86400000).toISOString()},
 '/rest/v1/rpc/sam22_reserve_checkout POST':{checkout:held,busy:false},
 '/preapproval POST':{...subscription,status:'pending',auto_recurring:{...subscription.auto_recurring,transaction_amount:amount,start_date:until}}});
 const r=await makeHandler('billing',env,m.fetch)(request({action:'checkout',expected_price:14.90,accepted:true,cycle_days:30}));
 assert.equal(r.statusCode,200);const created=m.calls.find(x=>x.url.pathname==='/preapproval');
 assert.deepEqual(created.body.auto_recurring,{frequency:30,frequency_type:'days',transaction_amount:14.90,currency_id:'BRL',start_date:until});
 assert.equal(created.body.payer_email,user.email);assert.equal(created.body.status,'pending');
 assert.equal(created.options.headers['X-Idempotency-Key'],reference);
});
test('estorno de pagamento vinculado chega mesmo após sair da busca por fatura',async()=>{
 const m=mock({'/authorized_payments/search':{results:[]},'/rest/v1/sam22_subscription_payments':[{user_id:uid,checkout_id:reference}],'/v1/payments/789':{...payment,status:'refunded'}});
 const r=await makeHandler('webhook',env,m.fetch)(signed('payment','789'));
 assert.equal(r.statusCode,200);
 assert.equal(m.calls.find(x=>x.url.pathname.endsWith('sam22_record_subscription_payment')).body.p_status,'refunded');
});
test('GET público do webhook identifica apenas a versão instalada',async()=>{
 const r=await makeHandler('webhook',{} )({httpMethod:'GET'});
 assert.deepEqual(JSON.parse(r.body),{service:'SAM Gestão',version:'2.3.1',method:'POST'});
});
test('reserva e autenticação usam corretamente a chave de servidor e o token do usuário',async()=>{
 const m=mock(),secret='sb_secret_local_fixture';
 const r=await makeHandler('billing',{...env,SUPABASE_SERVICE_ROLE_KEY:secret},m.fetch)({...request(),httpMethod:'GET'});
 assert.equal(r.statusCode,200);
 assert.equal(m.calls.find(x=>x.url.pathname.endsWith('sam22_checkouts')).options.headers.Authorization,undefined);
 assert.equal(m.calls.find(x=>x.url.pathname.endsWith('sam22_access_status')).options.headers.Authorization,'Bearer verified-user-token');
});
for(const [channel,destination] of [['web','/?subscription=returned'],['android','/android/pagamento/'],['https://outro.invalid','/?subscription=returned']]){
 test('retorno do checkout fica restrito ao SAM Gestão no canal '+channel,async()=>{
  const m=mock({'/rest/v1/rpc/sam22_reserve_checkout POST':{checkout:{...checkout,mp_preapproval_id:null,status:'creating'},busy:false}});
  const r=await makeHandler('billing',env,m.fetch)(request({action:'checkout',expected_price:25,cycle_days:30,accepted:true,channel}));
  assert.equal(r.statusCode,200);
  assert.equal(m.calls.find(x=>x.url.pathname==='/preapproval').body.back_url,env.APP_URL+destination);
 });
}
test('programa em breve bloqueia configuração mesmo por versões antigas',async()=>{
 const m=mock({'/rest/v1/sam22_owners':[{user_id:uid}]});
 const r=await makeHandler('billing',env,m.fetch)(request({action:'referral-settings',enabled:true}));
 assert.equal(r.statusCode,403);
 assert.equal(m.calls.some(x=>x.url.pathname.includes('configure_referrals')),false);
});

for (const retained of [true,false]) for (const start_date of [undefined, '2020-01-01T00:00:00Z']) {
 test('preserva teste grátis se provedor omitir ou antecipar a data, pendente='+retained+' inicio='+start_date, async()=>{
   const pending={...subscription,status:'pending',auto_recurring:{...subscription.auto_recurring,start_date}};
   const held=retained?{...checkout,status:'pending'}:{...checkout,status:'creating',mp_preapproval_id:null};
   const m=mock({'/rest/v1/rpc/sam22_reserve_checkout POST':{checkout:held,busy:false},'/preapproval/sub123':pending,'/preapproval POST':pending});
   const r=await makeHandler('billing',env,m.fetch)(request({action:'checkout',expected_price:25,cycle_days:30,accepted:true,channel:'web'}));
   assert.equal(r.statusCode,409);
   assert.equal(JSON.parse(r.body).checkout_url,undefined);
   assert.match(r.body,/primeira cobrança/);
 });
}
test('acesso vencido permite assinar sem data de início futura',async()=>{
 const m=mock({'/rest/v1/rpc/sam22_reserve_checkout POST':{checkout:{...checkout,mp_preapproval_id:null,status:'creating'},busy:false},
 '/rest/v1/rpc/sam22_access_status POST':{trial_ends_at:'2020-01-01T00:00:00Z'}});
 const r=await makeHandler('billing',env,m.fetch)(request({action:'checkout',expected_price:25,cycle_days:30,accepted:true,channel:'android'}));
 assert.equal(r.statusCode,200);
 assert.equal(m.calls.find(x=>x.url.pathname==='/preapproval').body.auto_recurring.start_date,undefined);
});

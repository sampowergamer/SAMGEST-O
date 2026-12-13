'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),Stripe=require('stripe');
const {makeHandler,trialParams,validStripeURL,API_VERSION}=require('../server/billing.cjs');
const uid='11111111-1111-4111-8111-111111111111',ref='22222222-2222-4222-8222-222222222222';
const env={SUPABASE_URL:'https://example.supabase.co',SUPABASE_SERVICE_ROLE_KEY:'unit-private',APP_URL:'https://sam.example.test',STRIPE_RESTRICTED_KEY:'rk_test_unitOnly',STRIPE_WEBHOOK_SECRET:'whsec_unitOnly',STRIPE_MODE:'test'};
const signatureSDK=new Stripe(env.STRIPE_RESTRICTED_KEY,{apiVersion:API_VERSION});
const row={id:ref,user_id:uid,customer_id:'cus_A',price_id:'price_A',livemode:false,amount:25,session_id:'cs_test_A',subscription_id:'sub_A',status:'active',checkout_url:'https://checkout.stripe.com/c/pay/cs_test_A'};
const sub={id:'sub_A',customer:'cus_A',livemode:false,status:'active',cancel_at_period_end:false,items:{data:[{quantity:1,price:{id:'price_A'}}]}};
const invoice={id:'in_A',livemode:false,customer:'cus_A',parent:{type:'subscription_details',subscription_details:{subscription:'sub_A'}},currency:'brl',total:2500,amount_due:2500,amount_paid:2500,status:'paid'};
const periodEnd=Math.floor(Date.now()/1000)+30*86400;
function signed(type='invoice.paid',object={id:'in_A'},opts={}){const payload=JSON.stringify({id:'evt_A',object:'event',livemode:false,type,data:{object},...opts});return {httpMethod:'POST',headers:{'stripe-signature':signatureSDK.webhooks.generateTestHeaderString({payload,secret:env.STRIPE_WEBHOOK_SECRET})},body:payload};}
const req=body=>({httpMethod:'POST',headers:{authorization:'Bearer verified-unit-user'},body:JSON.stringify(body)});
function mock(dbOverrides={},sdkOverrides={}){
 const calls=[],remote=[];
 const methods={
  'customers.create':{id:'cus_A',livemode:false},'prices.retrieve':{id:'price_A',active:true,livemode:false,currency:'brl',unit_amount:2500,recurring:{interval:'month',interval_count:1}},
  'products.create':{id:'prod_A',livemode:false},'products.update':{id:'prod_A',livemode:false},'prices.create':{id:'price_A',livemode:false},
  'subscriptions.retrieve':sub,'subscriptions.update':{...sub,cancel_at_period_end:true},
  'checkout.sessions.retrieve':{id:'cs_test_A',livemode:false,customer:'cus_A',client_reference_id:ref,mode:'subscription',status:'complete',subscription:'sub_A'},
  'checkout.sessions.create':{id:'cs_test_A',livemode:false,url:'https://checkout.stripe.com/c/pay/cs_test_A'},
  'invoices.retrieve':invoice,'invoices.list':{data:[invoice],has_more:false},
  'invoices.listLineItems':{data:[{id:'il_A',quantity:1,pricing:{price_details:{price:'price_A'}},period:{end:periodEnd},parent:{subscription_item_details:{proration:false}}}],has_more:false},
  'invoicePayments.list':{data:[{id:'inpay_A',invoice:'in_A',payment:{type:'payment_intent',payment_intent:'pi_A'}}],has_more:false},
  'paymentIntents.retrieve':{id:'pi_A',livemode:false,status:'succeeded',currency:'brl',amount_received:2500,latest_charge:{id:'ch_A',amount_refunded:0,disputed:false}},
  'charges.retrieve':{id:'ch_A',livemode:false,payment_intent:'pi_A',amount_refunded:2500},
  'billingPortal.sessions.create':{url:'https://billing.stripe.com/p/session/unit'}
 };
 const sdk={webhooks:signatureSDK.webhooks};
 for(const [path,defaultValue] of Object.entries(methods)){
  const parts=path.split('.');let current=sdk;for(const part of parts.slice(0,-1))current=current[part]||=( {} );
  current[parts.at(-1)]=async(...args)=>{remote.push({path,args});const v=Object.hasOwn(sdkOverrides,path)?sdkOverrides[path]:defaultValue;return typeof v==='function'?v(...args):structuredClone(v);};
 }
 const fetch=async(url,options={})=>{const u=new URL(url),key=u.pathname+(options.method==='POST'?' POST':options.method==='PATCH'?' PATCH':'');const body=options.body?JSON.parse(options.body):null;calls.push({key,url:u,body,options});
  const defaults={'/auth/v1/user':{id:uid,email_confirmed_at:'2026-11-01T00:00:00Z'},'/rest/v1/sam23_stripe_events':[],
   '/rest/v1/sam23_stripe_events POST':[], '/rest/v1/sam23_stripe_customers':[{user_id:uid,livemode:false,customer_id:'cus_A'}],
   '/rest/v1/sam23_stripe_customers POST':[], '/rest/v1/sam23_stripe_checkouts':[row],'/rest/v1/sam23_stripe_checkouts PATCH':[row],
   '/rest/v1/sam22_checkouts':[], '/rest/v1/sam22_owners':[],
   '/rest/v1/sam22_platform_settings':[{billing_enabled:true,monthly_price:25,stripe_price_id:'price_A',stripe_product_id:'prod_A',stripe_livemode:false}],
   '/rest/v1/rpc/sam22_access_status POST':{can_write:true,monthly_price:25,trial_ends_at:new Date(Date.now()+25*86400000).toISOString()},
   '/rest/v1/rpc/sam23_record_invoice POST':null,'/rest/v1/rpc/sam23_award_referral POST':null,
   '/rest/v1/rpc/sam23_configure_stripe POST':null,'/rest/v1/rpc/sam22_configure_billing POST':null,
   '/rest/v1/rpc/sam24_set_plan_title POST':null,
   '/rest/v1/rpc/sam23_reserve_checkout POST':{checkout:{...row,session_id:null,subscription_id:null,status:'creating'},busy:false},
   '/rest/v1/sam23_stripe_risks POST':[]};
  const v=Object.hasOwn(dbOverrides,key)?dbOverrides[key]:defaults[key];if(v===undefined)throw new Error('Unhandled '+key);
  return new Response(JSON.stringify(typeof v==='function'?v(calls.at(-1)):v),{status:200,headers:{'Content-Type':'application/json'}});
 };return {calls,remote,sdk,fetch};
}
test('URL aceita somente Checkout/Portal Stripe em HTTPS',()=>{assert.ok(validStripeURL('https://checkout.stripe.com/c/pay/cs_A'));assert.ok(validStripeURL('https://billing.stripe.com/p/session/a',true));for(const u of ['javascript:alert(1)','https://checkout.stripe.com.evil.test','http://checkout.stripe.com','https://u@checkout.stripe.com'])assert.equal(validStripeURL(u),false);});
test('preserva a data exata de fim do teste, sem reiniciar 30 dias',()=>{const now=Date.now(),end=new Date(now+5*86400000).toISOString();assert.deepEqual(trialParams(end,now),{trial_end:Math.floor(Date.parse(end)/1000)});const near=new Date(now+86400000).toISOString();assert.deepEqual(trialParams(near,now),{billing_cycle_anchor:Math.floor(Date.parse(near)/1000),proration_behavior:'none'});assert.deepEqual(trialParams(new Date(now-1000).toISOString(),now),{});});
test('webhook não assinado não acessa banco nem API',async()=>{const m=mock(),r=await makeHandler('webhook',env,m.fetch,m.sdk)(req({id:'evt_fake'}));assert.equal(r.statusCode,400);assert.equal(m.calls.length,0);assert.equal(m.remote.length,0);});
test('assinatura verifica corpo original inclusive base64',async()=>{const m=mock(),e=signed();e.body=Buffer.from(e.body).toString('base64');e.isBase64Encoded=true;assert.equal((await makeHandler('webhook',env,m.fetch,m.sdk)(e)).statusCode,200);assert.ok(m.calls.some(c=>c.key.includes('sam23_record_invoice')));});
test('alterar corpo assinado invalida notificação',async()=>{const m=mock(),e=signed();e.body=e.body.replace('invoice.paid','invoice.payment_failed');assert.equal((await makeHandler('webhook',env,m.fetch,m.sdk)(e)).statusCode,400);});
test('ambiente real não é aceito pelo backend de teste',async()=>{const m=mock();assert.equal((await makeHandler('webhook',env,m.fetch,m.sdk)(signed('invoice.paid',{id:'in_A'},{livemode:true}))).statusCode,409);});
test('fatura paga usa período fornecido pela Stripe e confirmação do PaymentIntent',async()=>{const m=mock(),r=await makeHandler('webhook',env,m.fetch,m.sdk)(signed());assert.equal(r.statusCode,200);const call=m.calls.find(c=>c.key.includes('sam23_record_invoice'));assert.equal(call.body.p_status,'paid');assert.equal(call.body.p_end,new Date(periodEnd*1000).toISOString());assert.ok(m.remote.some(c=>c.path==='paymentIntents.retrieve'));});
test('fatura de teste gratuito não concede mês pago',async()=>{const m=mock({}, {'invoices.retrieve':{...invoice,total:0,amount_due:0,amount_paid:0}});assert.equal((await makeHandler('webhook',env,m.fetch,m.sdk)(signed())).statusCode,200);assert.equal(m.calls.some(c=>c.key.includes('sam23_record_invoice')),false);});
for(const [label,change] of Object.entries({moeda:{currency:'usd'},valor:{total:100},cliente:{customer:'cus_other'}}))test('fatura com '+label+' divergente não libera acesso',async()=>{const m=mock({}, {'invoices.retrieve':{...invoice,...change}});assert.equal((await makeHandler('webhook',env,m.fetch,m.sdk)(signed())).statusCode,409);assert.equal(m.calls.some(c=>c.key.includes('sam23_record_invoice')),false);});
test('evento já processado não concede outro pagamento',async()=>{const m=mock({'/rest/v1/sam23_stripe_events':[{event_id:'evt_A'}]});const r=await makeHandler('webhook',env,m.fetch,m.sdk)(signed());assert.equal(r.statusCode,200);assert.equal(m.remote.length,0);});
for(const type of ['charge.refunded','charge.dispute.created','radar.early_fraud_warning.created'])test(type+' resolve a fatura pelo vínculo do pagamento',async()=>{const m=mock(),obj=type==='charge.refunded'?{id:'ch_A'}:{id:'risk_A',charge:'ch_A'};assert.equal((await makeHandler('webhook',env,m.fetch,m.sdk)(signed(type,obj))).statusCode,200);assert.ok(m.calls.some(c=>c.key.includes('sam23_stripe_risks POST')));assert.ok(m.remote.some(c=>c.path==='invoicePayments.list'&&c.args[0].payment?.payment_intent==='pi_A'));});
test('usuário comum não configura cobrança',async()=>{const m=mock();assert.equal((await makeHandler('billing',env,m.fetch,m.sdk)(req({action:'settings',monthly_price:25,enabled:true}))).statusCode,403);assert.equal(m.remote.length,0);});
test('desativar controle não exige chamar Stripe',async()=>{const m=mock({'/rest/v1/sam22_owners':[{user_id:uid}]});assert.equal((await makeHandler('billing',{...env,STRIPE_RESTRICTED_KEY:''},m.fetch,m.sdk)(req({action:'settings',monthly_price:25,enabled:false}))).statusCode,200);assert.equal(m.remote.length,0);});
test('ADM cria catálogo mensal BRL com preço do servidor',async()=>{const m=mock({'/rest/v1/sam22_owners':[{user_id:uid}]});assert.equal((await makeHandler('billing',env,m.fetch,m.sdk)(req({action:'settings',monthly_price:25,enabled:true}))).statusCode,200);const p=m.remote.find(c=>c.path==='prices.create').args[0];assert.equal(p.unit_amount,2500);assert.equal(p.currency,'brl');assert.equal(p.recurring.interval,'month');});
test('checkout exige aceite e preço confirmado',async()=>{for(const b of [{action:'checkout',accepted:false,expected_price:25},{action:'checkout',accepted:true,expected_price:1}]){const m=mock({'/rest/v1/sam23_stripe_checkouts':[]});assert.equal((await makeHandler('billing',env,m.fetch,m.sdk)(req(b))).statusCode,400);assert.equal(m.remote.length,0);}});
test('checkout usa Price e cliente do servidor com idempotência',async()=>{const m=mock({'/rest/v1/sam23_stripe_checkouts':[]});const r=await makeHandler('billing',env,m.fetch,m.sdk)(req({action:'checkout',accepted:true,expected_price:25}));assert.equal(r.statusCode,200);const call=m.remote.find(c=>c.path==='checkout.sessions.create');assert.equal(call.args[0].mode,'subscription');assert.equal(call.args[0].line_items[0].price,'price_A');assert.equal(call.args[0].customer,'cus_A');assert.equal(call.args[0].payment_method_types,undefined);assert.ok(call.args[0].integration_identifier);assert.ok(call.args[1].idempotencyKey);});
test('legado ativo impede contratar segunda assinatura',async()=>{const m=mock({'/rest/v1/sam22_checkouts':[{status:'authorized'}]});assert.equal((await makeHandler('billing',env,m.fetch,m.sdk)(req({action:'checkout',accepted:true,expected_price:25}))).statusCode,409);});
test('portal é criado para o cliente autenticado',async()=>{const m=mock();const r=await makeHandler('billing',env,m.fetch,m.sdk)(req({action:'portal',customer:'cus_forged'}));assert.equal(r.statusCode,200);assert.equal(m.remote.find(c=>c.path==='billingPortal.sessions.create').args[0].customer,'cus_A');});
test('cancelamento exige confirmação e usa fim do período',async()=>{let m=mock();assert.equal((await makeHandler('billing',env,m.fetch,m.sdk)(req({action:'cancel'}))).statusCode,400);m=mock();assert.equal((await makeHandler('billing',env,m.fetch,m.sdk)(req({action:'cancel',confirmed:true}))).statusCode,200);assert.deepEqual(m.remote.find(c=>c.path==='subscriptions.update').args[1],{cancel_at_period_end:true});assert.equal(m.calls.some(c=>c.key.includes('sam22_memberships PATCH')),false);});
test('segredos não aparecem no status',async()=>{const m=mock(),r=await makeHandler('billing',env,m.fetch,m.sdk)({...req(),httpMethod:'GET'});assert.equal(r.statusCode,200);assert.ok(!r.body.includes(env.STRIPE_RESTRICTED_KEY));assert.ok(!r.body.includes(env.SUPABASE_SERVICE_ROLE_KEY));});
test('conta ADM isenta não pode criar assinatura por chamada direta',async()=>{const m=mock({'/rest/v1/sam22_owners':[{user_id:uid}]});assert.equal((await makeHandler('billing',env,m.fetch,m.sdk)(req({action:'checkout',accepted:true,expected_price:25}))).statusCode,403);assert.equal(m.remote.length,0);});
test('nome escolhido pelo ADM é sincronizado ao produto Stripe',async()=>{const m=mock({'/rest/v1/sam22_owners':[{user_id:uid}]});const r=await makeHandler('billing',env,m.fetch,m.sdk)(req({action:'settings',monthly_price:29.9,enabled:true,plan_title:'Meu plano mensal'}));assert.equal(r.statusCode,200);assert.equal(m.remote.find(c=>c.path==='products.update').args[1].name,'Meu plano mensal');assert.equal(m.remote.find(c=>c.path==='prices.create').args[0].unit_amount,2990);assert.equal(m.calls.find(c=>c.key.includes('sam24_set_plan_title')).body.p_title,'Meu plano mensal');});
test('título vazio é rejeitado antes de alterar catálogo Stripe',async()=>{const m=mock({'/rest/v1/sam22_owners':[{user_id:uid}]});assert.equal((await makeHandler('billing',env,m.fetch,m.sdk)(req({action:'settings',monthly_price:25,enabled:true,plan_title:'   '}))).statusCode,400);assert.equal(m.remote.length,0);});
test('status administrativo mostra somente presença de credenciais',async()=>{const m=mock({'/rest/v1/rpc/sam22_access_status POST':{is_owner:true,can_write:true}});const r=await makeHandler('billing',env,m.fetch,m.sdk)({...req(),httpMethod:'GET'});const data=JSON.parse(r.body);assert.equal(data.stripe_setup.api_key_configured,true);assert.equal(data.stripe_setup.webhook_configured,true);assert.ok(!r.body.includes(env.STRIPE_RESTRICTED_KEY));assert.ok(!r.body.includes(env.STRIPE_WEBHOOK_SECRET));});

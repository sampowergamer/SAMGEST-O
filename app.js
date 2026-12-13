/* SAM GESTÃO 2.2 - gestão principal preservada; adicionais em additional.js */
const $ = id => document.getElementById(id);
const money = n => Number(n||0).toLocaleString("pt-BR",{style:"currency",currency:"BRL"});
const today = () => { const d=new Date(); return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,"0")}-${String(d.getDate()).padStart(2,"0")}`; };
let db=null, session=null, rates={regular:4,extra:4,frozen:4}, closings=[], adjustments=[], payments=[], legacyFrozen=[], lots=[], attempts=[];
const CONSENT_VERSION="2026-11-v1";
const FALLBACK_AVATAR="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='64' height='64'%3E%3Crect width='100%25' height='100%25' fill='%23243b5b'/%3E%3Ctext x='50%25' y='56%25' font-size='26' text-anchor='middle' fill='white'%3EU%3C/text%3E%3C/svg%3E";
const cfg=window.SAM_CONFIG||{};
function msg(id,t){if($(id))$(id).textContent=t||""}
function init(){
  if(window.samReturningToAndroid)return;
  if(!cfg.SUPABASE_URL || cfg.SUPABASE_URL.includes("COLE_AQUI") || !cfg.SUPABASE_ANON_KEY || cfg.SUPABASE_ANON_KEY.includes("COLE_AQUI")) msg("authMsg","Configure config.js com a URL e a chave anon do Supabase para começar.");
  else db=window.supabase.createClient(cfg.SUPABASE_URL,cfg.SUPABASE_ANON_KEY);
  ["workDate","originDate","frozenReceivedDate","adjustDate","paymentDate"].forEach(id=>{if($(id))$(id).value=today()});
  if($("reportStart"))$("reportStart").value=today().slice(0,7)+"-01";
  if($("reportEnd"))$("reportEnd").value=today();
  if($("todayLabel"))$("todayLabel").textContent=new Date().toLocaleDateString("pt-BR");
  if($("dashDate"))$("dashDate").textContent=new Date().toLocaleDateString("pt-BR");
  bind();
  if(db){db.auth.getSession().then(({data})=>{if(data.session){session=data.session;enterApp()}});db.auth.onAuthStateChange((_event,newSession)=>{if(newSession){session=newSession;if($("appView").classList.contains("hidden"))setTimeout(()=>enterApp(),0)}})}
}
function bind(){
  $("loginBtn").onclick=()=>auth("login");$("signupBtn").onclick=()=>auth("signup");
  $("googleBtn").onclick=async()=>{if(!db)return;
    try{sessionStorage.removeItem('sam-android-inicio-v1')}catch{}
    const {error}=await db.auth.signInWithOAuth({provider:"google",options:{redirectTo:location.origin+"/"}});if(error)msg("authMsg",error.message)};
  $("logoutBtn").onclick=async()=>{await db.auth.signOut();location.reload()};
  $("menuToggle").onclick=openDrawer;$("drawerClose").onclick=closeDrawer;$("drawerBackdrop").onclick=closeDrawer;
  $("acceptConsent").onclick=saveConsent;$("consentCheck").onchange=e=>$("acceptConsent").disabled=!e.target.checked;
  document.addEventListener("keydown",e=>{if(e.key==="Escape")closeDrawer()});
  document.querySelectorAll(".nav-btn").forEach(b=>b.onclick=()=>showPage(b.dataset.page));
  document.querySelectorAll("[data-goto]").forEach(b=>b.onclick=()=>showPage(b.dataset.goto));
  ["regularQty","regularDelivered","extraQty","extraDelivered"].forEach(id=>$(id).oninput=estimate);
  $("saveClosing").onclick=saveClosing;$("saveFrozen").onclick=saveFrozen;
  $("saveAdjustment").onclick=saveAdjustment;$("savePayment").onclick=savePayment;
  $("saveRates").onclick=saveRates;$("runReport").onclick=renderReport;$("exportCsv").onclick=exportCsv;
  $("frozenRows").addEventListener("click",e=>{const btn=e.target.closest("[data-process-lot]");if(btn)processLot(btn.dataset.processLot)});
}
async function auth(mode){
  if(!db)return msg("authMsg","Configure primeiro o Supabase em config.js.");
  const email=$("email").value.trim(),password=$("password").value;
  if(!email||!password)return msg("authMsg","Informe e-mail e senha.");
  const res=mode==="login"?await db.auth.signInWithPassword({email,password}):await db.auth.signUp({email,password});
  if(res.error)return msg("authMsg",res.error.message);
  if(mode==="signup"&&!res.data.session)return msg("authMsg","Cadastro criado. Confirme o e-mail e depois entre.");
  session=res.data.session;if(session)await enterApp();
}
let appEntryPromise=null;
async function enterApp(){
  if(appEntryPromise)return appEntryPromise;
  appEntryPromise=enterAppOnce();
  try{return await appEntryPromise}finally{appEntryPromise=null}
}
async function enterAppOnce(){
  if(!session)return;
  const meta=session.user.user_metadata||{},displayName=meta.full_name||meta.name||session.user.email?.split("@")[0]||"Usuário",avatar=meta.avatar_url||meta.picture||FALLBACK_AVATAR;
  $("sideName").textContent=displayName;$("topName").textContent=displayName;$("userLabel").textContent=session.user.email||"";
  [$ ("sideAvatar"),$("topAvatar")].forEach(img=>{img.src=avatar;img.onerror=()=>{img.src=FALLBACK_AVATAR}});
  // O selo é apenas visual; a autorização real continua protegida no banco por RLS.
  $("rolePill").textContent=(session.user.email||"").toLowerCase()===(cfg.ADMIN_EMAIL||"").toLowerCase()?"ADMIN":"USUÁRIO";
  const {data:accepted,error}=await db.from("consent_acceptances").select("id").eq("user_id",session.user.id).eq("consent_version",CONSENT_VERSION).maybeSingle();
  if(error){console.error(error);msg("authMsg","Não foi possível verificar o termo. Confira se a migração migration_v2.sql da versão 2.0 está instalada: "+error.message);await db.auth.signOut();return}
  if(!accepted){$("loginView").classList.add("hidden");$("appView").classList.add("hidden");$("consentModal").classList.remove("hidden");return}
  $("consentModal").classList.add("hidden");$("loginView").classList.add("hidden");$("appView").classList.remove("hidden");await loadAll();showPage("dashboard");await window.Sam22?.onEntered();
}
async function saveConsent(){
  if(!$("consentCheck").checked)return;$("acceptConsent").disabled=true;msg("consentMsg","Salvando sua autorização...");
  const {error}=await db.from("consent_acceptances").insert({user_id:session.user.id,consent_version:CONSENT_VERSION,accepted_at:new Date().toISOString(),terms_text:"SAM GESTÃO: tratamento de dados de identificação, autenticação e registros inseridos para operar a plataforma, conforme texto apresentado na tela de consentimento."});
  if(error){msg("consentMsg","Não foi possível salvar. Confira a migração da versão 2.0: "+error.message);$("acceptConsent").disabled=false;return}
  $("consentModal").classList.add("hidden");$("appView").classList.remove("hidden");await loadAll();showPage("dashboard");await window.Sam22?.onEntered();
}
function openDrawer(){$("sidebar").classList.add("open");$("drawerBackdrop").classList.add("show");document.body.classList.add("drawer-open")}
function closeDrawer(){$("sidebar")?.classList.remove("open");$("drawerBackdrop")?.classList.remove("show");document.body.classList.remove("drawer-open")}
function showPage(p){
  document.querySelectorAll(".page").forEach(s=>s.classList.toggle("hidden",s.id!==p));document.querySelectorAll(".nav-btn").forEach(b=>b.classList.toggle("active",b.dataset.page===p));
  const titles={dashboard:"Visão geral",fechamento:"Fechamento diário",ajustes:"Descontos e ajustes",pagamentos:"Pagamentos",relatorios:"Relatórios",configuracoes:"Configurações","gestao-adicional":"Gestão adicional",assinatura:"Minha assinatura",administracao:"Administração"};$("pageTitle").textContent=titles[p]||"SAM GESTÃO";closeDrawer();window.Sam22?.onPage(p);window.Sam23?.onPage(p);
}
async function loadAll(){
  const uid=session.user.id;
  const names=[
    db.from("daily_closings").select("*").eq("user_id",uid).order("work_date",{ascending:false}),
    db.from("financial_adjustments").select("*").eq("user_id",uid).order("entry_date",{ascending:false}),
    db.from("received_payments").select("*").eq("user_id",uid).order("payment_date",{ascending:false}),
    db.from("frozen_returns").select("*").eq("user_id",uid).order("origin_date",{ascending:false}),
    db.from("user_rates").select("*").eq("user_id",uid).maybeSingle(),
    db.from("sam21_delivery_lots").select("*").eq("user_id",uid).order("source_date",{ascending:false}),
    db.from("sam21_delivery_attempts").select("*").eq("user_id",uid).order("attempt_date",{ascending:false})
  ];
  const queries=await Promise.all(names);
  for(let i=0;i<5;i++){if(queries[i].error){console.error(queries[i].error);alert("Erro ao carregar dados existentes: "+queries[i].error.message);return}}
  [closings,adjustments,payments,legacyFrozen]=queries.slice(0,4).map(q=>q.data||[]);
  if(queries[4].data)rates={regular:Number(queries[4].data.regular_rate??4),extra:Number(queries[4].data.extra_rate??4),frozen:Number(queries[4].data.frozen_rate??queries[4].data.regular_rate??4)};
  if(queries[5].error||queries[6].error){console.error(queries[5].error||queries[6].error);alert("A estrutura nova da versão 2.1 ainda não está instalada. No Supabase, execute migration_v2_1.sql. Detalhe: "+(queries[5].error||queries[6].error).message);return}
  lots=queries[5].data||[];attempts=queries[6].data||[];
  $("rateRegular").value=rates.regular;$("rateExtra").value=rates.extra;$("rateFrozen").value=rates.frozen;renderAll();
}
function calcClosing(c){return Number(c.regular_qty||0)*Number(c.regular_rate||0)+Number(c.extra_delivered||0)*Number(c.extra_rate||0)}
function attemptValue(a){return Number(a.generated_amount||0)}
function productionTotal(){return closings.reduce((s,c)=>s+calcClosing(c),0)+attempts.reduce((s,a)=>s+attemptValue(a),0)}
function estimate(){
  const received=Number($("regularQty").value||0),delivered=Number($("regularDelivered").value||0),extra=Number($("extraDelivered").value||0);
  $("regularPending").textContent=Math.max(received-delivered,0);
  $("closingEstimate").textContent=money(delivered*rates.regular+extra*rates.extra);
}
async function saveClosing(){
  const date=$("workDate").value,received=Number($("regularQty").value||0),delivered=Number($("regularDelivered").value||0),extraReceived=Number($("extraQty").value||0),extraDelivered=Number($("extraDelivered").value||0);
  if(!date)return msg("closingMsg","Informe a data do fechamento.");
  if(![received,delivered,extraReceived,extraDelivered].every(Number.isInteger)||[received,delivered,extraReceived,extraDelivered].some(n=>n<0))return msg("closingMsg","Use quantidades inteiras e não negativas.");
  if(delivered>received)return msg("closingMsg","Pacotes regulares entregues não podem superar os recebidos.");
  if(extraDelivered>extraReceived)return msg("closingMsg","Avulsos entregues não podem superar os avulsos recebidos neste fechamento.");
  const notes=$("regularNotes").value.trim();
  if(received>0){
    const btn=$("saveClosing"),signature=[date,received,delivered,rates.regular,notes].join("|");
    if(btn.dataset.regularSignature!==signature){btn.dataset.regularSignature=signature;btn.dataset.regularRequestKey=crypto.randomUUID()}
    const {error}=await db.rpc("sam21_register_regular",{p_source_date:date,p_received_quantity:received,p_delivered_quantity:delivered,p_unit_rate:rates.regular,p_notes:notes,p_idempotency_key:btn.dataset.regularRequestKey});
    if(error)return msg("closingMsg","Não foi possível registrar o lote regular: "+error.message);
  } else if(delivered>0)return msg("closingMsg","Informe a quantidade recebida dos pacotes regulares.");
  if(extraReceived>0||extraDelivered>0){
    const payload={user_id:session.user.id,work_date:date,regular_qty:0,extra_received:extraReceived,extra_delivered:extraDelivered,frozen_delivered:0,regular_rate:rates.regular,extra_rate:rates.extra,frozen_rate:rates.frozen,notes};
    const {error}=await db.from("daily_closings").insert(payload);
    if(error){msg("closingMsg","O lote regular foi salvo, mas houve erro ao salvar os avulsos: "+error.message+". Não repita os regulares; confira os lotes antes de tentar novamente.");await loadAll();return}
  }
  msg("closingMsg","Fechamento salvo. Somente os regulares e avulsos efetivamente entregues geraram produção.");
  delete $("saveClosing").dataset.regularRequestKey;delete $("saveClosing").dataset.regularSignature;
  $("regularQty").value=$("regularDelivered").value=$("extraQty").value=$("extraDelivered").value=0;$("regularNotes").value="";estimate();await loadAll();
}
async function saveFrozen(){
  const source=$("originDate").value,received=$("frozenReceivedDate").value,quantity=Number($("frozenReturned").value),note=$("frozenNote").value.trim();
  if(!source||!received||!Number.isInteger(quantity)||quantity<1)return msg("frozenMsg","Informe as datas e uma quantidade inteira maior que zero.");
  const btn=$("saveFrozen"),signature=[source,received,quantity,rates.regular,note].join("|");
  if(btn.dataset.frozenSignature!==signature){btn.dataset.frozenSignature=signature;btn.dataset.frozenRequestKey=crypto.randomUUID()}
  const {error}=await db.rpc("sam21_add_frozen_lot",{p_source_date:source,p_received_date:received,p_quantity:quantity,p_unit_rate:rates.regular,p_notes:note,p_idempotency_key:btn.dataset.frozenRequestKey});
  if(error)return msg("frozenMsg","Não foi possível criar o lote: "+error.message);
  delete btn.dataset.frozenRequestKey;delete btn.dataset.frozenSignature;
  msg("frozenMsg","Lote congelado adicionado. Ele aparecerá abaixo para registrar as tentativas.");$("frozenReturned").value=1;$("frozenNote").value="";await loadAll();
}
async function processLot(id){
  const row=$("frozenRows").querySelector(`[data-lot-row="${id}"]`);if(!row)return;
  const delivered=Number(row.querySelector("[data-delivered]").value||0),returned=Number(row.querySelector("[data-returned]").value||0),closed=Number(row.querySelector("[data-closed]").value||0),date=row.querySelector("[data-attempt-date]").value,note=row.querySelector("[data-attempt-note]").value.trim(),lot=lots.find(x=>x.id===id);
  if(!lot)return;
  if(![delivered,returned,closed].every(Number.isInteger)||[delivered,returned,closed].some(n=>n<0))return msg("attemptMsg","As quantidades devem ser números inteiros não negativos.");
  if(delivered+returned+closed!==Number(lot.pending_quantity))return msg("attemptMsg",`A soma (${delivered+returned+closed}) precisa ser igual aos ${lot.pending_quantity} pacotes pendentes do lote.`);
  if(!date)return msg("attemptMsg","Informe a data da tentativa.");
  const btn=row.querySelector("[data-process-lot]");btn.disabled=true;
  const requestKey=row.dataset.attemptKey||(row.dataset.attemptKey=crypto.randomUUID());
  const {data,error}=await db.rpc("sam21_process_lot_attempt",{p_lot_id:id,p_attempt_date:date,p_delivered_quantity:delivered,p_returned_quantity:returned,p_closed_quantity:closed,p_notes:note,p_idempotency_key:requestKey});
  btn.disabled=false;
  if(error)return msg("attemptMsg","Tentativa não registrada: "+error.message);
  msg("attemptMsg",`Tentativa registrada. Produção gerada: ${money(data?.generated_amount||0)}. Pendentes restantes: ${data?.pending_quantity??0}.`);await loadAll();
}
async function saveAdjustment(){
  const p={user_id:session.user.id,entry_date:$("adjustDate").value,kind:$("adjustType").value,description:$("adjustDesc").value.trim(),amount:+$("adjustAmount").value};
  if(!p.entry_date||!p.description||p.amount<=0)return msg("adjustMsg","Preencha data, descrição e valor.");
  const {error}=await db.from("financial_adjustments").insert(p);if(error)return msg("adjustMsg",error.message);msg("adjustMsg","Ajuste registrado.");$("adjustDesc").value=$("adjustAmount").value="";await loadAll();
}
async function savePayment(){
  const p={user_id:session.user.id,payment_date:$("paymentDate").value,amount:+$("paymentAmount").value,description:$("paymentDesc").value.trim()};
  if(!p.payment_date||p.amount<=0)return msg("paymentMsg","Informe data e valor válido.");
  const {error}=await db.from("received_payments").insert(p);if(error)return msg("paymentMsg",error.message);msg("paymentMsg","Pagamento registrado.");$("paymentAmount").value=$("paymentDesc").value="";await loadAll();
}
async function saveRates(){
  const next={regular:+$("rateRegular").value,extra:+$("rateExtra").value,frozen:+$("rateFrozen").value};
  if(Object.values(next).some(v=>!Number.isFinite(v)||v<0))return msg("ratesMsg","Informe valores válidos.");
  const {error}=await db.from("user_rates").upsert({user_id:session.user.id,regular_rate:next.regular,extra_rate:next.extra,frozen_rate:next.frozen},{onConflict:"user_id"});
  if(error)return msg("ratesMsg",error.message);rates=next;msg("ratesMsg","Valores salvos. A nova tarifa será aplicada aos próximos lotes; lotes existentes preservam a tarifa original.");
}
function renderAll(){
  const gross=productionTotal(),discount=adjustments.reduce((s,a)=>s+Number(a.amount),0),paid=payments.reduce((s,p)=>s+Number(p.amount),0),net=gross-discount;
  $("grossStat").textContent=money(gross);$("discountStat").textContent=money(discount);$("netStat").textContent=money(net);$("paidStat").textContent=money(paid);$("balanceStat").textContent=money(net-paid);
  const t=today(),todayClosings=closings.filter(c=>c.work_date===t),todayAttempts=attempts.filter(a=>a.attempt_date===t),sum=(arr,k)=>arr.reduce((s,x)=>s+Number(x[k]||0),0);
  $("todayRegular").textContent=sum(todayAttempts.filter(a=>lots.find(l=>l.id===a.lot_id)?.category==="regular"),"delivered_quantity")+sum(todayClosings,"regular_qty");
  $("todayExtra").textContent=sum(todayClosings,"extra_delivered");$("todayFrozen").textContent=sum(todayAttempts.filter(a=>lots.find(l=>l.id===a.lot_id)?.category==="frozen"),"delivered_quantity")+sum(todayClosings,"frozen_delivered");
  $("todayValue").textContent=money(todayClosings.reduce((s,c)=>s+calcClosing(c),0)+todayAttempts.filter(a=>a.attempt_date===t).reduce((s,a)=>s+attemptValue(a),0));
  const daily=new Map();
  const ensureDay=d=>{if(!daily.has(d))daily.set(d,{regular:0,extra:0,frozen:0,value:0});return daily.get(d)};
  closings.forEach(c=>{const d=ensureDay(c.work_date);d.regular+=Number(c.regular_qty||0);d.extra+=Number(c.extra_delivered||0);d.frozen+=Number(c.frozen_delivered||0);d.value+=calcClosing(c)});
  attempts.forEach(a=>{const d=ensureDay(a.attempt_date),category=lots.find(l=>l.id===a.lot_id)?.category;if(category==="regular")d.regular+=Number(a.delivered_quantity||0);else if(category==="frozen")d.frozen+=Number(a.delivered_quantity||0);d.value+=attemptValue(a)});
  const recent=[...daily.entries()].sort((a,b)=>b[0].localeCompare(a[0])).slice(0,8);
  $("recentRows").innerHTML=recent.map(([date,d])=>`<tr><td>${fmt(date)}</td><td>${d.regular}</td><td>${d.extra}</td><td>${d.frozen}</td><td>${money(d.value)}</td></tr>`).join("")||emptyRow(5);
  $("adjustRows").innerHTML=adjustments.slice(0,30).map(a=>`<tr><td>${fmt(a.entry_date)}</td><td>${esc(a.kind)}</td><td>${esc(a.description)}</td><td>${money(a.amount)}</td></tr>`).join("")||emptyRow(4);
  $("paymentRows").innerHTML=payments.slice(0,30).map(p=>`<tr><td>${fmt(p.payment_date)}</td><td>${esc(p.description||"Pagamento")}</td><td>${money(p.amount)}</td></tr>`).join("")||emptyRow(3);
  renderLots();renderAttempts();renderReport();window.Sam22?.applyWriteState();
}
function renderLots(){
  const pending=lots.filter(l=>l.status==="pending"&&Number(l.pending_quantity)>0);
  $("frozenRows").innerHTML=pending.map(l=>`<tr data-lot-row="${l.id}"><td><span class="pending-tag">${l.category==="regular"?"Regular":"Congelado"}</span></td><td>${fmt(l.source_date)}</td><td>${l.original_quantity}</td><td><b>${l.pending_quantity}</b></td><td>${money(l.unit_rate_snapshot)}</td><td>${esc(l.notes||"")}</td><td><div class="attempt-controls"><input type="date" data-attempt-date value="${today()}" aria-label="Data da tentativa"><input type="number" min="0" step="1" data-delivered placeholder="Entregues" aria-label="Entregues"><input type="number" min="0" step="1" data-returned placeholder="Retornaram" aria-label="Retornaram"><input type="number" min="0" step="1" data-closed placeholder="Encerrados" aria-label="Encerrados"><input type="text" data-attempt-note placeholder="Observação" aria-label="Observação"><button type="button" class="secondary" data-process-lot="${l.id}">Confirmar tentativa</button></div></td></tr>`).join("")||emptyRow(7);
}
function renderAttempts(){
  const lotMap=new Map(lots.map(l=>[l.id,l]));
  $("attemptRows").innerHTML=attempts.slice(0,100).map(a=>{const l=lotMap.get(a.lot_id);return `<tr><td>${fmt(a.attempt_date)}</td><td>${l?.category==="regular"?"Regular":"Congelado"}</td><td>${fmt(l?.source_date)}</td><td>${a.delivered_quantity}</td><td>${a.returned_quantity}</td><td>${a.closed_quantity}</td><td>${money(a.generated_amount)}</td></tr>`}).join("")||emptyRow(7);
}
function renderReport(){
  const start=$("reportStart").value,end=$("reportEnd").value;
  const cs=closings.filter(c=>c.work_date>=start&&c.work_date<=end),as=adjustments.filter(a=>a.entry_date>=start&&a.entry_date<=end),ps=payments.filter(a=>a.payment_date>=start&&a.payment_date<=end),ats=attempts.filter(a=>a.attempt_date>=start&&a.attempt_date<=end);
  const gross=cs.reduce((s,c)=>s+calcClosing(c),0)+ats.reduce((s,a)=>s+attemptValue(a),0),discount=as.reduce((s,a)=>s+Number(a.amount),0),paid=ps.reduce((s,a)=>s+Number(a.amount),0);
  $("reportGross").textContent=money(gross);$("reportDiscount").textContent=money(discount);$("reportNet").textContent=money(gross-discount);$("reportPaid").textContent=money(paid);
  const rows=[...cs.map(c=>({date:c.work_date,label:"Fechamento",regular:Number(c.regular_qty||0),extra:Number(c.extra_delivered||0),value:calcClosing(c)})),...ats.map(a=>({date:a.attempt_date,label:lots.find(l=>l.id===a.lot_id)?.category==="regular"?"Tentativa regular":"Tentativa congelado",regular:a.delivered_quantity,extra:0,value:attemptValue(a)}))].sort((a,b)=>b.date.localeCompare(a.date));
  $("reportRows").innerHTML=rows.map(r=>`<tr><td>${fmt(r.date)}</td><td>${r.label} — ${r.regular}</td><td>${r.extra}</td><td>${money(r.value)}</td></tr>`).join("")||emptyRow(4);
  msg("reportMsg",`Saldo do período (produção líquida menos pagamentos do período): ${money(gross-discount-paid)}. Pagamentos podem quitar períodos anteriores.`);
}
function exportCsv(){
  const start=$("reportStart").value,end=$("reportEnd").value;
  const cs=closings.filter(c=>c.work_date>=start&&c.work_date<=end),ats=attempts.filter(a=>a.attempt_date>=start&&a.attempt_date<=end);
  const rows=[["Data","Tipo","Pacotes entregues","Avulsos entregues","Valor"],...cs.map(c=>[c.work_date,"Fechamento legado/avulsos",c.regular_qty||0,c.extra_delivered||0,calcClosing(c).toFixed(2)]),...ats.map(a=>[a.attempt_date,lots.find(l=>l.id===a.lot_id)?.category==="regular"?"Tentativa regular":"Tentativa congelado",a.delivered_quantity,0,attemptValue(a).toFixed(2)])];
  const csv="\uFEFF"+rows.map(r=>r.map(v=>`"${String(v).replaceAll('"','""')}"`).join(";")).join("\n"),a=document.createElement("a");a.href=URL.createObjectURL(new Blob([csv],{type:"text/csv;charset=utf-8"}));a.download=`sam-gestao-${start}-${end}.csv`;a.click();URL.revokeObjectURL(a.href);
}
function fmt(d){return d?new Date(d+"T12:00:00").toLocaleDateString("pt-BR"):"-"}
function esc(s){return String(s??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]))}
function emptyRow(n){return `<tr><td colspan="${n}" class="empty">Nenhum registro encontrado.</td></tr>`}
window.addEventListener("DOMContentLoaded",init,{once:true});

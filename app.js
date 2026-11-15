const $ = id => document.getElementById(id);
const money = n => Number(n||0).toLocaleString("pt-BR",{style:"currency",currency:"BRL"});
const today = () => { const d=new Date(); return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,"0")}-${String(d.getDate()).padStart(2,"0")}`; };
let db=null, session=null, rates={regular:4,extra:4,frozen:4}, closings=[], adjustments=[], payments=[], frozenItems=[];
const CONSENT_VERSION="2026-11-v1";
const FALLBACK_AVATAR="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='64' height='64'%3E%3Crect width='100%25' height='100%25' fill='%23243b5b'/%3E%3Ctext x='50%25' y='56%25' font-size='26' text-anchor='middle' fill='white'%3EU%3C/text%3E%3C/svg%3E";
const cfg=window.SAM_CONFIG||{};
function msg(id,t){$(id).textContent=t||""}
function init(){
  if(!cfg.SUPABASE_URL || cfg.SUPABASE_URL.includes("COLE_AQUI") || !cfg.SUPABASE_ANON_KEY || cfg.SUPABASE_ANON_KEY.includes("COLE_AQUI")){
    msg("authMsg","Configure config.js com a URL e a chave anon do Supabase para começar.");
  } else db=window.supabase.createClient(cfg.SUPABASE_URL,cfg.SUPABASE_ANON_KEY);
  ["workDate","originDate","adjustDate","paymentDate"].forEach(id=>$(id).value=today());
  $("reportStart").value=today().slice(0,7)+"-01"; $("reportEnd").value=today();
  $("todayLabel").textContent=new Date().toLocaleDateString("pt-BR");
  $("dashDate").textContent=new Date().toLocaleDateString("pt-BR");
  bind();
  if(db) db.auth.getSession().then(({data})=>{if(data.session){session=data.session;enterApp()}});
}
function bind(){
  $("loginBtn").onclick=()=>auth("login"); $("signupBtn").onclick=()=>auth("signup");
  $("googleBtn").onclick=async()=>{if(!db)return;const {error}=await db.auth.signInWithOAuth({provider:"google",options:{redirectTo:location.origin+location.pathname}});if(error)msg("authMsg",error.message)};
  $("logoutBtn").onclick=async()=>{await db.auth.signOut();location.reload()};
  $("menuToggle").onclick=openDrawer; $("drawerClose").onclick=closeDrawer; $("drawerBackdrop").onclick=closeDrawer;
  $("acceptConsent").onclick=saveConsent; $("consentCheck").onchange=e=>$("acceptConsent").disabled=!e.target.checked;
  document.addEventListener("keydown",e=>{if(e.key==="Escape")closeDrawer()});
  document.querySelectorAll(".nav-btn").forEach(b=>b.onclick=()=>showPage(b.dataset.page));
  document.querySelectorAll("[data-goto]").forEach(b=>b.onclick=()=>showPage(b.dataset.goto));
  ["regularQty","extraQty","extraDelivered","frozenDelivered"].forEach(id=>$(id).oninput=estimate);
  $("saveClosing").onclick=saveClosing; $("saveFrozen").onclick=saveFrozen;
  $("saveAdjustment").onclick=saveAdjustment; $("savePayment").onclick=savePayment;
  $("saveRates").onclick=saveRates; $("runReport").onclick=renderReport; $("exportCsv").onclick=exportCsv;
}
async function auth(mode){
  if(!db)return msg("authMsg","Configure primeiro o Supabase em config.js.");
  const email=$("email").value.trim(),password=$("password").value;
  if(!email||!password)return msg("authMsg","Informe e-mail e senha.");
  const res=mode==="login"?await db.auth.signInWithPassword({email,password}):await db.auth.signUp({email,password});
  if(res.error)return msg("authMsg",res.error.message);
  if(mode==="signup"&&!res.data.session)return msg("authMsg","Cadastro criado. Confirme o e-mail e depois entre.");
  session=res.data.session; if(session)await enterApp();
}
async function enterApp(){
  const meta=session.user.user_metadata||{};
  const displayName=meta.full_name||meta.name||session.user.email?.split("@")[0]||"Usuário";
  const avatar=meta.avatar_url||meta.picture||FALLBACK_AVATAR;
  $("sideName").textContent=displayName;$("topName").textContent=displayName;
  $("userLabel").textContent=session.user.email||"";
  [$("sideAvatar"),$("topAvatar")].forEach(img=>{img.src=avatar;img.onerror=()=>{img.src=FALLBACK_AVATAR}});
  $("rolePill").textContent=(session.user.email||"").toLowerCase()===(cfg.ADMIN_EMAIL||"").toLowerCase()?"ADMIN":"USUÁRIO";
  const {data:accepted,error}=await db.from("consent_acceptances").select("id").eq("user_id",session.user.id).eq("consent_version",CONSENT_VERSION).maybeSingle();
  if(error){console.error(error);msg("authMsg","Não foi possível verificar o termo de privacidade. Execute a migração migration_v2.sql no Supabase.");await db.auth.signOut();return}
  if(!accepted){$("loginView").classList.add("hidden");$("appView").classList.add("hidden");$("consentModal").classList.remove("hidden");return}
  $("consentModal").classList.add("hidden");$("loginView").classList.add("hidden");$("appView").classList.remove("hidden");
  await loadAll();showPage("dashboard");
}
async function saveConsent(){
  if(!$("consentCheck").checked)return;
  $("acceptConsent").disabled=true;msg("consentMsg","Salvando sua autorização...");
  const {error}=await db.from("consent_acceptances").insert({user_id:session.user.id,consent_version:CONSENT_VERSION,accepted_at:new Date().toISOString(),terms_text:"SAM GESTÃO: tratamento de dados de identificação, autenticação e registros inseridos para operar a plataforma, conforme texto apresentado na tela de consentimento."});
  if(error){msg("consentMsg","Não foi possível salvar. Confira se executou migration_v2.sql: "+error.message);$("acceptConsent").disabled=false;return}
  $("consentModal").classList.add("hidden");$("appView").classList.remove("hidden");await loadAll();showPage("dashboard");
}
function openDrawer(){ $("sidebar").classList.add("open");$("drawerBackdrop").classList.add("show");document.body.classList.add("drawer-open"); }
function closeDrawer(){ $("sidebar")?.classList.remove("open");$("drawerBackdrop")?.classList.remove("show");document.body.classList.remove("drawer-open"); }

function showPage(p){
  document.querySelectorAll(".page").forEach(s=>s.classList.toggle("hidden",s.id!==p));
  document.querySelectorAll(".nav-btn").forEach(b=>b.classList.toggle("active",b.dataset.page===p));
  const titles={dashboard:"Visão geral",fechamento:"Fechamento diário",ajustes:"Descontos e ajustes",pagamentos:"Pagamentos",relatorios:"Relatórios",configuracoes:"Configurações"};
  $("pageTitle").textContent=titles[p]||"SAM GESTÃO";closeDrawer();
}
async function loadAll(){
  const uid=session.user.id;
  const queries=await Promise.all([
    db.from("daily_closings").select("*").eq("user_id",uid).order("work_date",{ascending:false}),
    db.from("financial_adjustments").select("*").eq("user_id",uid).order("entry_date",{ascending:false}),
    db.from("received_payments").select("*").eq("user_id",uid).order("payment_date",{ascending:false}),
    db.from("frozen_returns").select("*").eq("user_id",uid).order("origin_date",{ascending:false}),
    db.from("user_rates").select("*").eq("user_id",uid).maybeSingle()
  ]);
  for(const q of queries)if(q.error){console.error(q.error);alert("Erro ao carregar dados: "+q.error.message);return}
  [closings,adjustments,payments,frozenItems]=queries.slice(0,4).map(q=>q.data||[]);
  if(queries[4].data)rates={regular:Number(queries[4].data.regular_rate),extra:Number(queries[4].data.extra_rate),frozen:Number(queries[4].data.frozen_rate)};
  $("rateRegular").value=rates.regular;$("rateExtra").value=rates.extra;$("rateFrozen").value=rates.frozen;
  renderAll();
}
function calcClosing(c){return Number(c.regular_qty)*Number(c.regular_rate)+Number(c.extra_delivered)*Number(c.extra_rate)}
function estimate(){
  const total=Number($("regularQty").value||0)*rates.regular+Number($("extraDelivered").value||0)*rates.extra;
  $("closingEstimate").textContent=money(total);
}
async function saveClosing(){
  const payload={user_id:session.user.id,work_date:$("workDate").value,regular_qty:+$("regularQty").value||0,extra_received:+$("extraQty").value||0,extra_delivered:+$("extraDelivered").value||0,frozen_delivered:+$("frozenDelivered").value||0,regular_rate:rates.regular,extra_rate:rates.extra,frozen_rate:rates.frozen,notes:$("closingNotes").value.trim()};
  if(!payload.work_date)return msg("closingMsg","Informe a data.");
  if(payload.extra_delivered>payload.extra_received)return msg("closingMsg","Avulsos entregues não podem superar os avulsos recebidos neste fechamento.");
  const {error}=await db.from("daily_closings").insert(payload);
  if(error)return msg("closingMsg",error.message);
  msg("closingMsg","Fechamento salvo com sucesso.");$("regularQty").value=$("extraQty").value=$("extraDelivered").value=$("frozenDelivered").value=0;$("closingNotes").value="";estimate();await loadAll();
}
async function saveFrozen(){
  const payload={user_id:session.user.id,origin_date:$("originDate").value,quantity:+$("frozenReturned").value,remaining_quantity:+$("frozenReturned").value,note:$("frozenNote").value.trim()};
  if(!payload.origin_date||payload.quantity<1)return msg("frozenMsg","Informe a data original e uma quantidade válida.");
  const {error}=await db.from("frozen_returns").insert(payload);if(error)return msg("frozenMsg",error.message);
  msg("frozenMsg","Retorno congelado registrado e vinculado à data de origem.");$("frozenReturned").value=1;$("frozenNote").value="";await loadAll();
}
async function saveAdjustment(){
  const p={user_id:session.user.id,entry_date:$("adjustDate").value,kind:$("adjustType").value,description:$("adjustDesc").value.trim(),amount:+$("adjustAmount").value};
  if(!p.entry_date||!p.description||p.amount<=0)return msg("adjustMsg","Preencha data, descrição e valor.");
  const {error}=await db.from("financial_adjustments").insert(p);if(error)return msg("adjustMsg",error.message);
  msg("adjustMsg","Ajuste registrado.");$("adjustDesc").value=$("adjustAmount").value="";await loadAll();
}
async function savePayment(){
  const p={user_id:session.user.id,payment_date:$("paymentDate").value,amount:+$("paymentAmount").value,description:$("paymentDesc").value.trim()};
  if(!p.payment_date||p.amount<=0)return msg("paymentMsg","Informe data e valor válido.");
  const {error}=await db.from("received_payments").insert(p);if(error)return msg("paymentMsg",error.message);
  msg("paymentMsg","Pagamento registrado.");$("paymentAmount").value=$("paymentDesc").value="";await loadAll();
}
async function saveRates(){
  rates={regular:+$("rateRegular").value,extra:+$("rateExtra").value,frozen:+$("rateFrozen").value};
  if(Object.values(rates).some(v=>!Number.isFinite(v)||v<0))return msg("ratesMsg","Informe valores válidos.");
  const {error}=await db.from("user_rates").upsert({user_id:session.user.id,regular_rate:rates.regular,extra_rate:rates.extra,frozen_rate:rates.frozen},{onConflict:"user_id"});
  if(error)return msg("ratesMsg",error.message);msg("ratesMsg","Valores salvos. Serão aplicados aos próximos fechamentos.");
}
function renderAll(){
  const gross=closings.reduce((s,c)=>s+calcClosing(c),0),discount=adjustments.reduce((s,a)=>s+Number(a.amount),0),paid=payments.reduce((s,p)=>s+Number(p.amount),0),net=gross-discount;
  $("grossStat").textContent=money(gross);$("discountStat").textContent=money(discount);$("netStat").textContent=money(net);$("paidStat").textContent=money(paid);$("balanceStat").textContent=money(net-paid);
  const todayRows=closings.filter(c=>c.work_date===today());const tq=(k)=>todayRows.reduce((s,c)=>s+Number(c[k]||0),0);
  $("todayRegular").textContent=tq("regular_qty");$("todayExtra").textContent=tq("extra_delivered");$("todayFrozen").textContent=tq("frozen_delivered");$("todayValue").textContent=money(todayRows.reduce((s,c)=>s+calcClosing(c),0));
  $("recentRows").innerHTML=closings.slice(0,8).map(c=>`<tr><td>${fmt(c.work_date)}</td><td>${c.regular_qty}</td><td>${c.extra_delivered}</td><td>${c.frozen_delivered}</td><td>${money(calcClosing(c))}</td></tr>`).join("")||emptyRow(5);
  $("adjustRows").innerHTML=adjustments.slice(0,30).map(a=>`<tr><td>${fmt(a.entry_date)}</td><td>${esc(a.kind)}</td><td>${esc(a.description)}</td><td>${money(a.amount)}</td></tr>`).join("")||emptyRow(4);
  $("paymentRows").innerHTML=payments.slice(0,30).map(p=>`<tr><td>${fmt(p.payment_date)}</td><td>${esc(p.description||"Pagamento")}</td><td>${money(p.amount)}</td></tr>`).join("")||emptyRow(3);
  const pending=frozenItems.filter(f=>Number(f.remaining_quantity)>0);
  $("frozenRows").innerHTML=pending.map(f=>`<tr><td>${fmt(f.origin_date)}</td><td>${f.remaining_quantity}</td><td>${esc(f.note||"")}</td></tr>`).join("")||emptyRow(3);
  renderReport();
}
function renderReport(){
  const start=$("reportStart").value,end=$("reportEnd").value;
  const cs=closings.filter(c=>c.work_date>=start&&c.work_date<=end),as=adjustments.filter(a=>a.entry_date>=start&&a.entry_date<=end),ps=payments.filter(p=>p.payment_date>=start&&p.payment_date<=end);
  const gross=cs.reduce((s,c)=>s+calcClosing(c),0),discount=as.reduce((s,a)=>s+Number(a.amount),0),paid=ps.reduce((s,p)=>s+Number(p.amount),0);
  $("reportGross").textContent=money(gross);$("reportDiscount").textContent=money(discount);$("reportNet").textContent=money(gross-discount);$("reportPaid").textContent=money(paid);
  $("reportRows").innerHTML=cs.map(c=>`<tr><td>${fmt(c.work_date)}</td><td>${c.regular_qty}</td><td>${c.extra_delivered}</td><td>${money(calcClosing(c))}</td></tr>`).join("")||emptyRow(4);
  msg("reportMsg",`Saldo do período (produção líquida menos pagamentos do período): ${money(gross-discount-paid)}. Pagamentos podem quitar períodos anteriores.`);
}
function exportCsv(){
  const start=$("reportStart").value,end=$("reportEnd").value,cs=closings.filter(c=>c.work_date>=start&&c.work_date<=end);
  const rows=[["Data","Produtos recebidos","Avulsos entregues","Congelados entregues","Valor"],...cs.map(c=>[c.work_date,c.regular_qty,c.extra_delivered,c.frozen_delivered,calcClosing(c).toFixed(2)])];
  const csv="\uFEFF"+rows.map(r=>r.map(v=>`"${String(v).replaceAll('"','""')}"`).join(";")).join("\n");
  const a=document.createElement("a");a.href=URL.createObjectURL(new Blob([csv],{type:"text/csv;charset=utf-8"}));a.download=`sam-gestao-${start}-${end}.csv`;a.click();URL.revokeObjectURL(a.href);
}
function fmt(d){return d?new Date(d+"T12:00:00").toLocaleDateString("pt-BR"):"-"}
function esc(s){return String(s??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]))}
function emptyRow(n){return `<tr><td colspan="${n}" class="empty">Nenhum registro encontrado.</td></tr>`}
init();
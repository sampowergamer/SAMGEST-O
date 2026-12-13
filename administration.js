/* Administração do SAM Gestão 2.3.2. Dados financeiros principais preservados. */
(()=>{'use strict';let access=null,bound=false,offset=0,total=0;
 function bind(){if(bound)return;bound=true;
  document.querySelector('main').insertAdjacentHTML('beforeend',`
  <section id="administracao" class="page hidden"><div class="section-intro"><h2>Administração</h2><p>Sua conta principal é gratuita. Sua gestão de pacotes continua nas telas habituais.</p></div>
   <article class="panel"><div class="panel-head"><h3>Mercado Pago</h3><button id="manageMp">Configurar Mercado Pago</button></div><p class="muted">Verifique a conta, edite as credenciais e acompanhe as notificações de produção. <button id="adminPlan" class="secondary">Editar plano</button></p></article>
   <article class="panel"><div class="panel-head"><h3>Usuários cadastrados</h3><span id="adminUserCount" class="pill"></span></div><div class="action-row form-panel"><input id="adminUserSearch" type="search" placeholder="Buscar e-mail" aria-label="Buscar usuário por e-mail" maxlength="150"><button id="adminSearchBtn">Buscar</button></div><p id="adminUsersMsg" class="message" role="status"></p><div class="table-wrap"><table><thead><tr><th>Usuário</th><th>E-mail</th><th>Cadastro</th><th>Teste até</th><th>Pago até</th><th>Acesso</th></tr></thead><tbody id="adminUserRows"></tbody></table></div><div class="action-row"><button id="adminPrev" class="secondary">Anterior</button><button id="adminNext" class="secondary">Próxima página</button></div></article>
   <article class="panel"><div class="panel-head"><h3>Indique e ganhe</h3><span class="pill">Em breve</span></div></article>
  </section>`);
  $('manageMp').onclick=()=>{showPage('assinatura');window.SamPayments.focus();};
  $('adminPlan').onclick=()=>{showPage('assinatura');$('ownerBillingPanel').scrollIntoView({block:'start'});};
  $('adminSearchBtn').onclick=()=>{offset=0;loadUsers();};$('adminPrev').onclick=()=>{offset=Math.max(0,offset-50);loadUsers();};$('adminNext').onclick=()=>{offset+=50;loadUsers();};
 }
 const api=window.SamApi.billing;
 async function loadUsers(){if(!access?.is_owner)return;
  try{msg('adminUsersMsg','Consultando…');const r=await api(null,'?action=admin-users&search='+encodeURIComponent($('adminUserSearch').value)+'&offset='+offset);total=r.total;
   $('adminUserCount').textContent=total+' contas';$('adminUserRows').innerHTML=r.users.map(u=>`<tr><td>${esc(u.full_name)}</td><td>${esc(u.email)}</td><td>${date(u.created_at)}</td><td>${date(u.trial_ends_at)}</td><td>${date(u.paid_until)}</td><td>${u.is_owner?'ADM · gratuito':u.can_write?'Liberado':'Consulta · renovar'}</td></tr>`).join('')||emptyRow(6);
   $('adminPrev').disabled=offset===0;$('adminNext').disabled=offset+50>=total;msg('adminUsersMsg','Usuários consultados. Os lançamentos pessoais permanecem nas áreas da sua conta.');
  }catch(e){msg('adminUsersMsg',e.message);}
 }
 function date(v){return v?new Date(v).toLocaleDateString('pt-BR'):'—';}
 function onAccess(a){bind();access=a;$('adminNavBtn').classList.toggle('hidden',!a.is_owner);}
 function onEntered(){bind();try{localStorage.removeItem('sam-referral');}catch{}}
 function onPage(page){bind();if(page==='administracao'&&access?.is_owner)loadUsers();}
 window.Sam23={onAccess,onEntered,onPage};
})();

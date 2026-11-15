# SAM GESTÃO 2.1

Atualização incremental da aplicação SAM GESTÃO 2.0. A base HTML/CSS/JavaScript, autenticação Supabase, login Google, cadastro por e-mail/senha, consentimento, ajustes, pagamentos, relatórios CSV e configurações individuais foram preservados. A versão 2.1 acrescenta controle por lote e histórico transacional de tentativas para pacotes regulares retornados e pacotes congelados.

## O que mudou

- Pacotes regulares: registra recebidos e entregues. A diferença fica pendente para nova tentativa. Somente a quantidade entregue gera produção.
- Nova tentativa: em cada lote, informa entregues, retornaram e encerrados. A soma precisa ser exatamente igual ao saldo pendente.
- Congelados: cadastro por lote com data de origem, data de recebimento para nova tentativa e tarifa congelada no momento do cadastro.
- Cada tentativa grava evento próprio, tarifa usada e valor produzido. A operação de fechamento é transacional no PostgreSQL e usa bloqueio de linha para evitar duas baixas concorrentes.
- Chaves de idempotência reduzem o risco de duplicidade quando a rede falha ou há repetição de envio.
- RLS limita a leitura dos novos lotes e tentativas ao próprio usuário. As gravações são feitas por funções SQL que validam `auth.uid()`.
- Corrigido o caminho do banner para o arquivo real `banner-entregas.webp`.

## Arquivos

- `index.html`: interface, autenticação, painel e formulários.
- `style.css`: layout responsivo e estilos.
- `app.js`: integração Supabase e regras de operação.
- `migration_v2.sql`: migração original da versão 2.0, mantida sem alteração.
- `migration_v2_1.sql`: migração aditiva para lotes e tentativas da versão 2.1.
- `config.example.js`: exemplo de configuração; não contém credenciais reais.
- `banner-entregas.webp`: banner existente preservado.
- `manifest.json`: metadados PWA.

## Instalação / publicação

### 1. Backup obrigatório

1. No Supabase, faça backup/exportação do banco antes de executar qualquer SQL.
2. No GitHub, crie uma cópia/branch ou baixe o repositório atual.
3. Guarde o `config.js` real atual em local seguro. Ele não está incluído neste ZIP para evitar expor credenciais.

### 2. Supabase — onde executar o SQL

1. Entre no painel do **mesmo projeto Supabase que o site atual já usa**.
2. Abra **SQL Editor** no menu lateral.
3. Clique em **New query**.
4. Abra o arquivo `migration_v2_1.sql` deste ZIP, copie todo o conteúdo e cole no editor.
5. Clique em **Run** uma única vez e confira se aparece execução concluída sem erro.
6. Se a migração `migration_v2.sql` da versão 2.0 já foi executada no passado, **não a execute novamente**: execute apenas `migration_v2_1.sql`. Se ela nunca foi executada, execute primeiro `migration_v2.sql` e, depois de concluída sem erros, execute `migration_v2_1.sql`. O SQL 2.0 que você enviou na conversa corresponde ao arquivo `migration_v2.sql` incluído neste ZIP.
7. A migração tenta importar os lotes antigos de `frozen_returns` quando encontra a estrutura esperada. Não apaga os registros antigos e não inventa histórico de tentativas que não existia.

Se o SQL retornar erro, pare. Não publique o JavaScript novo até corrigir a migração. Envie a mensagem integral do erro para análise; não envie senha, `service_role` ou tokens.

### 3. GitHub — atualização dos arquivos

1. Abra o repositório existente conectado ao Netlify.
2. Substitua os arquivos `index.html`, `style.css` e `app.js` pelos arquivos deste ZIP.
3. Adicione `migration_v2_1.sql` e atualize o `README.md`.
4. Mantenha o `config.js` real que já está no repositório. **Não o substitua por `config.example.js`.**
5. Mantenha o banner `banner-entregas.webp` no mesmo diretório de `index.html`.
6. Faça commit/push na branch que já publica o site.

### 4. Netlify

O Netlify deverá iniciar o deploy automaticamente após o push. Aguarde o deploy ficar como **Published**. Se o site usar cache agressivo, faça uma atualização forçada no navegador (Ctrl+F5) e teste em janela anônima.

## Regra financeira e uso

### Regulares

No fechamento, informe a data, quantidade recebida e quantidade entregue. Exemplo: recebeu 20, entregou 15. O sistema registra 15 entregues, 5 pendentes e gera produção de 15 × tarifa. Na nova tentativa do lote, distribua os 5 entre entregues, retornaram e encerrados.

### Congelados

Cadastre um lote com data original, data em que voltou para a rota, quantidade e observação. Na tabela de lotes pendentes, preencha a data da tentativa e as três quantidades. Exemplo: pendentes 5; entregues 3; retornaram 1; encerrados 1. O banco valida a soma e gera 3 × tarifa gravada no lote. Na próxima tentativa só aparece o 1 que retornou.

### Avulsos

A regra existente foi mantida: os avulsos recebidos e entregues continuam registrados no fechamento diário, com validação para impedir entregues acima dos recebidos. Não foi criada uma nova regra de retorno para avulsos.

## Compatibilidade e dados históricos

- Os dados e tabelas existentes não são apagados nem recriados.
- A tabela `daily_closings` continua sendo usada para o histórico anterior e para os avulsos. Novos fechamentos gravam `regular_qty = 0`; a produção regular nova passa a vir dos eventos de entrega em `sam21_delivery_attempts`.
- Os valores históricos da versão anterior permanecem como foram gravados. Como os registros antigos não distinguem necessariamente recebidos de efetivamente entregues, esta atualização não recalcula retroativamente os valores históricos. Revise os períodos antigos antes de usar relatórios como conciliação definitiva.
- Lotes congelados legados podem ser importados como saldo pendente. A migração não cria pagamentos nem eventos antigos artificiais.
- A tarifa de um lote existente não muda quando a tarifa padrão do usuário for alterada.
- O administrador principal continua identificado visualmente pela configuração existente. Esta entrega não cria painel de administração global nem concede acesso aos dados financeiros de outros usuários.

## Testes executados nesta entrega

- `node --check app.js`: validação sintática JavaScript.
- Verificação estática de referências de elementos HTML usadas pelo JavaScript.
- Verificação do caminho do banner e da presença dos arquivos necessários.
- Revisão estática da migração: RLS habilitado nas novas tabelas, sem `DROP`, funções com `auth.uid()`, `FOR UPDATE`, validação de soma e cálculo do valor apenas sobre entregues.

## Testes que precisam ser feitos no seu ambiente

Não tenho acesso ao seu projeto Supabase, às credenciais de autenticação nem ao deploy privado do Netlify; portanto, não declarei estes testes de integração como concluídos. Depois de executar a migração e publicar, teste:

1. Login Google e login por e-mail/senha.
2. Consentimento e persistência da sessão.
3. Registrar lote regular de 20, com 15 entregues: conferir pendentes 5 e valor de 15 tarifas.
4. Na nova tentativa, processar 5 como 3 entregues, 1 retornado e 1 encerrado: conferir pagamento apenas de 3 tarifas e saldo pendente 1.
5. Processar o último pacote em nova tentativa: conferir mais uma tarifa, saldo zero e histórico das tentativas.
6. Repetir o cenário com lote congelado de 5 pacotes.
7. Tentar uma soma diferente do saldo pendente: o banco deve rejeitar.
8. Entrar com duas contas diferentes e confirmar que cada uma só vê seus lotes e tentativas.
9. Conferir os totais antigos, avulsos, descontos, pagamentos e relatórios.

Se houver erro de integração, interrompa a publicação e preserve a versão anterior para rollback. Não apague nem recrie o projeto Supabase.

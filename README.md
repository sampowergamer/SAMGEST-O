# SAM GESTÃO

Primeira versão web responsiva para celular e computador, com Supabase.

## O que já está nesta versão
- Login e cadastro por e-mail/senha.
- Botão de autenticação Google (precisa habilitar o provedor Google no Supabase).
- Painel de produção, descontos, pagamentos e relatórios.
- Fechamentos diários e valores unitários configuráveis.
- Registro de retornos congelados com data de origem.
- Exportação CSV que abre no Excel.
- Layout adaptado para telas pequenas e grandes.

## 1. Criar o banco no Supabase
1. Abra o projeto Supabase.
2. Entre em SQL Editor > New query.
3. Abra `supabase.sql`, copie todo o conteúdo e execute.
4. Em Authentication > URL Configuration, informe a URL do site Netlify em Site URL e Redirect URLs.

## 2. Configurar a aplicação
1. Abra `config.js`.
2. Cole a Project URL e a chave `anon`/`publishable` do Supabase.
3. Não use a chave `service_role` no navegador.
4. Salve o arquivo.

## 3. Testar no computador
Abra a pasta no VS Code. Para testar, use a extensão Live Server e abra o endereço local que ela mostrar.

## 4. Publicar no GitHub e Netlify
1. Crie um repositório no GitHub.
2. Envie os arquivos desta pasta para a raiz do repositório.
3. No Netlify, escolha Add new site > Import an existing project.
4. Conecte o GitHub e selecione o repositório.
5. Build command: deixe vazio. Publish directory: `.`.
6. Publique e copie a URL do site para configurar no Supabase.

## 5. Habilitar Google
No Supabase: Authentication > Providers > Google. Configure Client ID e Client Secret obtidos no Google Cloud. Depois inclua a URL de callback indicada pelo Supabase no Google Cloud.

## Atenção às regras de operação
- Produtos recebidos e avulsos entregues são calculados na data do fechamento.
- Avulso começa em R$ 4,00 por unidade.
- Congelados ficam registrados em `frozen_returns` com a data original. O formulário de fechamento permite informar quantos congelados foram entregues, mas a baixa automática da quantidade pendente ainda precisa ser concluída numa próxima etapa. Não some congelados como nova produção se o pagamento já foi atribuído à data original.
- Nesta versão, o fechamento registra congelados entregues com a tarifa configurada, mas a tela não faz a conciliação automática por lote de origem. Use essa informação como controle operacional e valide a regra de pagamento com o contratante antes de fechar valores.
- O acesso aos registros é isolado por usuário. O papel admin é marcado pelo e-mail informado, mas a visualização administrativa global ainda não está habilitada no banco.

## Limitações desta primeira entrega
- O login Google depende de configuração externa.
- Exportação CSV disponível; PDF e Excel formatado ficam para evolução.
- Para evitar duplicidade de fechamento, revise os lançamentos antes de salvar. Esta versão aceita mais de um fechamento na mesma data.
- O sistema ainda não desconta automaticamente as entregas congeladas do saldo pendente; registra a origem e as quantidades informadas.

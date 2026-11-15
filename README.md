# SAM GESTÃO 2.0 - atualização visual e mobile

Esta atualização foi feita sobre os arquivos da versão 1.0 enviada pelo usuário. Ela preserva as tabelas e funcionalidades existentes e adiciona navegação em gaveta no celular, novo banner de login, botão Google com ícone, exibição de nome/foto fornecidos pelo login Google e registro de aceite do termo no Supabase.

## Arquivos
- `index.html`: login, painel, menu gaveta e tela de consentimento.
- `style.css`: visual responsivo, animações suaves e acessibilidade a movimento reduzido.
- `app.js`: autenticação existente, navegação, perfil e registro de consentimento.
- `config.example.js`: modelo de configuração. O site continua carregando `config.js`; preserve o `config.js` real que já está no GitHub/Netlify. Para testar em uma pasta limpa, copie o exemplo para `config.js` e preencha com a URL e a chave pública do seu projeto.
- `manifest.json`: metadados para instalação como aplicativo web.
- `banner-entregas.webp`: banner otimizado da tela de login.
- `migration_v2.sql`: migração aditiva para Supabase, sem apagar dados existentes.
- `supabase.sql`: SQL original da versão 1.0, mantido apenas como referência para instalação nova.

## ATENÇÃO: ordem de atualização
1. Faça backup do Supabase antes de qualquer alteração.
2. **Não substitua o `config.js` atual do GitHub.** O ZIP recebido continha apenas marcadores de exemplo, não suas credenciais reais. Mantenha o `config.js` que já funciona no site. Se precisar criar um arquivo local novo, copie `config.example.js` para `config.js` e preencha a URL e a chave pública. Não use `service_role` ou `secret` no navegador.
3. No Supabase existente, abra SQL Editor e execute **somente `migration_v2.sql`**. Não execute novamente o SQL inicial para atualizar um banco que já está em uso.
4. Teste localmente pelo VS Code/Live Server.
5. Envie os arquivos desta pasta para a raiz do repositório GitHub que está conectado ao Netlify. Inclua `banner-entregas.webp` e `migration_v2.sql`.
6. O Netlify fará o deploy. Mantenha a mesma URL do site e as configurações OAuth já cadastradas.

## Consentimento
O aceite é gravado na tabela `consent_acceptances`, associado ao usuário e à versão `2026-11-v1`. A tela volta a aparecer se a versão do termo for alterada no `app.js`. O texto fornecido é uma base inicial de transparência, não substitui revisão jurídica nem uma política de privacidade completa. Antes de abrir o beta ao público, informe a identidade e contato do controlador, retenção, canal de direitos e demais detalhes aplicáveis à operação.

## Perfil Google
A tela usa `full_name`/`name` e `avatar_url`/`picture` dos metadados entregues pelo provedor de autenticação. A migração também preenche as colunas `profiles.full_name` e `profiles.avatar_url` para contas existentes. O app não pede escopos adicionais além dos dados básicos do perfil.

## O que esta atualização NÃO faz
- Não muda as regras financeiras existentes nem implementa baixa automática por lote dos congelados.
- Não cria painel administrativo global; a política original mantém cada usuário isolado nos próprios registros.
- Não implementa recuperação de senha, exportação PDF ou Excel formatado.
- Não substitui revisão de segurança, testes e revisão jurídica antes de uso público com dados reais.

## Configuração pública
`config.js` usa apenas a URL e a chave pública `anon`/`publishable`. Essas credenciais são utilizadas pelo navegador, mas a segurança depende das políticas RLS do Supabase. Nunca publique `service_role`, `secret`, senha de banco ou Client Secret do Google.

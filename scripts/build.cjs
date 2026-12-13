'use strict';
const fs=require('node:fs'),path=require('node:path');
const project=require('../server/project.json');
const root=path.resolve(__dirname,'..'), dest=path.join(root,'dist');
if(!/^sb_publishable_[\w-]+$/.test(project.publicKey)||!/^https:\/\/[a-z0-9]+\.supabase\.co$/.test(project.url))
  throw new Error('Use somente a chave pública do projeto no navegador.');
fs.mkdirSync(dest,{recursive:true});
const files=['index.html','style.css','app.js','access.js','mp-admin.js','additional.js','administration.js','manifest.json','banner-entregas.webp'];
for (const file of files) fs.copyFileSync(path.join(root,file),path.join(dest,file));
fs.cpSync(path.join(root,'android'),path.join(dest,'android'),{recursive:true});
fs.mkdirSync(path.join(dest,'.well-known'),{recursive:true});
fs.copyFileSync(path.join(root,'android','assetlinks.json'),path.join(dest,'.well-known','assetlinks.json'));
fs.copyFileSync(path.join(root,'node_modules/@supabase/supabase-js/dist/umd/supabase.js'),path.join(dest,'supabase.js'));
fs.copyFileSync(path.join(root,'node_modules/@supabase/supabase-js/LICENSE'),path.join(dest,'supabase-license.txt'));
// Lista explícita. Nenhuma variável privada do ambiente pode entrar no site.
const config={SUPABASE_URL:project.url,SUPABASE_ANON_KEY:project.publicKey};
fs.writeFileSync(path.join(dest,'config.js'),'window.SAM_CONFIG = '+JSON.stringify(config)+';\n');
console.log('SAM GESTÃO 2.3.2 • Site preparado em dist.');

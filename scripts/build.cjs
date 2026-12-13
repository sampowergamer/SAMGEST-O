'use strict';
const fs=require('node:fs'), path=require('node:path');
const root=path.resolve(__dirname,'..'), dest=path.join(root,'dist');
fs.mkdirSync(dest,{recursive:true});
const files=['index.html','style.css','app.js','additional.js','administration.js','manifest.json','banner-entregas.webp'];
for (const file of files) fs.copyFileSync(path.join(root,file),path.join(dest,file));
fs.cpSync(path.join(root,'android'),path.join(dest,'android'),{recursive:true});
fs.mkdirSync(path.join(dest,'.well-known'),{recursive:true});
fs.copyFileSync(path.join(root,'android','assetlinks.json'),path.join(dest,'.well-known','assetlinks.json'));
if (process.env.SUPABASE_URL && process.env.SUPABASE_ANON_KEY) {
  const key=process.env.SUPABASE_ANON_KEY;
  let claims={}; try {claims=JSON.parse(Buffer.from(key.split('.')[1],'base64url').toString());} catch {}
  if (claims.role==='service_role' || key.startsWith('sb_secret_')) throw new Error('Use somente a chave anon/public no config.js.');
  fs.writeFileSync(path.join(dest,'config.js'),'window.SAM_CONFIG = '+JSON.stringify({SUPABASE_URL:process.env.SUPABASE_URL,
    SUPABASE_ANON_KEY:key,ADMIN_EMAIL:process.env.ADMIN_EMAIL || 'ssamcat12@gmail.com'})+';\n');
} else {
  fs.copyFileSync(path.join(root,fs.existsSync(path.join(root,'config.js'))?'config.js':'config.example.js'),path.join(dest,'config.js'));
}
console.log('SAM GESTÃO 2.3.1 Mercado Pago: arquivos públicos preparados em dist.');

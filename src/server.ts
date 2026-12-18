import 'dotenv/config';
import {createApp} from './app.js';
const clientId=process.env.JAMENDO_CLIENT_ID||'';
const port=Number(process.env.PORT||4000);
const server=createApp(clientId,undefined,(process.env.CORS_ORIGINS||'').split(',').map(v=>v.trim()).filter(Boolean)).listen(port,'0.0.0.0',()=>{
  console.log('SonicWave API listening on port '+port);
  if(!clientId.trim()) console.warn('JAMENDO_CLIENT_ID is missing. Create backend/.env before streaming.');
});
for(const sig of ['SIGTERM','SIGINT']) process.on(sig,()=>server.close(()=>process.exit(0)));

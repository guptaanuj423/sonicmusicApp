import express, {Request, Response, NextFunction} from 'express';
import cors from 'cors';
import helmetImport from 'helmet';
import {rateLimit} from 'express-rate-limit';
import {Jamendo, ApiError} from './jamendo.js';
type HelmetFactory = () => express.RequestHandler;

function resolveHelmet(mod: HelmetFactory | { default: HelmetFactory }) {
  return typeof mod === 'function' ? mod : mod.default;
}

const helmet = resolveHelmet(helmetImport);

const genres = ['pop','rock','jazz','hiphop','electronic','classical','acoustic','instrumental','ambient','chillout','indie','dance','metal','folk'];
const queryString = (v:unknown) => typeof v === 'string' ? v : '';
function text(v:unknown, limit=100) { return queryString(v).trim().slice(0,limit); }
function number(v:unknown, def:number,min:number,max:number) {
  const raw=queryString(v); const n=raw===''?def:Number(raw);
  if (!Number.isInteger(n)||n<min||n>max) throw new ApiError(400,'Invalid pagination parameters.');
  return n;
}
const pagination = (req:Request) => ({limit:number(req.query.limit,20,1,50),offset:number(req.query.offset,0,0,5000)});
function id(v:unknown) { const s=String(v); if(!/^\d{1,16}$/.test(s)) throw new ApiError(400,'Invalid music ID.'); return s; }
export function createApp(clientId:string, jamendo = new Jamendo(clientId), origins:string[] = []) {
  const app=express();
  app.disable('x-powered-by');
  app.use(helmet());
  app.use(cors({origin:(origin,cb)=>cb(null,!origin||origins.length===0||origins.includes(origin))}));
  app.use(rateLimit({windowMs:60_000,limit:120,standardHeaders:true,legacyHeaders:false,
    handler:(_req,res)=>res.status(429).json({message:'Too many requests. Please wait a minute.'})}));
  app.get('/api/health',(_req,res)=>res.json({status:'ok',jamendoConfigured:!!clientId.trim()}));
  const router=express.Router();
  router.get('/home',async (_req,res)=>{
    const [trending,popular,newReleases,chill,focus]=await Promise.all([
      jamendo.tracks({order:'popularity_week',limit:12,groupby:'artist_id'}),
      jamendo.tracks({order:'popularity_total',limit:20}),
      jamendo.tracks({order:'releasedate_desc',limit:12}),
      jamendo.tracks({tags:'chillout',boost:'popularity_week',limit:12}),
      jamendo.tracks({tags:'instrumental',boost:'popularity_week',limit:12})
    ]);
    res.json({trending,popular,newReleases,chill,focus});
  });
  router.get('/trending',async(req,res)=>res.json(await jamendo.tracks({...pagination(req),order:'popularity_week'})));
  router.get('/popular',async(req,res)=>res.json(await jamendo.tracks({...pagination(req),order:'popularity_total'})));
  router.get('/new-releases',async(req,res)=>res.json(await jamendo.tracks({...pagination(req),order:'releasedate_desc'})));
  // Match the language of the lyrics. Keyword search remains a separate route.
  const vocalLanguages = new Set(['hi', 'pa', 'ta', 'te', 'bn', 'mr']);
  router.get('/language/:code', async (req, res) => {
    const lang = String(req.params.code).trim().toLowerCase();
    if (!vocalLanguages.has(lang)) throw new ApiError(400, 'Unsupported lyrics language.');
    const tracks = await jamendo.tracks({
      ...pagination(req), lang, vocalinstrumental: 'vocal', order: 'popularity_total'
    });
    res.json(tracks);
  });
  router.get('/search',async(req,res)=>{
    const search=text(req.query.q);
    if(!search) return res.json([]);
    res.json(await jamendo.tracks({...pagination(req),search,boost:'popularity_month'}));
  });
  router.get('/genres',(_req,res)=>res.json(genres));
  router.get('/genres/:tag',async(req,res)=>{
    const tag=text(req.params.tag,40);
    if(!genres.includes(tag)) throw new ApiError(400,'Unknown genre.');
    res.json(await jamendo.tracks({...pagination(req),tags:tag,boost:'popularity_week'}));
  });
  router.get('/tracks/:id',async(req,res)=>{
    const tracks=await jamendo.tracks({id:id(req.params.id),limit:1});
    if (!tracks.length) throw new ApiError(404,'Track unavailable.');
    res.json(tracks[0]);
  });
  // Catalog discovery based on normalized track results, without a separate metadata lookup.
  router.get('/artists',async(req,res)=>{
    const tracks=await jamendo.tracks({...pagination(req),groupby:'artist_id',order:'popularity_week'});
    res.json(tracks.filter(t=>t.artist_id).map(t=>({id:t.artist_id,name:t.artist_name,artwork:t.artwork})));
  });
  router.get('/albums',async(req,res)=>{
    const tracks=await jamendo.tracks({...pagination(req),groupby:'album_id',order:'popularity_week'});
    res.json(tracks.filter(t=>t.album_id&&t.album_id!=='0').map(t=>({id:t.album_id,name:t.album_name,artist:t.artist_name,artwork:t.artwork})));
  });
  router.get('/artists/:id/tracks',async(req,res)=>res.json(await jamendo.tracks({...pagination(req),artist_id:id(req.params.id),order:'popularity_total'})));
  router.get('/albums/:id/tracks',async(req,res)=>res.json(await jamendo.tracks({...pagination(req),album_id:id(req.params.id),order:'id_asc'})));
  router.get('/artists/:id',async(req,res)=>{
    const tracks=await jamendo.tracks({artist_id:id(req.params.id),order:'popularity_total',limit:1});
    if(!tracks.length) throw new ApiError(404,'Artist not found.');
    res.json({id:tracks[0].artist_id,name:tracks[0].artist_name,artwork:tracks[0].artwork});
  });
  router.get('/albums/:id',async(req,res)=>{
    const tracks=await jamendo.tracks({album_id:id(req.params.id),limit:1});
    if(!tracks.length) throw new ApiError(404,'Album not found.');
    res.json({id:tracks[0].album_id,name:tracks[0].album_name,artist:tracks[0].artist_name,artwork:tracks[0].artwork});
  });
  router.get('/recommendations',async(req,res)=>{
    const tag=text(req.query.tag,40);
    res.json(await jamendo.tracks({...pagination(req),...(tag&&/^[\p{L}\p{N} -]+$/u.test(tag)?{tags:tag,boost:'popularity_week'}:{order:'popularity_week'})}));
  });
  app.use('/api/music',router);
  app.use((_req,res)=>res.status(404).json({message:'Endpoint not found.'}));
  app.use((err:unknown,_req:Request,res:Response,_next:NextFunction)=>{
    if(err instanceof ApiError) return res.status(err.status).json({message:err.message});
    console.error(JSON.stringify({event:'unexpected_error',type:err instanceof Error?err.name:'unknown'}));
    return res.status(500).json({message:'Unexpected server error.'});
  });
  return app;
}

const vercelApp = createApp(
    process.env.JAMENDO_CLIENT_ID || '',
    undefined,
    (process.env.CORS_ORIGINS || '').split(',').map(value => value.trim()).filter(Boolean)
);
if (process.env.VERCEL === '1') vercelApp.set('trust proxy', 1);
export default vercelApp;

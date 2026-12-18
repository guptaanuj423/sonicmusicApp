import {test} from 'node:test';
import assert from 'node:assert/strict';
import {Jamendo,normalizeTrack} from '../src/jamendo.js';
import {createApp} from '../src/app.js';
const fixture={id:'1',name:'Test track',duration:120,artist_id:'2',artist_name:'Test artist',album_id:'3',album_name:'Album',image:'https://example.com/cover.jpg',audio:'https://example.com/audio.mp3',musicinfo:{tags:{genres:['rock']}}};
const stub = () => new Jamendo('test',async (input)=>{
  const u=new URL(String(input));
  assert.equal(u.searchParams.get('client_id'),'test');
  return new Response(JSON.stringify({headers:{status:'success'},results:[fixture]}),{status:200});
});
async function api(clientId:string,jamendo:Jamendo,run:(base:string)=>Promise<void>) {
  const s=createApp(clientId,jamendo).listen(0,'127.0.0.1');
  await new Promise<void>(r=>s.once('listening',r));
  try { await run('http://127.0.0.1:'+((s.address() as {port:number}).port)); } finally { s.closeAllConnections(); await new Promise<void>(r=>s.close(()=>r())); }
}
test('normalization excludes insecure protocols, preserves license and tags',()=>{
  const t=normalizeTrack({...fixture,audio:'javascript:evil',license_ccurl:'https://creativecommons.org/licenses/by/4.0/'});
  assert.equal(t.audio,''); assert.deepEqual(t.tags,['rock']); assert.equal(t.id,'1'); assert.ok(t.license_ccurl);
});
test('parallel requests are deduplicated and cached',async()=>{
  let calls=0;
  const j=new Jamendo('test',async()=>{calls++;return new Response(JSON.stringify({headers:{status:'success'},results:[fixture]}));});
  await Promise.all([j.tracks(),j.tracks()]); await j.tracks(); assert.equal(calls,1);
});
test('home, search, album, recommendations, validation',async()=>{
  await api('test',stub(),async base=>{
    const home=await (await fetch(base+'/api/music/home')).json(); assert.equal(home.trending[0].name,'Test track'); assert.equal(home.focus.length,1);
    assert.equal((await (await fetch(base+'/api/music/search?q=rock')).json())[0].artist_id,'2');
    assert.equal((await (await fetch(base+'/api/music/albums/3/tracks')).json()).length,1);
    assert.equal((await fetch(base+'/api/music/recommendations?tag=rock')).status,200);
    assert.equal((await fetch(base+'/api/music/search?q=x&limit=500')).status,400);
    assert.equal((await fetch(base+'/api/music/genres/unknown')).status,400);
    assert.deepEqual(await (await fetch(base+'/api/music/search')).json(),[]);
  });
});
test('missing client ID is explicitly reported',async()=>{
  await api('',new Jamendo(''),async base=>{
    assert.equal((await (await fetch(base+'/api/health')).json()).jamendoConfigured,false);
    assert.equal((await fetch(base+'/api/music/home')).status,503);
  });
});

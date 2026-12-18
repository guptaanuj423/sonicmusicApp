export type Track = {
  id: string; name: string; duration: number; artist_id: string; artist_name: string;
  album_id: string; album_name: string; artwork: string; audio: string;
  releasedate: string; license_ccurl: string; shareurl: string; audiodownload_allowed: boolean;
  tags: string[];
};
type Raw = Record<string, unknown>;
const str = (v: unknown) => typeof v === 'string' || typeof v === 'number' ? String(v) : '';
const url = (v: unknown) => {
  try { const u = new URL(str(v)); if (u.protocol === 'http:') u.protocol = 'https:'; return u.protocol === 'https:' ? u.toString() : ''; }
  catch { return ''; }
};
export function normalizeTrack(raw: Raw): Track {
  const music = raw.musicinfo as {tags?: {genres?: unknown[]}} | undefined;
  return {
    id: str(raw.id), name: str(raw.name) || 'Untitled', duration: Math.max(0, Number(raw.duration) || 0),
    artist_id: str(raw.artist_id), artist_name: str(raw.artist_name) || 'Unknown artist',
    album_id: str(raw.album_id), album_name: str(raw.album_name), artwork: url(raw.image) || url(raw.album_image),
    audio: url(raw.audio), releasedate: str(raw.releasedate), license_ccurl: url(raw.license_ccurl),
    shareurl: url(raw.shareurl), audiodownload_allowed: raw.audiodownload_allowed === true,
    tags: Array.isArray(music?.tags?.genres) ? music.tags.genres.map(str).filter(Boolean) : [],
  };
}
export class ApiError extends Error {
  constructor(public status: number, message: string) { super(message); }
}
type Options = Record<string, string | number>;
const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
export class Jamendo {
  private cache = new Map<string, {expiry: number; data: Track[]}>();
  private inflight = new Map<string, Promise<Track[]>>();
  constructor(private readonly clientId: string, private readonly fetcher: typeof fetch = fetch) {}
  async tracks(options: Options = {}) {
    if (!this.clientId.trim()) throw new ApiError(503, 'Jamendo client ID is missing. Set JAMENDO_CLIENT_ID in backend/.env and restart.');
    const params = new URLSearchParams({client_id: this.clientId, format:'json', audioformat:'mp32',
      imagesize:'500', type:'single albumtrack', include:'musicinfo', limit:'20'});
    for (const [key,value] of Object.entries(options)) params.set(key, String(value));
    params.sort();
    const key = params.toString(), cached = this.cache.get(key);
    if (cached && cached.expiry > Date.now()) return cached.data;
    if (this.inflight.has(key)) return this.inflight.get(key)!;
    const task = this.getTracks('https://api.jamendo.com/v3.0/tracks/?' + key)
      .then(data => {
        if (this.cache.size >= 250) this.cache.delete(this.cache.keys().next().value!);
        this.cache.set(key,{expiry:Date.now()+180_000,data});
        return data;
      }).finally(()=>this.inflight.delete(key));
    this.inflight.set(key, task);
    return task;
  }
  private async getTracks(endpoint: string): Promise<Track[]> {
    for (let attempt=0;attempt<2;attempt++) {
      try {
        const response = await this.fetcher(endpoint,{signal:AbortSignal.timeout(10_000), headers:{Accept:'application/json'}});
        if (response.status===429 || response.status>=500) throw new ApiError(503,'Jamendo is temporarily unavailable. Please try again.');
        if (!response.ok) throw new ApiError(502,'Jamendo rejected the request. Check your API configuration.');
        const json = await response.json() as {headers?: {status?: string; code?: number; error_message?: string};results?: Raw[]};
        if (json.headers?.status !== 'success' || !Array.isArray(json.results)) {
          throw new ApiError(502,'Jamendo returned an invalid response. Check your client ID and API access.');
        }
        return json.results.map(normalizeTrack).filter(track=>track.id && track.audio);
      } catch (err) {
        if (err instanceof ApiError && err.status !== 503) throw err;
        if (attempt===0) { await sleep(650); continue; }
        throw new ApiError(503,'Could not reach Jamendo. Please try again shortly.');
      }
    }
    throw new ApiError(503,'Music service unavailable.');
  }
}

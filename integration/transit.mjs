// Requires Node 24. This is an independent, read-only transit directory.
import {DatabaseSync} from 'node:sqlite';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';

const expected = '7a91196c541af02a77bf830958d50465f9dccbb936ae0b250565675f787481dc';
const allowedAreas = ['Guindy', 'Tambaram', 'Velachery'];
const feeds = ['mtc','cmrl','suburban'];
const kinds = ['station','entrance','bus_stop'];
const queryKeys = new Set(['q','area','feed','kind','limit']);

export function openTransit(path = fileURLToPath(new URL('../data/chennai-transit.sqlite',import.meta.url))) {
  if (createHash('sha256').update(readFileSync(path)).digest('hex') !== expected)
    throw new Error('Transit file differs from the reviewed snapshot. Check the release checksum.');
  const db = new DatabaseSync(path, {readOnly:true});
  db.exec('PRAGMA query_only=ON; PRAGMA trusted_schema=OFF');
  const meta = Object.fromEntries(db.prepare('SELECT key,value FROM metadata').all().map(r=>[r.key,r.value]));
  const select = db.prepare(
    "SELECT p.id,p.feed,p.kind,p.name,p.description,p.code,p.parent_id AS parentId,p.lat,p.lng,"+
    "i.area AS pilotArea,i.straight_line_m AS metresFromReferenceStation "+
    "FROM places p LEFT JOIN pilot_index i ON i.place_id=p.id "+
    "WHERE ($area='' OR i.area=$area) AND ($feed='' OR p.feed=$feed) AND ($kind='' OR p.kind=$kind) "+
    "AND ($q='' OR instr(lower(p.name),$q)>0 OR lower(p.code)=$q OR lower(p.id)=$q) "+
    "ORDER BY CASE WHEN lower(p.code)=$q AND $q!='' THEN 0 WHEN lower(p.name)=$q THEN 1 "+
    "WHEN instr(lower(p.name),$q)=1 THEN 2 ELSE 3 END, "+
    "CASE p.kind WHEN 'station' THEN 0 WHEN 'entrance' THEN 1 ELSE 2 END,"+
    "p.name COLLATE NOCASE, p.id LIMIT $limit"
  );
  const nearbyStmt = db.prepare(
    'SELECT id, feed, kind, name, description, lat, lng FROM places ' +
      'WHERE lat BETWEEN $minLat AND $maxLat AND lng BETWEEN $minLng AND $maxLng ' +
      'ORDER BY ((lat - $lat) * (lat - $lat) + (lng - $lng) * (lng - $lng)) ASC LIMIT 60',
  );
  const findNearby = (lat, lng, delta = 0.022) =>
    nearbyStmt.all({
      $lat: lat,
      $lng: lng,
      $minLat: lat - delta,
      $maxLat: lat + delta,
      $minLng: lng - delta,
      $maxLng: lng + delta,
    });
  const handler = (req,res) => {
    const send = (status,body) => {
      res.statusCode=status;
      res.setHeader('Content-Type','application/json; charset=utf-8');
      res.setHeader('Cache-Control','no-store');
      res.setHeader('X-Content-Type-Options','nosniff');
      res.end(JSON.stringify(body));
    };
    if (req.method!=='GET') return send(405,{error:'GET only'});
    try {
      const params=new URL(req.url,'http://localhost').searchParams;
      for (const key of params.keys()) if (!queryKeys.has(key) || params.getAll(key).length!==1)
        return send(400,{error:'Unknown or repeated search parameter'});
      const get = k => (params.get(k)??'').trim().toLowerCase();
      const q=get('q'), feed=get('feed'), kind=get('kind');
      const area=allowedAreas.find(a=>a.toLowerCase()===get('area'))??'';
      const rawLimit=params.get('limit')??'20';
      if ((get('area')&&!area) || (feed&&!feeds.includes(feed)) || (kind&&!kinds.includes(kind)) ||
          !/^(?:[1-9]|[1-4]\d|50)$/.test(rawLimit) || q.length>80 || /[\u0000-\u001f]/.test(q) || (!area && q.length<2))
        return send(400,{error:'Use a pilot area or at least two search characters and a limit from 1 to 50.'});
      const limit=Number(rawLimit);
      const rows=select.all({$area:area,$q:q,$kind:kind,$feed:feed,$limit:limit+1});
      return send(200,{metadata:meta,hasMore:rows.length>limit,places:rows.slice(0,limit)});
    } catch {
      return send(503,{error:'Transit directory unavailable'});
    }
  };
  return {handler, meta, findNearby, close:()=>db.close()};
}

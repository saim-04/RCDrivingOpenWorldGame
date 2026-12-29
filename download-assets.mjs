/**
 * Downloads all CC0 1.0 Poly Haven assets (HDRI sky, 1k PBR textures, and compact glTF models)
 * into ./public/assets/ so the game runs 100% locally with zero runtime CDN dependency.
 *
 * Usage: node download-assets.mjs
 */

import fs from 'node:fs';
import path from 'node:path';

const API = 'https://api.polyhaven.com/files';

const TEXTURE_SETS = [
  ['cobble', 'cobblestone_02'],
  ['paving', 'rectangular_paving'],
  ['forest_dirt', 'forest_ground_04'],
  ['gravel', 'gravel'],
  ['farm_dirt', 'brown_mud_02'],
  ['grass', 'grass_ground'],
  ['planks', 'brown_planks_04'],
  ['stone_wall', 'stone_wall'],
  ['roof_tile', 'clay_roof_tiles'],
  ['bark', 'bark_brown_02'],
];

const MODELS = ['barrel_03', 'fern_02', 'painted_wooden_bench'];

async function getJson(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url} -> HTTP ${res.status}`);
  return res.json();
}

async function download(url, dest) {
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url} -> HTTP ${res.status}`);
  const buf = Buffer.from(await res.arrayBuffer());
  fs.writeFileSync(dest, buf);
  return buf.length;
}

async function main() {
  console.log('Downloading CC0 summer HDRI sky from Poly Haven...');
  const hdri = await getJson(`${API}/kloofendal_48d_partly_cloudy_puresky`);
  const hdriUrl = hdri.hdri['1k'].hdr.url;
  const hdriBytes = await download(hdriUrl, 'public/assets/hdri/summer_sky_1k.hdr');
  console.log(`  OK summer_sky_1k.hdr (${Math.round(hdriBytes / 1024)} KB)`);

  console.log('Downloading CC0 1k PBR texture sets (Diffuse + Normal + Roughness)...');
  for (const [alias, id] of TEXTURE_SETS) {
    const info = await getJson(`${API}/${id}`);
    let total = 0;
    if (info.Diffuse?.['1k']?.jpg?.url) {
      total += await download(info.Diffuse['1k'].jpg.url, `public/assets/textures/${alias}_diff.jpg`);
    }
    if (info.nor_gl?.['1k']?.jpg?.url) {
      total += await download(info.nor_gl['1k'].jpg.url, `public/assets/textures/${alias}_nor.jpg`);
    }
    if (info.Rough?.['1k']?.jpg?.url) {
      total += await download(info.Rough['1k'].jpg.url, `public/assets/textures/${alias}_rough.jpg`);
    }
    console.log(`  OK ${alias} (${id}) — ${Math.round(total / 1024)} KB`);
  }

  console.log('Downloading CC0 1k glTF models...');
  for (const id of MODELS) {
    const info = await getJson(`${API}/${id}`);
    const gltf = info.gltf?.['1k']?.gltf;
    if (!gltf) continue;
    let total = await download(gltf.url, `public/assets/models/${id}/${id}.gltf`);
    for (const [rel, meta] of Object.entries(gltf.include || {})) {
      total += await download(meta.url, `public/assets/models/${id}/${rel}`);
    }
    console.log(`  OK ${id} — ${Math.round(total / 1024)} KB`);
  }

  console.log('Done! All local CC0 assets are ready under public/assets/.');
}

main().catch((err) => {
  console.error('Asset download failed:', err);
  process.exit(1);
});

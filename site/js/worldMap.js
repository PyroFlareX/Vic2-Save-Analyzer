// Decode the bundled province index map and recolor it from the save's owners.
// worldmap.png pixels encode province id as (id & 255, id >> 8, 255); sea is 0.
// No game art is parsed at runtime beyond this compact derived raster.

export const MAP_WIDTH = 1123;
export const MAP_HEIGHT = 432;
const MAP_URL = './assets/worldmap.png';

let mapImage = null;
let mapReady = null;
const mapWaiters = [];

export function loadWorldMapImage() {
  if (mapReady) return mapReady;
  mapReady = new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      mapImage = img;
      resolve(img);
      for (const waiter of mapWaiters.splice(0)) waiter(img);
    };
    img.onerror = () => reject(new Error('Could not load the world map image'));
    img.src = MAP_URL;
  });
  return mapReady;
}

export function provinceOwners(economy) {
  const owners = new Map();
  const countries = economy?.countries;
  if (!countries || typeof countries !== 'object') return owners;
  for (const [tag, entry] of Object.entries(countries)) {
    for (const province of entry?.pops?.provinces ?? []) {
      const id = Number(province?.id);
      if (Number.isFinite(id) && id > 0) owners.set(Math.round(id), tag);
    }
  }
  return owners;
}

export function tagColor(tag, selectedTag = '', playerTag = '') {
  const t = String(tag || '');
  if (t === selectedTag) return '#f3c76d';
  if (t === playerTag) return '#f6da87';
  const hash = Array.from(t).reduce((h, c) => (h * 33 + c.charCodeAt(0)) >>> 0, 0);
  const hue = hash % 360;
  return `hsl(${hue} 58% 52%)`;
}

export function drawWorldMap(economy, canvas, opts = {}) {
  if (!canvas) return null;
  const ctx = canvas.getContext('2d');
  canvas.width = opts.width || MAP_WIDTH;
  canvas.height = opts.height || MAP_HEIGHT;
  const owners = opts.owners || provinceOwners(economy);
  const selectedTag = opts.selectedTag || '';
  const playerTag = opts.playerTag || economy?.player || '';
  const draw = img => {
    const source = document.createElement('canvas');
    source.width = MAP_WIDTH;
    source.height = MAP_HEIGHT;
    const sctx = source.getContext('2d');
    sctx.drawImage(img, 0, 0, MAP_WIDTH, MAP_HEIGHT);
    const pixels = sctx.getImageData(0, 0, MAP_WIDTH, MAP_HEIGHT).data;
    const out = sctx.createImageData(MAP_WIDTH, MAP_HEIGHT);
    const rgbCache = new Map();
    const rgbFor = tag => {
      if (rgbCache.has(tag)) return rgbCache.get(tag);
      const rgb = parseColor(tagColor(tag, selectedTag, playerTag));
      rgbCache.set(tag, rgb);
      return rgb;
    };
    for (let sy = 0; sy < MAP_HEIGHT; sy++) {
      const dy = MAP_HEIGHT - 1 - sy; // game BMP/positions are south-up; render north-up.
      for (let x = 0; x < MAP_WIDTH; x++) {
        const i = (sy * MAP_WIDTH + x) * 4;
        const oi = (dy * MAP_WIDTH + x) * 4;
        const r = pixels[i], g = pixels[i + 1], b = pixels[i + 2];
        if (b >= 250) {
          const id = r + (g << 8);
          const tag = owners.get(id);
          if (tag) {
            const rgb = rgbFor(tag);
            out.data[oi] = rgb[0]; out.data[oi + 1] = rgb[1]; out.data[oi + 2] = rgb[2];
            out.data[oi + 3] = tag === selectedTag ? 255 : 205;
          } else {
            out.data[oi] = 42; out.data[oi + 1] = 52; out.data[oi + 2] = 48; out.data[oi + 3] = 255;
          }
        } else {
          out.data[oi] = 13; out.data[oi + 1] = 16; out.data[oi + 2] = 15; out.data[oi + 3] = 255;
        }
      }
    }
    sctx.putImageData(out, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
  };
  if (mapImage) {
    draw(mapImage);
  } else {
    mapWaiters.push(draw);
    loadWorldMapImage().catch(() => {
      ctx.fillStyle = '#101312';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
    });
  }
  return canvas;
}

function parseColor(value) {
  const hex = /^#([0-9a-f]{6})$/i.exec(value || '');
  if (hex) {
    const n = parseInt(hex[1], 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }
  const match = /hsl\(([\d.]+)\s+([\d.]+)%\s+([\d.]+)%\)/.exec(value || '');
  if (!match) return [120, 120, 120];
  const h = Number(match[1]) / 360;
  const s = Number(match[2]) / 100;
  const l = Number(match[3]) / 100;
  const hue2rgb = (p, q, t) => {
    if (t < 0) t += 1;
    if (t > 1) t -= 1;
    if (t < 1 / 6) return p + (q - p) * 6 * t;
    if (t < 1 / 2) return q;
    if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
    return p;
  };
  if (s === 0) return [Math.round(l * 255), Math.round(l * 255), Math.round(l * 255)];
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  return [
    Math.round(hue2rgb(p, q, h + 1 / 3) * 255),
    Math.round(hue2rgb(p, q, h) * 255),
    Math.round(hue2rgb(p, q, h - 1 / 3) * 255)
  ];
}

export function mapCanvas(economy, opts = {}) {
  const canvas = document.createElement('canvas');
  drawWorldMap(economy, canvas, opts);
  return canvas;
}

export function ownershipStats(economy) {
  const owners = provinceOwners(economy);
  const counts = new Map();
  for (const tag of owners.values()) counts.set(tag, (counts.get(tag) ?? 0) + 1);
  const rows = Array.from(counts.entries())
    .map(([tag, provinces]) => {
      const entry = economy?.countries?.[tag];
      const pops = entry?.pops;
      return {
        tag,
        provinces,
        population: Number(pops?.total) || 0,
        literacy: Number(pops?.literacy) || 0,
        rgoIncome: Number(entry?.production?.rgo?.totalIncome) || 0
      };
    })
    .sort((a, b) => b.provinces - a.provinces || b.population - a.population || a.tag.localeCompare(b.tag));
  return rows;
}

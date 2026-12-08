#!/usr/bin/env node
/**
 * Khởi tạo & khôi phục dữ liệu mẫu công khai (tin đăng + ảnh PNG) cho Dorm Trading Platform.
 *
 * - Tự động bỏ qua các tin mẫu đã tồn tại và ảnh vẫn còn (HTTP 200).
 * - Nếu backend trên Azure Container Apps vừa restart/redeploy làm mất file ảnh tạm (HTTP 404),
 *   script tự động upload lại ảnh mới và cập nhật (PUT) vào đúng tin cũ — KHÔNG tạo trùng tin.
 *
 * Cách chạy:
 *   node scripts/seed-azure-demo.mjs
 *   node scripts/seed-azure-demo.mjs --force-reupload
 *   API_BASE_URL=http://localhost:8082/api/v1 node scripts/seed-azure-demo.mjs
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_PATH = path.join(__dirname, 'demo-listings-data.json');
const DEFAULT_BASE = 'https://dorm-backend.politeriver-f6d93ff8.eastasia.azurecontainerapps.io/api/v1';

const BASE = (process.env.API_BASE_URL || DEFAULT_BASE).trim().replace(/\/+$/, '');
const FORCE_REUPLOAD = process.argv.includes('--force-reupload');

const data = JSON.parse(fs.readFileSync(DATA_PATH, 'utf8'));
const PASSWORD = process.env.DEMO_PASSWORD || data.defaultPassword || 'DormDemo!2026';

// Sinh file PNG màu hợp lệ bằng thuần Node.js (không cần thư viện ngoài)
function makePng(w, h, [r, g, b], [r2, g2, b2]) {
  const crcTable = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    crcTable[n] = c >>> 0;
  }
  const crc32 = (buf) => {
    let c = 0xffffffff;
    for (let i = 0; i < buf.length; i++) c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type, payload) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(payload.length, 0);
    const t = Buffer.from(type, 'ascii');
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(Buffer.concat([t, payload])), 0);
    return Buffer.concat([len, t, payload, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;
  ihdr[9] = 2; // RGB
  const raw = Buffer.alloc(h * (1 + w * 3));
  for (let y = 0; y < h; y++) {
    const rowStart = y * (1 + w * 3);
    raw[rowStart] = 0;
    const t = y / Math.max(1, h - 1);
    const rr = Math.round(r + (r2 - r) * t);
    const gg = Math.round(g + (g2 - g) * t);
    const bb = Math.round(b + (b2 - b) * t);
    for (let x = 0; x < w; x++) {
      const inCard = x > w * 0.24 && x < w * 0.76 && y > h * 0.26 && y < h * 0.74;
      const inAccent = x > w * 0.32 && x < w * 0.68 && y > h * 0.42 && y < h * 0.58;
      const idx = rowStart + 1 + x * 3;
      if (inAccent) {
        raw[idx] = rr;
        raw[idx + 1] = gg;
        raw[idx + 2] = bb;
      } else if (inCard) {
        raw[idx] = 255;
        raw[idx + 1] = 255;
        raw[idx + 2] = 255;
      } else {
        raw[idx] = rr;
        raw[idx + 1] = gg;
        raw[idx + 2] = bb;
      }
    }
  }
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

async function waitForHealth() {
  for (let attempt = 1; attempt <= 6; attempt++) {
    try {
      const res = await fetch(`${BASE}/health`, { signal: AbortSignal.timeout(45000) });
      if (res.ok) {
        const body = await res.json();
        if (body?.database === 'CONNECTED') {
          console.log(`[OK] Backend healthy: ${BASE}`);
          return;
        }
      }
      console.log(`[WAIT] /health returned ${res.status} (lần ${attempt}/6, có thể container đang tỉnh từ Min=0)...`);
    } catch (err) {
      console.log(`[WAIT] /health error (${err.message}, lần ${attempt}/6)...`);
    }
    await new Promise((r) => setTimeout(r, 8000));
  }
  throw new Error(`Backend không sẵn sàng tại ${BASE}/health`);
}

async function fetchRetry(url, init = {}, retries = 3) {
  let lastErr;
  for (let i = 1; i <= retries; i++) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(30000), ...init });
      if (res.status === 503 && i < retries) {
        await new Promise((r) => setTimeout(r, 3000 * i));
        continue;
      }
      return res;
    } catch (err) {
      lastErr = err;
      if (i < retries) await new Promise((r) => setTimeout(r, 2000 * i));
    }
  }
  throw lastErr;
}

async function login(email) {
  const res = await fetchRetry(`${BASE}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password: PASSWORD, client: 'mobile' }),
  });
  const body = await res.json();
  if (!res.ok || !body?.token) {
    throw new Error(
      `Đăng nhập ${email} thất bại (${res.status}): ${JSON.stringify(body)}. `
      + 'Hãy đảm bảo backend đã bật SPRING_PROFILES_ACTIVE=demo và APP_DEMO_SEED_ENABLED=true.'
    );
  }
  return body.token;
}

async function uploadImage(token, filename, pngBuffer) {
  const form = new FormData();
  form.append('files', new Blob([pngBuffer], { type: 'image/png' }), filename);
  const res = await fetchRetry(`${BASE}/media/images`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: form,
  });
  const body = await res.json();
  if (!res.ok) throw new Error(`Upload ${filename} thất bại (${res.status}): ${JSON.stringify(body)}`);
  const first = body.items?.[0] || body.files?.[0] || body[0];
  const url = first?.url || first?.imageUrl || body.urls?.[0];
  if (!url) throw new Error(`Không tìm thấy URL ảnh trong phản hồi upload: ${JSON.stringify(body)}`);
  return url;
}

async function isImageAlive(url) {
  if (!url) return false;
  try {
    const resolved = url.startsWith('http') ? url : `${BASE.replace(/\/api\/v1$/, '')}${url}`;
    const res = await fetchRetry(resolved, { method: 'GET' }, 2);
    return res.ok;
  } catch {
    return false;
  }
}

async function listMyListings(token) {
  const res = await fetchRetry(`${BASE}/listings/mine?page=0&size=50`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  const body = await res.json();
  if (!res.ok) throw new Error(`Không lấy được danh sách tin của tôi (${res.status}): ${JSON.stringify(body)}`);
  return body.items || [];
}

async function getListingDetail(token, id) {
  const res = await fetchRetry(`${BASE}/listings/${id}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  const body = await res.json();
  if (!res.ok) throw new Error(`Không lấy được chi tiết tin ${id} (${res.status}): ${JSON.stringify(body)}`);
  return body;
}

async function createInventoryItem(token, item, imageUrl) {
  const res = await fetch(`${BASE}/inventory`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      ten: item.name,
      tinhTrang: item.condition,
      hinhAnh: [imageUrl],
    }),
  });
  const body = await res.json();
  if (!res.ok) throw new Error(`Tạo đồ vật "${item.name}" thất bại (${res.status}): ${JSON.stringify(body)}`);
  return body.id || body.maVat;
}

async function createListing(token, payload) {
  const res = await fetch(`${BASE}/listings`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(payload),
  });
  const body = await res.json();
  if (!res.ok) throw new Error(`Đăng tin "${payload.title}" thất bại (${res.status}): ${JSON.stringify(body)}`);
  return body.listing || body;
}

async function updateListingImage(token, detail, newImageUrl) {
  const itemIds = (detail.items || []).map((i) => i.id || i.maVat).filter(Boolean);
  const res = await fetch(`${BASE}/listings/${detail.id}`, {
    method: 'PUT',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      action: 'KEEP',
      title: detail.title,
      description: detail.description,
      condition: detail.condition,
      priceVnd: detail.priceVnd,
      categoryId: detail.categoryId,
      locationCode: detail.locationCode,
      locationText: detail.locationText,
      latitude: detail.latitude,
      longitude: detail.longitude,
      courseCode: detail.courseCode,
      courseName: detail.courseName,
      author: detail.author,
      images: [newImageUrl],
      itemIds,
      version: detail.version,
    }),
  });
  const body = await res.json();
  if (!res.ok) throw new Error(`Cập nhật lại ảnh cho tin "${detail.title}" thất bại (${res.status}): ${JSON.stringify(body)}`);
  return body.listing || body;
}

await waitForHealth();

const tokensByEmail = new Map();
const mineByEmail = new Map();

for (const entry of data.listings) {
  if (!tokensByEmail.has(entry.ownerEmail)) {
    const token = await login(entry.ownerEmail);
    tokensByEmail.set(entry.ownerEmail, token);
    mineByEmail.set(entry.ownerEmail, await listMyListings(token));
  }
}

let createdCount = 0;
let repairedCount = 0;
let okCount = 0;

for (const entry of data.listings) {
  const token = tokensByEmail.get(entry.ownerEmail);
  const mine = mineByEmail.get(entry.ownerEmail);
  const existing = mine.find(
    (l) => l.title === entry.listing.title && ['CONG_KHAI', 'CHO_DUYET', 'NHAP'].includes(l.status)
  );

  if (existing) {
    const alive = FORCE_REUPLOAD ? false : await isImageAlive(existing.thumbnailUrl);
    if (alive) {
      okCount++;
      console.log(`[SKIP] Đã tồn tại & ảnh còn sống: ${existing.title}`);
      continue;
    }
    const png = makePng(480, 360, entry.imageColors[0], entry.imageColors[1]);
    const newImageUrl = await uploadImage(token, entry.imageFile, png);
    const detail = await getListingDetail(token, existing.id);
    await updateListingImage(token, detail, newImageUrl);
    repairedCount++;
    console.log(`[REPAIRED] Đã khôi phục ảnh mới cho tin: ${existing.title}`);
    continue;
  }

  const png = makePng(480, 360, entry.imageColors[0], entry.imageColors[1]);
  const imageUrl = await uploadImage(token, entry.imageFile, png);
  const itemIds = [];
  for (const item of entry.items) {
    itemIds.push(await createInventoryItem(token, item, imageUrl));
  }
  const created = await createListing(token, {
    action: 'PUBLISH',
    ...entry.listing,
    images: [imageUrl],
    itemIds,
  });
  createdCount++;
  console.log(`[CREATED] ${created.status} (${created.priceVnd}đ): ${created.title}`);
}

const publicRes = await fetch(`${BASE}/listings?page=0&size=20`);
const publicBody = await publicRes.json();
console.log('\n=== TỔNG KẾT ===');
console.log(JSON.stringify({
  apiBaseUrl: BASE,
  created: createdCount,
  repairedImages: repairedCount,
  alreadyOk: okCount,
  totalPublicListingsNow: publicBody.totalElements,
}, null, 2));

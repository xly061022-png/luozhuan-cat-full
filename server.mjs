import { createServer } from "node:http";
import { createHash, randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";

const dataDir = resolve(process.env.DATA_DIR || "./data");
const host = process.env.HOST || "127.0.0.1";
const port = Number(process.env.PORT || 3001);
const publicOrigin = process.env.PUBLIC_ORIGIN ? new URL(process.env.PUBLIC_ORIGIN).origin : null;
const photoLimit = 1024 * 1024;
const pageSize = 24;
const idPattern = /^\d{13}-[a-f0-9-]{36}$/;
const cookieName = "cat_archive_owner";
const webDir = fileURLToPath(new URL("./dist/", import.meta.url));
const publicImages = new Map([
  ["/cat-archive-cover.jpg", "image/jpeg"],
  ["/cat-archive-logo.jpg", "image/jpeg"],
  ["/cat-mark.svg", "image/svg+xml"],
]);

mkdirSync(dataDir, { recursive: true, mode: 0o700 });
const db = new DatabaseSync(resolve(dataDir, "archive.sqlite"), { enableForeignKeyConstraints: true });
db.exec(`
  PRAGMA journal_mode=DELETE;
  PRAGMA busy_timeout=5000;
  CREATE TABLE IF NOT EXISTS cats (
    id TEXT PRIMARY KEY, name TEXT NOT NULL, gender TEXT NOT NULL, personality TEXT NOT NULL,
    createdAt TEXT NOT NULL, ownerHash TEXT, image BLOB NOT NULL
  );
  CREATE TABLE IF NOT EXISTS daily_photos (
    id TEXT PRIMARY KEY, catId TEXT NOT NULL REFERENCES cats(id) ON DELETE CASCADE,
    caption TEXT NOT NULL, createdAt TEXT NOT NULL, ownerHash TEXT, image BLOB NOT NULL
  );
  CREATE TABLE IF NOT EXISTS danmaku (
    id TEXT PRIMARY KEY, catId TEXT NOT NULL REFERENCES cats(id) ON DELETE CASCADE,
    message TEXT NOT NULL, createdAt TEXT NOT NULL, ownerHash TEXT
  );
  CREATE INDEX IF NOT EXISTS daily_by_cat ON daily_photos(catId, id DESC);
  CREATE INDEX IF NOT EXISTS messages_by_cat ON danmaku(catId, id DESC);
`);

const catFields = "id,name,gender,personality,createdAt,ownerHash";
const photoFields = "id,catId,caption,createdAt,ownerHash";
const messageFields = "id,catId,message,createdAt,ownerHash";
const findCat = db.prepare("SELECT " + catFields + " FROM cats WHERE id=?");
const listCats = db.prepare("SELECT " + catFields + " FROM cats WHERE id<? ORDER BY id DESC LIMIT ?");
const listDaily = db.prepare("SELECT " + photoFields + " FROM daily_photos WHERE catId=? AND id<? ORDER BY id DESC LIMIT ?");
const listMessages = db.prepare("SELECT " + messageFields + " FROM danmaku WHERE catId=? ORDER BY id DESC LIMIT 40");
const newest = db.prepare("SELECT createdAt FROM daily_photos WHERE catId=? ORDER BY id DESC LIMIT 1");
const findImage = db.prepare("SELECT image FROM cats WHERE id=? UNION ALL SELECT image FROM daily_photos WHERE id=? LIMIT 1");
const addCat = db.prepare("INSERT INTO cats(id,name,gender,personality,createdAt,ownerHash,image) VALUES(?,?,?,?,?,?,?)");
const addPhoto = db.prepare("INSERT INTO daily_photos(id,catId,caption,createdAt,ownerHash,image) VALUES(?,?,?,?,?,?)");
const addMessage = db.prepare("INSERT INTO danmaku(id,catId,message,createdAt,ownerHash) VALUES(?,?,?,?,?)");
const removeCat = db.prepare("DELETE FROM cats WHERE id=? AND ownerHash=?");
const removePhoto = db.prepare("DELETE FROM daily_photos WHERE id=? AND catId=? AND ownerHash=?");
const removeMessage = db.prepare("DELETE FROM danmaku WHERE id=? AND catId=? AND ownerHash=?");

class ApiError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function response(data, status = 200, headers = {}) {
  return Response.json(data, { status, headers: { "Cache-Control": "no-store", ...headers } });
}

function currentToken(request) {
  return request.headers.cookie?.split(";").map(pair => pair.trim())
    .find(pair => pair.startsWith(cookieName + "="))?.slice(cookieName.length + 1);
}

function hash(token) {
  return token && /^[a-f0-9-]{36}$/.test(token)
    ? createHash("sha256").update(token).digest("hex") : null;
}

function ownerForSubmission(request, origin) {
  const previous = hash(currentToken(request));
  if (previous) return { owner: previous, headers: {} };
  const token = randomUUID();
  const secure = origin.startsWith("https:") ? "; Secure" : "";
  return {
    owner: hash(token),
    headers: { "Set-Cookie": cookieName + "=" + token + "; Path=/; Max-Age=31536000; HttpOnly; SameSite=Lax" + secure },
  };
}

function expose({ ownerHash, ...item }, owner) {
  return { ...item, canDelete: Boolean(owner && ownerHash === owner) };
}

function record() {
  const now = Date.now();
  return { id: String(now).padStart(13, "0") + "-" + randomUUID(), createdAt: new Date(now).toISOString() };
}

async function formData(request, limit) {
  const length = Number(request.headers["content-length"]);
  if (length > limit) throw new ApiError(413, "提交内容过大。");
  const contentType = request.headers["content-type"] ?? "";
  if (!contentType.toLowerCase().startsWith("multipart/form-data;"))
    throw new ApiError(415, "请使用 multipart/form-data 提交。");
  const chunks = [];
  let bytes = 0;
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    bytes += chunk.length;
    if (bytes > limit) throw new ApiError(413, "提交内容过大。");
    chunks.push(chunk);
  }
  try {
    return await new Response(Buffer.concat(chunks), { headers: { "Content-Type": contentType } }).formData();
  } catch {
    throw new ApiError(400, "无法读取提交内容。");
  }
}

function textField(form, key, max, required = true) {
  const value = form.get(key);
  const text = typeof value === "string" ? value.trim() : "";
  if ((required && !text) || text.length > max)
    throw new ApiError(400, "请检查 " + key + " 字段的内容和长度。");
  return text;
}

async function jpeg(form) {
  const file = form.get("photo");
  if (!(file instanceof File) || file.type !== "image/jpeg" || file.size < 4 || file.size > photoLimit)
    throw new ApiError(400, "请选择有效的 JPEG 照片。");
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (bytes[0] !== 255 || bytes[1] !== 216 || bytes[2] !== 255 ||
      bytes.at(-2) !== 255 || bytes.at(-1) !== 217)
    throw new ApiError(400, "无法识别这张照片。");
  return bytes;
}

function cursor(url) {
  const before = url.searchParams.get("before");
  if (before && !idPattern.test(before)) throw new ApiError(400, "分页游标无效。");
  return before || "~";
}

function requireCat(id) {
  const cat = findCat.get(id);
  if (!cat) throw new ApiError(404, "没有找到这份猫咪档案。");
  return cat;
}

async function archive(request, url, origin, owner) {
  if (request.method === "GET") {
    const rows = listCats.all(cursor(url), pageSize + 1);
    return response({ items: rows.slice(0, pageSize).map(item => expose(item, owner)), more: rows.length > pageSize });
  }
  if (request.method !== "POST") throw new ApiError(405, "不支持此请求方法。");
  const form = await formData(request, photoLimit + 16000);
  const name = textField(form, "name", 30);
  const gender = textField(form, "gender", 5);
  const personality = textField(form, "personality", 300);
  if (!["公猫", "母猫", "未知"].includes(gender)) throw new ApiError(400, "请选择有效的性别。");
  const image = await jpeg(form);
  const submission = ownerForSubmission(request, origin);
  const item = { ...record(), name, gender, personality, ownerHash: submission.owner };
  addCat.run(item.id, name, gender, personality, item.createdAt, item.ownerHash, image);
  return response(expose(item, submission.owner), 201, submission.headers);
}

async function detail(request, url, origin, owner, id) {
  const cat = requireCat(id);
  const kind = url.searchParams.get("kind");
  if (request.method === "GET") {
    const rows = listDaily.all(id, cursor(url), pageSize + 1);
    return response({
      cat: expose(cat, owner), updatedAt: newest.get(id)?.createdAt ?? cat.createdAt,
      photos: rows.slice(0, pageSize).map(item => expose(item, owner)), more: rows.length > pageSize,
      messages: listMessages.all(id).map(item => expose(item, owner)),
    });
  }
  if (request.method === "DELETE") {
    if (!owner) throw new ApiError(403, "只能删除自己提交的内容。");
    let result;
    if (kind === "cat") {
      result = removeCat.run(id, owner);
    } else if (kind === "photo" || kind === "danmaku") {
      const item = url.searchParams.get("item") || "";
      if (!idPattern.test(item)) throw new ApiError(400, "内容编号无效。");
      result = (kind === "photo" ? removePhoto : removeMessage).run(item, id, owner);
    } else {
      throw new ApiError(400, "未知的删除类型。");
    }
    if (!result.changes) throw new ApiError(403, "只能删除自己提交的内容。");
    return new Response(null, { status: 204, headers: { "Cache-Control": "no-store" } });
  }
  if (request.method !== "POST") throw new ApiError(405, "不支持此请求方法。");
  if (kind !== "photo" && kind !== "danmaku") throw new ApiError(400, "未知的提交类型。");
  const form = await formData(request, kind === "photo" ? photoLimit + 16000 : 4096);
  const submission = ownerForSubmission(request, origin);
  const item = { ...record(), catId: id, ownerHash: submission.owner };
  if (kind === "photo") {
    const caption = textField(form, "caption", 200, false);
    const image = await jpeg(form);
    requireCat(id);
    addPhoto.run(item.id, id, caption, item.createdAt, item.ownerHash, image);
    return response(expose({ ...item, caption }, submission.owner), 201, submission.headers);
  }
  const message = textField(form, "message", 80);
  requireCat(id);
  addMessage.run(item.id, id, message, item.createdAt, item.ownerHash);
  return response(expose({ ...item, message }, submission.owner), 201, submission.headers);
}

async function serveWeb(pathname) {
  let file;
  let type;
  let cache = "no-cache";
  if (pathname === "/" || /^\/cats\/\d{13}-[a-f0-9-]{36}\/?$/.test(pathname)) {
    file = "index.html";
    type = "text/html; charset=utf-8";
  } else if (publicImages.has(pathname)) {
    file = pathname.slice(1);
    type = publicImages.get(pathname);
  } else if (/^\/assets\/[\w-]+\.(js|css)$/.test(pathname)) {
    file = pathname.slice(1);
    type = pathname.endsWith(".css") ? "text/css; charset=utf-8" : "text/javascript; charset=utf-8";
    cache = "public, max-age=31536000, immutable";
  } else {
    throw new ApiError(404, "页面不存在。");
  }
  try {
    return new Response(await readFile(resolve(webDir, file)), { headers: {
      "Content-Type": type, "Cache-Control": cache, "X-Content-Type-Options": "nosniff",
    } });
  } catch (error) {
    if (error.code === "ENOENT") throw new ApiError(404, "找不到网页文件。");
    throw error;
  }
}

async function route(request) {
  const origin = publicOrigin || "http://" + request.headers.host;
  const url = new URL(request.url, origin);
  if (["POST", "DELETE"].includes(request.method) && request.headers.origin !== origin)
    throw new ApiError(403, "请从网站页面操作。");

  if (url.pathname === "/healthz" && request.method === "GET") return response({ ok: true });
  if (["GET", "HEAD"].includes(request.method) && !url.pathname.startsWith("/api/"))
    return serveWeb(url.pathname);
  const owner = hash(currentToken(request));
  if (url.pathname === "/api/cats") return archive(request, url, origin, owner);

  const [, api, collection, id, extra] = url.pathname.split("/");
  if (api !== "api" || !idPattern.test(id ?? "") || extra !== undefined)
    throw new ApiError(404, "接口不存在。");
  if (collection === "cats") return detail(request, url, origin, owner, id);
  if (collection === "photo" && request.method === "GET") {
    const image = findImage.get(id, id)?.image;
    if (image) return new Response(image, {
      headers: { "Content-Type": "image/jpeg", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" },
    });
  }
  throw new ApiError(404, "内容不存在。");
}

const server = createServer({ requestTimeout: 30000, headersTimeout: 10000 }, async (request, reply) => {
  let result;
  try {
    result = await route(request);
  } catch (error) {
    if (!(error instanceof ApiError)) console.error(error);
    result = response({ error: error instanceof ApiError ? error.message : "服务器暂时无法完成请求。" }, error.status || 500);
  }
  if (reply.destroyed) return;
  const headers = Object.fromEntries(result.headers);
  if (!request.complete) headers.Connection = "close";
  const body = result.body && request.method !== "HEAD" ? Buffer.from(await result.arrayBuffer()) : undefined;
  reply.writeHead(result.status, headers);
  reply.end(body);
});
server.listen(port, host, () => console.log("猫咪档案后端正在监听 http://" + host + ":" + server.address().port));
for (const signal of ["SIGINT", "SIGTERM"]) {
  process.once(signal, () => server.close(() => db.close()));
}


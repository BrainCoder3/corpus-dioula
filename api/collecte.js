import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { neon } from "@neondatabase/serverless";

const MAX_AUDIO = 2 * 1024 * 1024;
const MAX_BASE64 = Math.ceil(MAX_AUDIO / 3) * 4;
const ID_PATTERN = /^[0-9a-f]{32}$/;
const HASH_PATTERN = /^[0-9a-f]{64}$/i;
const SPEAKER_PATTERN = /^[A-Za-z0-9_-]{3,32}$/;
const AUDIO_TYPES = new Set(["audio/webm", "audio/ogg", "audio/mp4", "audio/wav"]);
const COOKIE_NAME = "__Host-dioula-admin";
const SESSION_SECONDS = 8 * 60 * 60;
const PUBLIC_METHODS = { phrases: "GET", submit: "POST", login: "POST", session: "GET", logout: "POST" };
const ADMIN_METHODS = { list: "GET", update: "PATCH", delete: "DELETE", audio: "GET" };
const COLUMNS = "id, phrase_id, speaker_code, prompt, region, transcript, participant_transcript, duration_ms, created_at, verified, audio_mime";
const REVIEW_COLUMNS = COLUMNS + ", (SELECT phrases.prompt_fr FROM dioula_phrases AS phrases "
  + "WHERE phrases.id = dioula_recordings.phrase_id) AS prompt_fr";

class RequestError extends Error {
  constructor(status, message, code) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

function database() {
  if (!process.env.DATABASE_URL) {
    throw new RequestError(503, "La base de collecte en ligne n’est pas configurée.");
  }
  return neon(process.env.DATABASE_URL);
}

function ensureSameOrigin(request, url) {
  const origin = request.headers.get("origin");
  const site = request.headers.get("sec-fetch-site");
  if (site === "cross-site" || site === "same-site" || (origin !== null && origin !== url.origin)) {
    throw new RequestError(403, "Requête refusée. Ouvre directement le site de collecte.");
  }
}

async function jsonBody(request) {
  const type = request.headers.get("content-type")?.split(";", 1)[0].trim().toLowerCase();
  if (type !== "application/json") {
    throw new RequestError(415, "Le formulaire doit être envoyé au format JSON.");
  }
  if (Number(request.headers.get("content-length")) > MAX_BASE64 + 16_384) {
    throw new RequestError(413, "Le formulaire dépasse la taille maximale.");
  }

  let body;
  try {
    body = await request.json();
  } catch {
    throw new RequestError(400, "Le formulaire est illisible.");
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    throw new RequestError(400, "Le formulaire est illisible.");
  }
  return body;
}

function json(status, body, headers = {}) {
  return Response.json(body, { status, headers });
}

function sha256(value) {
  return createHash("sha256").update(value).digest("hex");
}

function matchesSecret(value, expected) {
  if (!HASH_PATTERN.test(expected || "")) {
    throw new RequestError(503, "L’accès à la collecte en ligne n’est pas configuré.");
  }
  if (typeof value !== "string" || !value || value.length > 300) return false;
  const actual = createHash("sha256").update(value.trim()).digest();
  return timingSafeEqual(actual, Buffer.from(expected, "hex"));
}

function sessionKey() {
  const key = process.env.DIOULA_SESSION_KEY;
  return typeof key === "string" && key.length >= 32 ? key : null;
}

function signSession(payload, key) {
  return createHmac("sha256", key).update(payload).digest("base64url");
}

function cookieValue(request) {
  const header = request.headers.get("cookie");
  if (!header) return "";
  const item = header.split(";").map((part) => part.trim()).find((part) => part.startsWith(COOKIE_NAME + "="));
  return item?.slice(COOKIE_NAME.length + 1) || "";
}

function authenticated(request) {
  const key = sessionKey();
  if (!key) return false;
  const match = /^(\d{10,12})\.([A-Za-z0-9_-]{22})\.([A-Za-z0-9_-]{43})$/.exec(cookieValue(request));
  if (!match) return false;

  const [, expires, nonce, signature] = match;
  const now = Math.floor(Date.now() / 1000);
  const expiration = Number(expires);
  if (expiration <= now || expiration > now + SESSION_SECONDS) return false;
  return timingSafeEqual(
    Buffer.from(signature),
    Buffer.from(signSession(expires + "." + nonce, key))
  );
}

function cookie(value, age) {
  return COOKIE_NAME + "=" + value + "; Path=/; Max-Age=" + age + "; HttpOnly; Secure; SameSite=Strict";
}

async function login(request) {
  const key = sessionKey();
  if (!key) throw new RequestError(503, "L’accès à la collecte en ligne n’est pas configuré.");
  const body = await jsonBody(request);
  if (!matchesSecret(body.password, process.env.DIOULA_ADMIN_HASH)) {
    throw new RequestError(401, "Mot de passe de gestion incorrect.");
  }
  const expiration = Math.floor(Date.now() / 1000) + SESSION_SECONDS;
  const payload = expiration + "." + randomBytes(16).toString("base64url");
  const value = payload + "." + signSession(payload, key);
  return json(200, { authenticated: true }, { "Set-Cookie": cookie(value, SESSION_SECONDS) });
}

function textField(body, field, limit, label) {
  const value = body[field] ?? "";
  if (typeof value !== "string" || value.includes("\0") || value.length > limit) {
    throw new RequestError(400, label + " doit contenir au plus " + limit + " caractères.");
  }
  return value.trim();
}

function checkedId(value) {
  if (typeof value !== "string" || !ID_PATTERN.test(value)) {
    throw new RequestError(400, "L’identifiant de l’extrait est invalide.");
  }
  return value;
}

function readAudio(body) {
  const type = typeof body.audio_mime === "string"
    ? body.audio_mime.split(";", 1)[0].trim().toLowerCase() : "";
  if (!AUDIO_TYPES.has(type)) throw new RequestError(415, "Ce format audio n’est pas pris en charge.");

  const encoded = body.audio_base64;
  if (typeof encoded !== "string" || !encoded) throw new RequestError(400, "Le fichier audio est illisible.");
  if (encoded.length > MAX_BASE64) throw new RequestError(413, "Le fichier audio dépasse 2 Mio.");
  const audio = Buffer.from(encoded, "base64");
  if (audio.length > MAX_AUDIO) throw new RequestError(413, "Le fichier audio dépasse 2 Mio.");
  if (!audio.length || audio.toString("base64") !== encoded) {
    throw new RequestError(400, "Le fichier audio est illisible.");
  }

  const isAudio = {
    "audio/webm": () => audio.subarray(0, 4).equals(Buffer.from([0x1a, 0x45, 0xdf, 0xa3])),
    "audio/ogg": () => audio.toString("latin1", 0, 4) === "OggS",
    "audio/mp4": () => audio.length >= 12 && audio.toString("latin1", 4, 8) === "ftyp",
    "audio/wav": () => audio.toString("latin1", 0, 4) === "RIFF" && audio.toString("latin1", 8, 12) === "WAVE"
  };
  if (!isAudio[type]()) throw new RequestError(400, "Le contenu audio ne correspond pas au format annoncé.");
  return { type, encoded };
}

function metadata(row) {
  return {
    id: row.id,
    phrase_id: row.phrase_id,
    speaker_code: row.speaker_code,
    prompt: row.prompt,
    region: row.region,
    transcript: row.transcript,
    participant_transcript: row.participant_transcript ?? "",
    ...(row.prompt_fr == null ? {} : { prompt_fr: row.prompt_fr }),
    duration_ms: row.duration_ms,
    created_at: new Date(row.created_at).toISOString(),
    verified: row.verified,
    audio_mime: row.audio_mime,
    audio_url: "/api/collecte?action=audio&id=" + row.id
  };
}

async function listPhrases() {
  const phrases = await database().query(
    "SELECT phrases.id, phrases.prompt_fr AS text, COALESCE(phrases.category, 'Autres phrases') AS category, phrases.difficulty, EXISTS ("
    + "SELECT 1 FROM dioula_recordings AS recordings WHERE recordings.phrase_id = phrases.id"
    + ") AS taken FROM dioula_phrases AS phrases WHERE phrases.active AND phrases.prompt_fr IS NOT NULL ORDER BY phrases.id"
  );
  return json(200, { phrases });
}

async function submit(request) {
  const body = await jsonBody(request);
  if (body.consent !== true) {
    throw new RequestError(400, "Le consentement est nécessaire avant l’enregistrement.");
  }

  const id = checkedId(body.upload_id);
  const phraseId = body.phrase_id;
  if (!Number.isInteger(phraseId) || phraseId < 1 || phraseId > 2147483647) {
    throw new RequestError(400, "Choisis une phrase dans la liste.");
  }
  const speaker = textField(body, "speaker_code", 32, "Le code locuteur");
  if (!SPEAKER_PATTERN.test(speaker)) {
    throw new RequestError(400, "Le code locuteur doit contenir entre 3 et 32 lettres, chiffres, tirets ou traits bas.");
  }
  if (!Number.isInteger(body.duration_ms) || body.duration_ms < 1000 || body.duration_ms > 25000) {
    throw new RequestError(400, "L’enregistrement doit durer entre 1 et 25 secondes.");
  }
  const participantTranscript = textField(body, "participant_transcript", 1000, "La transcription proposée");
  const { type, encoded } = readAudio(body);
  const recording = [phraseId, speaker, body.duration_ms, type, encoded];
  // A blank suggestion keeps the fingerprint used before suggestions were introduced.
  const fingerprint = sha256(JSON.stringify(participantTranscript ? [...recording, participantTranscript] : recording));
  const sql = database();
  const [created] = await sql.query(
    "INSERT INTO dioula_recordings "
    + "(id, upload_fingerprint, phrase_id, speaker_code, prompt, transcript, duration_ms, audio_mime, audio, consent_version, participant_transcript) "
    + "SELECT $1, $2, phrases.id, $4, 'libre', '', $5, $6, decode($7, 'base64'), 'collecte-dioula-v2', $8 "
    + "FROM dioula_phrases AS phrases WHERE phrases.id = $3 AND phrases.active AND phrases.prompt_fr IS NOT NULL "
    + "ON CONFLICT DO NOTHING RETURNING " + COLUMNS,
    [id, fingerprint, phraseId, speaker, body.duration_ms, type, encoded, participantTranscript]
  );
  if (created) return json(201, { record: metadata(created) });

  const [existing] = await sql.query(
    "SELECT recordings.upload_fingerprint, recordings.created_at, phrases.active, phrases.prompt_fr IS NOT NULL AS has_prompt "
    + "FROM dioula_phrases AS phrases LEFT JOIN dioula_recordings AS recordings ON recordings.id = $1 "
    + "WHERE phrases.id = $2",
    [id, phraseId]
  );
  if (!existing) throw new RequestError(404, "Cette phrase n’existe plus.", "phrase_missing");
  if (!existing.upload_fingerprint) {
    if (!existing.active) {
      throw new RequestError(409, "Cette phrase n’est plus disponible. Choisis-en une autre.", "phrase_unavailable");
    }
    if (!existing.has_prompt) throw new RequestError(404, "Cette phrase n’existe plus.", "phrase_missing");
    throw new RequestError(409, "Cette phrase a déjà été enregistrée. Choisis-en une autre.", "phrase_taken");
  }
  if (existing.upload_fingerprint !== fingerprint) {
    throw new RequestError(409, "Cet identifiant correspond à un autre extrait. Relance l’enregistrement.", "upload_conflict");
  }
  return json(201, { record: metadata({
    id, phrase_id: phraseId, speaker_code: speaker, prompt: "libre", region: "", transcript: "",
    participant_transcript: participantTranscript,
    duration_ms: body.duration_ms,
    created_at: existing.created_at, verified: false, audio_mime: type
  }) });
}

async function list() {
  const rows = await database().query(
    "SELECT " + REVIEW_COLUMNS + " FROM dioula_recordings ORDER BY created_at DESC, id DESC"
  );
  return json(200, { records: rows.map(metadata) });
}

async function update(request, id) {
  const body = await jsonBody(request);
  if (!Object.hasOwn(body, "transcript") || typeof body.verified !== "boolean") {
    throw new RequestError(400, "La transcription et son statut de vérification sont nécessaires.");
  }
  const transcript = textField(body, "transcript", 1000, "La transcription");
  if (body.verified && !transcript) {
    throw new RequestError(400, "Ajoute une transcription avant de valider l’extrait.");
  }
  const [record] = await database().query(
    "UPDATE dioula_recordings SET transcript = $1, verified = $2 WHERE id = $3 RETURNING " + REVIEW_COLUMNS,
    [transcript, body.verified, id]
  );
  if (!record) throw new RequestError(404, "Cet extrait n’existe plus.");
  return json(200, { record: metadata(record) });
}

async function remove(id) {
  await database().query("DELETE FROM dioula_recordings WHERE id = $1", [id]);
  return new Response(null, { status: 204 });
}

function decodeRange(header, length) {
  const range = /^bytes=(\d{0,12})-(\d{0,12})$/.exec(header);
  if (!range || (!range[1] && !range[2])) return null;
  const start = range[1] ? Number(range[1]) : Math.max(0, length - Number(range[2]));
  const end = range[1] && range[2] ? Math.min(length - 1, Number(range[2])) : length - 1;
  return start <= end && start < length ? { start, end } : null;
}

async function sendAudio(request, id) {
  const [row] = await database().query(
    "SELECT audio_mime, encode(audio, 'base64') AS encoded_audio FROM dioula_recordings WHERE id = $1",
    [id]
  );
  if (!row) throw new RequestError(404, "Cet extrait n’existe plus.");
  const audio = Buffer.from(row.encoded_audio, "base64");
  const headers = { "Accept-Ranges": "bytes", "Content-Type": row.audio_mime };
  const range = request.headers.get("range");
  if (range !== null) {
    const part = decodeRange(range, audio.length);
    if (!part) {
      return new Response(null, { status: 416, headers: { ...headers, "Content-Range": "bytes */" + audio.length } });
    }

    const chunk = audio.subarray(part.start, part.end + 1);
    return new Response(request.method === "HEAD" ? null : chunk, {
      status: 206,
      headers: {
        ...headers, "Content-Length": String(chunk.length),
        "Content-Range": "bytes " + part.start + "-" + part.end + "/" + audio.length
      }
    });
  }
  return new Response(request.method === "HEAD" ? null : audio, {
    headers: { ...headers, "Content-Length": String(audio.length) }
  });
}

async function route(request) {
  const url = new URL(request.url);
  const action = url.searchParams.get("action");
  const id = url.searchParams.get("id");
  const publicAction = Object.hasOwn(PUBLIC_METHODS, action);
  const adminAction = Object.hasOwn(ADMIN_METHODS, action);
  if (!publicAction && !adminAction) throw new RequestError(404, "Cette action n’existe pas.");
  const expected = publicAction ? PUBLIC_METHODS[action] : ADMIN_METHODS[action];
  if (request.method !== expected && !(action === "audio" && request.method === "HEAD")) {
    return json(405, { error: "Cette méthode n’est pas autorisée." }, { Allow: action === "audio" ? "GET, HEAD" : expected });
  }
  if (request.method !== "GET" && request.method !== "HEAD") ensureSameOrigin(request, url);
  if (adminAction && !authenticated(request)) {
    throw new RequestError(401, "Connecte-toi pour accéder à la gestion.");
  }

  switch (action) {
    case "phrases": return listPhrases();
    case "submit": return submit(request);
    case "login": return login(request);
    case "session": return json(200, { authenticated: authenticated(request) });
    case "logout": return json(200, { authenticated: false }, { "Set-Cookie": cookie("", 0) });
    case "list": return list();
    case "update": return update(request, checkedId(id));
    case "delete": return remove(checkedId(id));
    case "audio": return sendAudio(request, checkedId(id));
  }
}

export default {
  async fetch(request) {
    let response;
    try {
      response = await route(request);
    } catch (error) {
      if (error instanceof RequestError) {
        response = json(error.status, error.code ? { error: error.message, code: error.code } : { error: error.message });
      } else {
        const code = typeof error.code === "string" && /^[A-Z0-9_]{5,30}$/.test(error.code) ? error.code : "UNKNOWN";
        console.error("Collecte dioula : opération en ligne impossible.", code);
        response = json(503, { error: "La collecte en ligne est momentanément indisponible. Réessaie dans un instant." });
      }
    }
    response.headers.set("Cache-Control", "no-store");
    response.headers.set("X-Content-Type-Options", "nosniff");
    response.headers.set("Cross-Origin-Resource-Policy", "same-origin");
    return response;
  }
};

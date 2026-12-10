"use strict";

(() => {
  const storeName = "recordings";
  const extensions = {
    "audio/webm": "webm",
    "audio/ogg": "ogg",
    "audio/mp4": "m4a",
    "audio/wav": "wav"
  };
  const prompts = new Set(["salutation", "trajet", "ecole", "marche", "libre"]);
  const objectUrls = new Map();
  const encoder = new TextEncoder();
  let database;

  function openDatabase() {
    if (!database) {
      database = new Promise((resolve, reject) => {
        if (!window.indexedDB) {
          reject(new Error("Ce navigateur ne permet pas de conserver les enregistrements."));
          return;
        }
        const request = indexedDB.open("corpus-dioula", 1);
        request.onupgradeneeded = () => request.result.createObjectStore(storeName, { keyPath: "id" });
        request.onerror = () => reject(new Error("Le stockage de ce navigateur est indisponible."));
        request.onblocked = () => reject(new Error("Ferme les autres onglets de l’application puis réessaie."));
        request.onsuccess = () => {
          const db = request.result;
          db.onversionchange = () => {
            db.close();
            database = undefined;
          };
          resolve(db);
        };
      }).catch((error) => {
        database = undefined;
        throw error;
      });
    }
    return database;
  }

  async function transact(mode, run) {
    const db = await openDatabase();
    return new Promise((resolve, reject) => {
      const transaction = db.transaction(storeName, mode);
      let result;
      transaction.oncomplete = () => resolve(result);
      transaction.onabort = () => {
        const message = transaction.error?.name === "QuotaExceededError"
          ? "L’espace de stockage de ce navigateur est plein."
          : "Impossible d’enregistrer la modification dans ce navigateur.";
        reject(new Error(message));
      };
      run(transaction.objectStore(storeName), (value) => { result = value; }, reject);
    });
  }

  function withRecord(store, id, update, fail) {
    const request = store.get(id);
    request.onsuccess = () => {
      if (request.result === undefined) {
        fail(new Error("Cet enregistrement n’est plus disponible."));
        return;
      }
      update(request.result);
    };
  }

  function publicRecord(row) {
    const { audio, audio_mime, ...fields } = row;
    if (!objectUrls.has(row.id)) objectUrls.set(row.id, URL.createObjectURL(audio));
    return { ...fields, audio_url: objectUrls.get(row.id) };
  }

  function readRecords() {
    return transact("readonly", (store, done) => {
      const request = store.getAll();
      request.onsuccess = () => done(request.result);
    });
  }

  function shortText(value, limit, label) {
    if (typeof value !== "string" || value.length > limit || value.includes("\0")) {
      throw new Error(label + " doit contenir au plus " + limit + " caractères.");
    }
    return value.trim();
  }

  async function list() {
    const rows = await readRecords();
    rows.sort((a, b) => b.created_at.localeCompare(a.created_at) || b.id.localeCompare(a.id));
    return { records: rows.map(publicRecord) };
  }

  async function add(input) {
    if (input.consent !== true) throw new Error("Le consentement est nécessaire avant l’enregistrement.");
    const speakerCode = shortText(input.speaker_code, 32, "Le code locuteur");
    if (!/^[A-Za-z0-9_-]{3,32}$/.test(speakerCode)) {
      throw new Error("Le code locuteur doit comporter 3 à 32 lettres, chiffres, tirets ou traits bas.");
    }
    if (!prompts.has(input.prompt)) throw new Error("Choisis une consigne dans la liste.");
    if (!Number.isInteger(input.duration_ms) || input.duration_ms < 1000 || input.duration_ms > 25000) {
      throw new Error("L’enregistrement doit durer entre 1 et 25 secondes.");
    }
    const mime = (input.audio_mime || "").split(";", 1)[0].trim().toLowerCase();
    if (!Object.hasOwn(extensions, mime) || !(input.audio instanceof Blob) || !input.audio.size) {
      throw new Error("Le fichier audio est vide ou son format n’est pas pris en charge.");
    }
    if (input.audio.size > 4 * 1024 * 1024) throw new Error("Le fichier audio dépasse 4 Mio.");

    const row = {
      id: crypto.randomUUID().replaceAll("-", ""),
      speaker_code: speakerCode,
      prompt: input.prompt,
      region: shortText(input.region ?? "", 100, "La zone linguistique"),
      transcript: shortText(input.transcript ?? "", 1000, "La transcription"),
      duration_ms: input.duration_ms,
      created_at: new Date().toISOString(),
      verified: false,
      audio_mime: mime,
      audio: input.audio
    };
    await transact("readwrite", (store) => { store.add(row); });
    return { record: publicRecord(row) };
  }

  async function modify(id, payload) {
    const transcript = shortText(payload.transcript, 1000, "La transcription");
    if (typeof payload.verified !== "boolean") throw new Error("Le statut de vérification est requis.");
    if (payload.verified && !transcript) throw new Error("Saisis la transcription avant de la vérifier.");
    const row = await transact("readwrite", (store, done, fail) => {
      withRecord(store, id, (existing) => {
        const next = { ...existing, transcript, verified: payload.verified };
        store.put(next);
        done(next);
      }, fail);
    });
    return { record: publicRecord(row) };
  }

  async function remove(id) {
    await transact("readwrite", (store) => { store.delete(id); });
    const url = objectUrls.get(id);
    if (url) URL.revokeObjectURL(url);
    objectUrls.delete(id);
  }

  const crcTable = Uint32Array.from({ length: 256 }, (_, value) => {
    for (let bit = 0; bit < 8; bit++) value = (value >>> 1) ^ ((value & 1) ? 0xedb88320 : 0);
    return value;
  });

  async function crc32(blob) {
    const data = new Uint8Array(await blob.arrayBuffer());
    let crc = 0xffffffff;
    for (const byte of data) crc = (crc >>> 8) ^ crcTable[(crc ^ byte) & 255];
    return (crc ^ 0xffffffff) >>> 0;
  }

  async function zipStore(files) {
    const contents = [];
    const directory = [];
    let offset = 0;
    let directorySize = 0;
    // Standard uncompressed ZIP, including a central directory readable by OS tools.
    for (const { name, blob } of files) {
      const nameBytes = encoder.encode(name);
      if (offset + blob.size + 30 + nameBytes.length > 0xffffffff) {
        throw new Error("Ce corpus est trop volumineux pour un seul export ZIP.");
      }
      const crc = await crc32(blob);
      const local = new DataView(new ArrayBuffer(30));
      local.setUint32(0, 0x04034b50, true);
      local.setUint16(4, 20, true);
      local.setUint16(12, 33, true);
      local.setUint32(14, crc, true);
      local.setUint32(18, blob.size, true);
      local.setUint32(22, blob.size, true);
      local.setUint16(26, nameBytes.length, true);

      const central = new DataView(new ArrayBuffer(46));
      central.setUint32(0, 0x02014b50, true);
      central.setUint16(4, 20, true);
      central.setUint16(6, 20, true);
      central.setUint16(14, 33, true);
      central.setUint32(16, crc, true);
      central.setUint32(20, blob.size, true);
      central.setUint32(24, blob.size, true);
      central.setUint16(28, nameBytes.length, true);
      central.setUint32(42, offset, true);
      contents.push(local.buffer, nameBytes, blob);
      directory.push(central.buffer, nameBytes);
      offset += local.byteLength + nameBytes.length + blob.size;
      directorySize += central.byteLength + nameBytes.length;
    }
    if (files.length > 0xffff || offset + directorySize + 22 > 0xffffffff) {
      throw new Error("Ce corpus est trop volumineux pour un seul export ZIP.");
    }
    const end = new DataView(new ArrayBuffer(22));
    end.setUint32(0, 0x06054b50, true);
    end.setUint16(8, files.length, true);
    end.setUint16(10, files.length, true);
    end.setUint32(12, directorySize, true);
    end.setUint32(16, offset, true);
    return new Blob([...contents, ...directory, end.buffer], { type: "application/zip" });
  }

  function csvValue(value) {
    let text = String(value);
    if (/^[\s\uFEFF]*[=+\-@]|^[\r\n\t]/u.test(text)) text = "'" + text;
    return '"' + text.replaceAll('"', '""') + '"';
  }

  async function exportRecords(records, getAudio = null) {
    const columns = ["id", "speaker_code", "prompt", "region", "transcript", "duration_ms", "created_at", "audio_path"];
    const verified = records.filter((row) => row.verified);
    verified.sort((a, b) => a.speaker_code.localeCompare(b.speaker_code) || a.created_at.localeCompare(b.created_at));
    const files = [];
    const csv = [columns.join(",")];
    for (const row of verified) {
      const audio = getAudio ? await getAudio(row.id) : row.audio;
      const mime = (row.audio_mime || audio.type).split(";", 1)[0].trim().toLowerCase();
      if (!/^[a-f0-9]{32}$/.test(row.id) || !Object.hasOwn(extensions, mime)) {
        throw new Error("Le format d’un extrait vérifié empêche l’export.");
      }
      const audio_path = "audio/" + row.id + "." + extensions[mime];
      const entry = { ...row, audio_path };
      csv.push(columns.map((name) => csvValue(entry[name])).join(","));
      files.push({ name: audio_path, blob: audio });
    }
    files.unshift({ name: "manifest.csv", blob: new Blob([csv.join("\r\n") + "\r\n"], { type: "text/csv" }) });
    return zipStore(files);
  }

  const exportZip = async () => exportRecords(await readRecords());
  window.dioulaBrowser = { list, add, modify, remove, exportZip, exportRecords };
})();

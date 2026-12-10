"use strict";

const params = new URLSearchParams(location.search);
const demoMode = params.has("demo");
const difficultyLevels = new Set(["facile", "intermediaire", "difficile"]);

function readSession(key) {
  try { return sessionStorage.getItem(key); } catch { return null; }
}

function saveSession(key, value) {
  try { sessionStorage.setItem(key, value); } catch { /* The current tab can still record. */ }
}

function collectPhrases() {
  const list = $("phrase-list");
  const difficultyPicker = $("difficulty-levels");
  const phraseStatus = $("phrase-status");
  const status = $("record-status");
  const recordButton = $("record-button");
  const stopButton = $("stop-button");
  const sendButton = $("send-button");
  const retryButton = $("retry-button");
  const optionalTranscript = $("optional-transcript");
  const maxDuration = 25000;
  const previousSpeaker = readSession("dioula-speaker");
  const speaker = /^DYO-[a-f0-9]{8}$/i.test(previousSpeaker || "")
    ? previousSpeaker
    : "DYO-" + crypto.randomUUID().slice(0, 8);
  saveSession("dioula-speaker", speaker);

  let demoTaken = new Set();
  if (demoMode) {
    try { demoTaken = new Set(JSON.parse(readSession("dioula-phrases-demo") || "[]")); } catch { /* Use a new demo session. */ }
    $("mode-link").hidden = false;
    $("welcome-description").textContent = "Essaie la collecte en choisissant une phrase en français et en la disant en dioula avec tes mots. Ton extrait reste dans ce navigateur.";
    $("intro-description").textContent += " Démo sans envoi.";
    $("consent-text").textContent = "En lançant le micro, tu acceptes un enregistrement de test dans ce navigateur.";
  }

  const begin = () => {
    $("welcome-panel").hidden = true;
    $("collect-panel").hidden = false;
    $("collect-heading").focus();
    loadPhrases();
  };
  if (readSession("dioula-collection-started")) $("collect-panel").hidden = false;
  else $("welcome-panel").hidden = false;
  $("start-collection").addEventListener("click", () => {
    saveSession("dioula-collection-started", "yes");
    begin();
  });

  let phrases = [];
  let difficulty = "facile";
  let selection;
  let phase = "idle";
  let clip;
  let elapsed = 0;
  let recorder;
  let stream;
  let timer;
  let startedAt;
  let loading = false;
  let version = 0;

  function refreshControls() {
    const canSelect = phase === "idle";
    const available = Boolean(selection && !selection.taken);
    difficultyPicker.disabled = !canSelect;
    for (const entry of list.querySelectorAll("[data-phrase-id]")) {
      const active = Number(entry.dataset.phraseId) === selection?.id && available;
      entry.setAttribute("aria-pressed", String(active));
      entry.disabled = !canSelect || entry.classList.contains("is-taken");
    }
    $("picked-phrase").hidden = !available;
    $("picked-phrase").textContent = available ? selection.text : "";
    recordButton.hidden = !["idle", "requesting"].includes(phase);
    recordButton.disabled = !canSelect || !available;
    stopButton.hidden = phase !== "recording";
    $("optional-field").hidden = phase !== "reviewing";
    sendButton.hidden = phase !== "reviewing";
    retryButton.hidden = phase !== "retry";
    $("discard-button").hidden = !["reviewing", "retry"].includes(phase);
    $("recording-indicator").hidden = phase !== "recording";
    $("consent-text").hidden = !["idle", "requesting"].includes(phase);
  }

  function makePhraseGroup(title, headingId) {
    const group = createElement("section", undefined, "phrase-group");
    const heading = createElement("h3", title, "phrase-group-title");
    heading.id = headingId;
    group.setAttribute("aria-labelledby", heading.id);
    group.append(heading);
    return group;
  }

  function makePhraseButton(item) {
    const button = createElement("button", undefined, "phrase-item");
    button.type = "button";
    button.dataset.phraseId = String(item.id);
    button.classList.toggle("is-taken", item.taken);
    const text = createElement(item.taken ? "del" : "span", item.text, "phrase-text");
    text.lang = "fr";
    button.append(text);
    button.addEventListener("click", () => {
      if (phase !== "idle" || item.taken) return;
      selection = item;
      $("receipt").hidden = true;
      message(status);
      refreshControls();
    });
    return button;
  }

  function renderPhrases(resetScroll = false) {
    const visiblePhrases = phrases.filter((item) => item.difficulty === difficulty);
    const activeId = document.activeElement?.dataset?.phraseId;
    const scrollPosition = resetScroll ? 0 : list.scrollTop;
    const groups = new Map();
    const recordedButtons = [];
    for (const item of visiblePhrases) {
      const button = makePhraseButton(item);
      if (item.taken) {
        recordedButtons.push(button);
        continue;
      }
      const category = item.category || "Autres phrases";
      if (!groups.has(category)) {
        groups.set(category, makePhraseGroup(category, "phrase-group-" + groups.size));
      }
      groups.get(category).append(button);
    }
    list.replaceChildren(...groups.values());
    if (recordedButtons.length) {
      const recordedGroup = makePhraseGroup("Déjà enregistrées", "phrase-group-recorded");
      recordedGroup.classList.add("phrase-group-recorded");
      recordedGroup.append(...recordedButtons);
      list.append(recordedGroup);
    }
    message(phraseStatus, !visiblePhrases.length ? "Aucune phrase à ce niveau pour le moment."
      : !groups.size ? "Toutes les phrases de ce niveau ont été enregistrées." : "");
    refreshControls();
    list.scrollTop = scrollPosition;
    if (activeId) {
      const nextFocus = Array.from(list.querySelectorAll("button[data-phrase-id]")).find((button) => button.dataset.phraseId === activeId);
      if (nextFocus && !nextFocus.disabled) nextFocus.focus({ preventScroll: true });
    }
  }

  function setPhrases(items) {
    if (JSON.stringify(items) === JSON.stringify(phrases) && list.childElementCount) return;
    phrases = items;
    if (phase === "idle" && selection) {
      selection = phrases.find((item) => item.id === selection.id && item.difficulty === difficulty && !item.taken);
    }
    renderPhrases();
  }

  async function loadPhrases() {
    if (loading || phase !== "idle") return;
    loading = true;
    const revision = version;
    try {
      const data = await jsonRequest("phrases");
      if (revision !== version || phase !== "idle") return;
      setPhrases(data.phrases.map((item) => ({
        id: item.id,
        text: item.text,
        category: typeof item.category === "string" ? item.category.trim() : "",
        difficulty: difficultyLevels.has(item.difficulty) ? item.difficulty : "facile",
        taken: demoMode ? demoTaken.has(item.id) : item.taken
      })));
      $("reload-phrases").hidden = true;
    } catch {
      if (!phrases.length) {
        const local = ["localhost", "127.0.0.1", "[::1]"].includes(location.hostname);
        message(phraseStatus, local ? "Pour accéder aux phrases, ouvre la démo en ligne."
          : "Impossible de charger les phrases.", true);
        $("reload-phrases").hidden = local;
        if (local) {
          $("mode-link").hidden = false;
          $("mode-link").textContent = "Ouvrir la démo en ligne";
          $("mode-link").href = "https://corpus-dioula-noe.vercel.app/?demo";
        }
      }
    } finally {
      loading = false;
    }
  }

  function releaseMicrophone() {
    clearInterval(timer);
    stream?.getTracks().forEach((track) => track.stop());
    stream = undefined;
  }

  function setTimer(ms) {
    $("record-timer").textContent = "00:" + String(Math.floor(ms / 1000)).padStart(2, "0");
  }

  function stopRecording() {
    if (phase !== "recording" || recorder?.state !== "recording") return;
    elapsed = Math.min(maxDuration, Math.round(performance.now() - startedAt));
    phase = "stopping";
    refreshControls();
    recorder.stop();
  }

  async function startRecording() {
    if (phase !== "idle" || !selection || selection.taken) return;
    if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) {
      message(status, "Ce navigateur ne permet pas l’enregistrement audio.", true);
      return;
    }
    phase = "requesting";
    setTimer(0);
    refreshControls();
    message(status, "Autorise l’accès au micro si le navigateur le demande.");
    const phraseId = selection.id;

    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1 }, video: false });
      const supported = ["audio/webm;codecs=opus", "audio/mp4", "audio/ogg;codecs=opus", "audio/webm"]
        .find((type) => MediaRecorder.isTypeSupported?.(type));
      recorder = supported ? new MediaRecorder(stream, { mimeType: supported }) : new MediaRecorder(stream);
      const current = recorder;
      const chunks = [];
      current.addEventListener("dataavailable", ({ data }) => { if (data.size) chunks.push(data); });
      current.addEventListener("error", () => {
        releaseMicrophone();
        phase = "idle";
        refreshControls();
        message(status, "Le micro s’est interrompu. Tu peux réessayer.", true);
      }, { once: true });
      current.addEventListener("stop", () => {
        releaseMicrophone();
        if (phase === "idle") return;
        if (phase !== "stopping") {
          phase = "idle";
          refreshControls();
          message(status, "Le micro s’est interrompu. Tu peux réessayer.", true);
          return;
        }
        const blob = new Blob(chunks, { type: current.mimeType || chunks[0]?.type || "" });
        if (elapsed < 1000 || !blob.size || !blob.type || blob.size > 2 * 1024 * 1024) {
          phase = "idle";
          refreshControls();
          message(status, elapsed < 1000 ? "L’extrait est trop court. Dis la phrase entière en dioula."
            : "Impossible de lire cet extrait. Essaie à nouveau.", true);
          return;
        }
        clip = { blob, phraseId, duration: elapsed, uploadId: crypto.randomUUID().replaceAll("-", "") };
        optionalTranscript.value = "";
        phase = "reviewing";
        refreshControls();
        sendButton.focus();
      }, { once: true });

      current.start();
      startedAt = performance.now();
      phase = "recording";
      refreshControls();
      message(status);
      timer = setInterval(() => {
        const milliseconds = Math.min(maxDuration, performance.now() - startedAt);
        setTimer(milliseconds);
        if (milliseconds >= maxDuration) stopRecording();
      }, 100);
    } catch (error) {
      releaseMicrophone();
      phase = "idle";
      refreshControls();
      message(status, error.name === "NotAllowedError"
        ? "Autorise le micro dans ton navigateur puis réessaie."
        : "Le micro n’est pas disponible. Tu peux réessayer.", true);
    }
  }

  function encodeAudio(blob) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result).split(",", 2)[1]);
      reader.onerror = () => reject(new Error("Impossible de lire l’enregistrement. Réessaie."));
      reader.readAsDataURL(blob);
    });
  }

  function resetClip() {
    clip = undefined;
    selection = undefined;
    phase = "idle";
    version++;
  }

  function finishClip() {
    const id = clip.phraseId;
    resetClip();
    setPhrases(phrases.map((item) => item.id === id ? { ...item, taken: true } : item));
  }

  async function sendClip() {
    if (!clip || !["reviewing", "retry"].includes(phase)) return;
    if (phase === "reviewing") clip.participantTranscript = optionalTranscript.value.trim();
    phase = "saving";
    refreshControls();
    message(status, demoMode ? "Fin de l’enregistrement…" : "Envoi de la phrase…");
    try {
      if (demoMode) {
        demoTaken.add(clip.phraseId);
        saveSession("dioula-phrases-demo", JSON.stringify([...demoTaken]));
        finishClip();
        message(status, "Phrase enregistrée dans la démo. Aucun extrait envoyé.");
        return;
      }

      const { record } = await jsonRequest("submit", {
        method: "POST",
        body: {
          phrase_id: clip.phraseId,
          speaker_code: speaker,
          duration_ms: clip.duration,
          consent: true,
          participant_transcript: clip.participantTranscript,
          audio_mime: clip.blob.type,
          audio_base64: await encodeAudio(clip.blob),
          upload_id: clip.uploadId
        }
      });
      finishClip();
      $("receipt-id").textContent = record.id;
      $("receipt").open = false;
      $("receipt").hidden = false;
      message(status, "Merci, la phrase est enregistrée.");
      loadPhrases();
    } catch (error) {
      if (error.status === 409 && error.code === "phrase_taken") {
        finishClip();
        message(status, "Cette phrase vient d’être enregistrée par quelqu’un. Choisis-en une autre.", true);
        loadPhrases();
      } else if (error.code === "phrase_unavailable") {
        const id = clip.phraseId;
        resetClip();
        setPhrases(phrases.filter((item) => item.id !== id));
        message(status, "Cette phrase a été retirée. Choisis-en une autre.", true);
        loadPhrases();
      } else if (error.status === 409) {
        clip = undefined;
        phase = "idle";
        refreshControls();
        message(status, error.message, true);
      } else {
        phase = "retry";
        refreshControls();
        message(status, error.message, true);
      }
    }
  }

  recordButton.addEventListener("click", startRecording);
  difficultyPicker.addEventListener("change", (event) => {
    if (phase !== "idle" || !difficultyLevels.has(event.target.value)) return;
    difficulty = event.target.value;
    selection = undefined;
    message(status);
    if (phrases.length) renderPhrases(true);
  });
  stopButton.addEventListener("click", stopRecording);
  sendButton.addEventListener("click", sendClip);
  retryButton.addEventListener("click", sendClip);
  $("discard-button").addEventListener("click", () => {
    clip = undefined;
    phase = "idle";
    message(status);
    refreshControls();
    loadPhrases();
  });
  $("reload-phrases").addEventListener("click", loadPhrases);
  window.addEventListener("focus", loadPhrases);
  window.addEventListener("pagehide", () => {
    phase = "idle";
    clip = undefined;
    releaseMicrophone();
    refreshControls();
  });
  if (!demoMode) setInterval(() => { if (!document.hidden) loadPhrases(); }, 12000);
  loadPhrases();
}

if (params.has("gestion")) location.replace("/gestion");
else collectPhrases();

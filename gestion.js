"use strict";

function manageCorpus() {
  const reviewStatus = $("review-status");
  const exportButton = $("export-link");
  const recordsList = $("records-list");
  const promptLabels = { salutation: "Saluer", trajet: "Indiquer un trajet", ecole: "Parler de l’école", marche: "Faire un achat" };
  let authenticated = false;
  let records = [];

  $("review-panel").hidden = false;

  function updateCounts() {
    const verified = records.filter((record) => record.verified).length;
    $("count-recordings").textContent = records.length;
    $("count-verified").textContent = verified;
    $("count-speakers").textContent = new Set(records.map((record) => record.speaker_code)).size;
    exportButton.disabled = verified === 0;
  }

  function showManagement(isAuthenticated) {
    authenticated = isAuthenticated;
    $("admin-login").hidden = isAuthenticated;
    $("metrics").hidden = !isAuthenticated;
    $("review-content").hidden = !isAuthenticated;
    if (!isAuthenticated) {
      records = [];
      recordsList.replaceChildren();
      updateCounts();
    }
  }

  function managementError(error) {
    if (error.status === 401) showManagement(false);
    message(reviewStatus, error.message, true);
  }

  function needsTranscript(record) {
    return !record.transcript?.trim();
  }

  function reviewLabel(record) {
    if (needsTranscript(record)) return "À transcrire";
    return record.verified ? "Vérifiée" : "À vérifier";
  }

  function renderRecord(record) {
    const entry = createElement("article", undefined, "record-item");
    const heading = createElement("div", undefined, "record-heading");
    const title = createElement("h3", record.phrase_id ? "Phrase " + record.phrase_id
      : promptLabels[record.prompt] || "Phrase en dioula");
    const tag = createElement("span", reviewLabel(record),
      "record-tag " + (record.verified ? "verified" : "pending"));
    heading.append(title, tag);

    const meta = createElement("p", [
      record.speaker_code,
      record.region,
      (record.duration_ms / 1000).toLocaleString("fr", { maximumFractionDigits: 1 }) + " s"
    ].filter(Boolean).join(" · "), "record-meta");

    const player = createElement("audio");
    player.controls = true;
    player.preload = "none";
    player.src = record.audio_url;
    player.setAttribute("aria-label", "Écouter " + title.textContent + ", " + record.speaker_code);

    const edit = createElement("form", undefined, "record-edit");
    const label = createElement("label", "Transcription en dioula fidèle à l’audio");
    const text = createElement("textarea");
    text.value = record.transcript || "";
    text.id = "transcript-" + record.id;
    text.maxLength = 1000;
    text.rows = 2;
    text.lang = "dyu";
    label.htmlFor = text.id;

    const verification = createElement("label", undefined, "checkbox-line");
    const checked = createElement("input");
    checked.type = "checkbox";
    checked.checked = record.verified;
    verification.append(checked, createElement("span", "J’ai réécouté l’audio et vérifié la transcription."));
    text.addEventListener("input", () => { checked.checked = false; });

    const actions = createElement("div", undefined, "record-actions");
    const save = createElement("button", "Enregistrer la vérification", "button button-primary");
    save.type = "submit";
    const remove = createElement("button", "Supprimer", "text-button danger");
    remove.type = "button";
    actions.append(save, remove);
    edit.append(label, text, verification, actions);

    edit.addEventListener("submit", async (event) => {
      event.preventDefault();
      if (checked.checked && !text.value.trim()) {
        message(reviewStatus, "Saisis la transcription avant de la marquer comme vérifiée.", true);
        text.focus();
        return;
      }

      save.disabled = remove.disabled = true;
      try {
        const data = await jsonRequest("update", {
          method: "PATCH", id: record.id, body: { transcript: text.value.trim(), verified: checked.checked }
        });
        const wasMissingTranscript = needsTranscript(record);
        Object.assign(record, data.record);
        const missingTranscript = needsTranscript(record);
        if (wasMissingTranscript !== missingTranscript) {
          if (missingTranscript) recordsList.prepend(entry);
          else recordsList.append(entry);
        }
        tag.textContent = reviewLabel(record);
        tag.className = "record-tag " + (record.verified ? "verified" : "pending");
        updateCounts();
        message(reviewStatus, record.verified ? "Transcription vérifiée." : "Transcription enregistrée.");
      } catch (error) {
        managementError(error);
      } finally {
        save.disabled = remove.disabled = false;
      }
    });

    remove.addEventListener("click", async () => {
      if (!window.confirm("Supprimer cet extrait et sa transcription ? La phrase pourra être enregistrée à nouveau.")) return;
      save.disabled = remove.disabled = true;
      try {
        await request("delete", { method: "DELETE", id: record.id });
        records = records.filter((item) => item !== record);
        entry.remove();
        $("records-empty").hidden = records.length > 0;
        updateCounts();
        message(reviewStatus, "Enregistrement supprimé.");
      } catch (error) {
        managementError(error);
        save.disabled = remove.disabled = false;
      }
    });

    entry.append(heading, meta);
    if (record.prompt_fr) {
      const prompt = createElement("div", undefined, "participant-transcript");
      const source = createElement("p", record.prompt_fr);
      source.lang = "fr";
      prompt.append(createElement("p", "Phrase proposée (en français)", "participant-transcript-label"), source);
      entry.append(prompt);
    }
    entry.append(player);
    if (record.participant_transcript) {
      const suggestion = createElement("div", undefined, "participant-transcript");
      const candidate = createElement("p", record.participant_transcript);
      candidate.lang = "dyu";
      suggestion.append(createElement("p", "Transcription proposée par le volontaire", "participant-transcript-label"), candidate);
      entry.append(suggestion);
    }
    entry.append(edit);
    return entry;
  }

  async function loadRecords() {
    const data = await jsonRequest("list");
    if (!authenticated) return;
    records = data.records;
    const sorted = [...records].sort((a, b) => Number(needsTranscript(b)) - Number(needsTranscript(a)));
    recordsList.replaceChildren(...sorted.map(renderRecord));
    $("records-empty").hidden = records.length > 0;
    updateCounts();
  }

  exportButton.addEventListener("click", async () => {
    exportButton.disabled = true;
    try {
      const file = await window.dioulaBrowser.exportRecords(records, async (id) => (await request("audio", { id })).blob());
      const url = URL.createObjectURL(file);
      const link = createElement("a");
      link.href = url;
      link.download = "corpus-dioula.zip";
      document.body.append(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      message(reviewStatus, "Corpus vérifié exporté.");
    } catch (error) {
      managementError(error);
    } finally {
      updateCounts();
    }
  });

  $("admin-login").addEventListener("submit", async (event) => {
    event.preventDefault();
    const password = $("admin-password");
    $("login-button").disabled = true;
    try {
      await jsonRequest("login", { method: "POST", body: { password: password.value } });
      password.value = "";
      showManagement(true);
      await loadRecords();
      message(reviewStatus, "Session de gestion ouverte.");
    } catch (error) {
      managementError(error);
    } finally {
      $("login-button").disabled = false;
    }
  });

  $("logout-button").addEventListener("click", async (event) => {
    const button = event.currentTarget;
    button.disabled = true;
    try {
      await jsonRequest("logout", { method: "POST" });
      showManagement(false);
      message(reviewStatus, "Session de gestion fermée.");
      $("admin-password").focus();
    } catch (error) {
      managementError(error);
    } finally {
      button.disabled = false;
    }
  });

  showManagement(false);
  jsonRequest("session").then(async (session) => {
    if (!session.authenticated) return;
    showManagement(true);
    await loadRecords();
  }).catch(managementError);
}

manageCorpus();

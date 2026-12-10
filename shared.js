"use strict";

const $ = (id) => document.getElementById(id);
const onlineEndpoint = (action, id) => "/api/collecte?" + new URLSearchParams(id ? { action, id } : { action });

function createElement(tag, text, className) {
  const element = document.createElement(tag);
  if (text !== undefined) element.textContent = text;
  if (className) element.className = className;
  return element;
}

function message(node, text = "", error = false) {
  node.textContent = text;
  node.classList.toggle("error", error);
}

async function request(action, { method = "GET", body, id } = {}) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15000);
  let response;
  try {
    response = await fetch(onlineEndpoint(action, id), {
      method,
      signal: controller.signal,
      ...(body && { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })
    });
  } catch {
    throw new Error("Connexion interrompue. Réessaie dans un instant.");
  } finally {
    clearTimeout(timeout);
  }

  if (response.ok) return response;
  const info = await response.json().catch(() => ({}));
  const error = new Error(info.error || "La demande n’a pas abouti. Réessaie dans un instant.");
  error.status = response.status;
  error.code = info.code;
  throw error;
}

async function jsonRequest(action, options) {
  const response = await request(action, options);
  return response.status === 204 ? null : response.json();
}

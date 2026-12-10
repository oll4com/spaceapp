/* global chrome, document, getSelection, Option, location */
import { composeMessage, spaceClient } from "./space-api.js";

const $ = (id) => document.getElementById(id);
const say = (text) => { $("status").textContent = text; };
let client = null;

async function pageContext() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab) return {};
  // activeTab lets the popup read the selection of the page it was opened on; chrome:// pages refuse it.
  const selection = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: () => String(getSelection() ?? "") })
    .then(([result]) => result?.result ?? "").catch(() => "");
  return { title: tab.title ?? "", url: tab.url ?? "", selection };
}

async function loadPanes() {
  const roomId = $("target").value;
  const showPanes = roomId !== "nous";
  $("pane").hidden = $("paneLabel").hidden = !showPanes;
  if (!showPanes) return;
  $("pane").replaceChildren();
  const panes = await client.panes(roomId);
  for (const pane of panes) $("pane").append(new Option(pane.title, pane.id));
  if (!panes.length) say("This room has no agent panes.");
}

async function start() {
  const { base = "", token = "" } = await chrome.storage.local.get(["base", "token"]);
  $("base").value = base;
  $("token").value = token;
  if (!base || !token) { $("settings").open = true; say("Enter your SpaceApp address and an API token."); return; }
  client = spaceClient(base, token);
  $("send").hidden = false;
  $("message").value = composeMessage(await pageContext());
  const [rooms, needs] = await Promise.all([client.rooms(), client.needsYou()]);
  for (const room of rooms) $("target").append(new Option(`Room: ${room.name}`, room.id));
  $("needs").replaceChildren(...(needs.length ? needs.map((card) => {
    const item = document.createElement("li");
    item.textContent = `${card.title}${card.body ? `: ${card.body}` : ""}`;
    return item;
  }) : [Object.assign(document.createElement("li"), { textContent: "Nothing needs you." })]));
}

$("target").addEventListener("change", () => loadPanes().catch((error) => say(error.message)));

$("sendButton").addEventListener("click", async () => {
  const text = $("message").value.trim();
  if (!text) return say("Write a message first.");
  $("sendButton").disabled = true;
  try {
    if ($("target").value === "nous") await client.sendToNous(text);
    else if ($("pane").value) await client.sendToPane($("pane").value, text);
    else return say("Pick a pane.");
    say("Sent.");
  } catch (error) { say(error.message); } finally { $("sendButton").disabled = false; }
});

$("saveButton").addEventListener("click", async () => {
  let origin;
  try { origin = new URL($("base").value.trim()).origin; } catch { return say("Enter the full address, for example https://space.example.com"); }
  const token = $("token").value.trim();
  if (!/^spaceapp_pat_[A-Za-z0-9_-]{43}$/.test(token)) return say("That is not a SpaceApp API token (spaceapp_pat_...).");
  // Host access to this one SpaceApp origin only, asked now (a user gesture), never every site.
  if (!await chrome.permissions.request({ origins: [`${origin}/*`] })) return say("SpaceApp needs access to that address to send.");
  await chrome.storage.local.set({ base: origin, token });
  location.reload();
});

start().catch((error) => say(error.message));

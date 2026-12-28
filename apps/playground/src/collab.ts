import { EditorUI } from "@dev-usma-07/ui";
import { collaboration, seedYDoc } from "@dev-usma-07/collaboration";
import { LocalRelay, Y } from "@dev-usma-07/collab";
import { Awareness } from "y-protocols/awareness";
import "./app.css";

const relay = new LocalRelay();
function peer(host: string, name: string, color: string, seed?: string) {
  const ydoc = new Y.Doc(); const awareness = new Awareness(ydoc);
  const handle = relay.add(ydoc, awareness);
  if (seed) seedYDoc(ydoc, seed);
  const plugin = collaboration({ ydoc, awareness, user: { name, color } });
  const ui = new EditorUI(document.getElementById(host)!, { plugins: [plugin], placeholder: `${name} types here…` });
  return { ui, plugin, handle, ydoc };
}
const alice = peer("a", "Alice", "#2563eb", "<p>Shared document. Edit me from either side.</p>");
const bob = peer("b", "Bob", "#dc2626");
(window as any).__collab = { alice: alice.ui.editor, bob: bob.ui.editor };
const state = document.getElementById("state")!, presence = document.getElementById("presence")!;
const show = () => { presence.textContent = "Alice sees: " + alice.plugin.users().map((u) => u.name + (u.self ? " (you)" : "")).join(", ") + " · Bob sees: " + bob.plugin.users().map((u) => u.name + (u.self ? " (you)" : "")).join(", "); };
setInterval(show, 300); show();
document.getElementById("offline")!.addEventListener("click", () => { bob.handle.disconnect(); state.textContent = " Bob is offline — his edits are kept locally and merge on reconnect."; });
document.getElementById("online")!.addEventListener("click", () => { bob.handle.reconnect(); state.textContent = " Bob is online."; });

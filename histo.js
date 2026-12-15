/* Historique des indicateurs : un instantané par jour de dépôt (nombre de dossiers par jalon, par société, par caff).
   Stockage : Firebase (même projet et même compte que Suivi-dossier, dans users/<uid>/relancesHisto/<AAAA-MM-JJ>)
   avec une copie dans ce navigateur. Sans connexion, les instantanés restent sur l'appareil et partent
   dans Firebase à la prochaine connexion.
   Fichiers déposés : chaque instantané garde aussi le fichier Excel d'origine, pour le rouvrir ou le retélécharger.
   Copie dans ce navigateur (IndexedDB) et dans Firebase (users/<uid>/relancesFichiers/<id>, découpé en morceaux
   dans la sous-collection parts car un document Firestore est limité à 1 Mo). */
(function () {
  const V = "10.14.1", B = "https://www.gstatic.com/firebasejs/" + V + "/", COL = "relancesHisto", LS = "histo-v1";
  const $ = id => document.getElementById(id);
  const esc = s => String(s ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

  /* ---------- copie locale ---------- */
  let L;
  try { L = JSON.parse(localStorage.getItem(LS) || "null"); } catch (e) { L = null; }
  if (!L || typeof L.snaps !== "object") L = { snaps: {}, pending: [] };
  const saveL = () => { try { localStorage.setItem(LS, JSON.stringify(L)); } catch (e) {} };
  const addPending = id => { if (!L.pending.includes(id)) L.pending.push(id); };

  /* ---------- Firebase ---------- */
  let fb = null, user = null, state = "load", unsub = null;   // state : load | off (pas configuré / injoignable) | out | in
  const cfg = window.FIREBASE_CONFIG || {};
  const full = id => "users/" + user.uid + "/" + COL + (id ? "/" + id : "");

  (async function () {
    try {
      if (!cfg.apiKey || !cfg.projectId) throw new Error("config");
      const [A, AU, FS] = await Promise.all([import(B + "firebase-app.js"), import(B + "firebase-auth.js"), import(B + "firebase-firestore.js")]);
      const app = A.initializeApp(cfg), auth = AU.getAuth(app);
      let fs; try { fs = FS.initializeFirestore(app, { localCache: FS.persistentLocalCache() }); } catch (e) { fs = FS.getFirestore(app); }
      fb = {
        signIn: (e, p) => AU.signInWithEmailAndPassword(auth, e, p),
        signOut: () => AU.signOut(auth),
        resetPw: e => AU.sendPasswordResetEmail(auth, e),
        set: (p, d) => FS.setDoc(FS.doc(fs, p), d),
        del: p => FS.deleteDoc(FS.doc(fs, p)),
        get: p => FS.getDoc(FS.doc(fs, p)).then(d => d.exists() ? d.data() : null),
        bytes: u8 => FS.Bytes.fromUint8Array(u8),
        watch: (p, next, err) => FS.onSnapshot(FS.collection(fs, p), s => next(s.docs.map(d => d.data())), err)
      };
      AU.onAuthStateChanged(auth, u => {
        user = u ? { uid: u.uid, email: u.email } : null;
        state = user ? "in" : "out";
        if (unsub) { unsub(); unsub = null; }
        if (user) { pushPending(); pushFiles(); unsub = fb.watch(full(), fromCloud, e => { console.error(e); paint(); }); }
        paint();
      });
    } catch (e) {
      if (String(e && e.message) !== "config") console.error("Firebase indisponible", e);
      state = "off"; paint();
    }
  })();

  function fromCloud(docs) {
    const snaps = {};
    docs.forEach(d => { try { const s = JSON.parse(d.j); if (s && s.id) snaps[s.id] = s; } catch (e) {} });
    L.pending.forEach(id => { if (L.snaps[id] && !snaps[id]) snaps[id] = L.snaps[id]; });
    L.snaps = snaps; saveL(); paint();
  }
  function pushPending() {
    if (!user) return;
    L.pending.slice().forEach(id => {
      const s = L.snaps[id];
      const p = s ? fb.set(full(id), { j: JSON.stringify(s) }) : fb.del(full(id));
      p.then(() => { L.pending = L.pending.filter(x => x !== id); saveL(); }, e => console.error(e));
    });
  }

  /* ---------- fichiers déposés ---------- */
  const FCOL = "relancesFichiers", FLS = "fichiers-pending", CH = 900000;   // morceaux de 900 ko (< 1 Mo par document)
  let FP; try { FP = JSON.parse(localStorage.getItem(FLS) || "[]"); } catch (e) { FP = []; }
  if (!Array.isArray(FP)) FP = [];
  const saveFP = () => { try { localStorage.setItem(FLS, JSON.stringify(FP)); } catch (e) {} };
  const ffull = id => "users/" + user.uid + "/" + FCOL + "/" + id;
  const mem = {};   // secours si IndexedDB est indisponible (navigation privée…)
  let dbP;
  const idb = () => dbP ??= new Promise((res, rej) => {
    const r = indexedDB.open("relances-fichiers", 1);
    r.onupgradeneeded = () => r.result.createObjectStore("f", { keyPath: "id" });
    r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
  });
  const tx = (mode, fn) => idb().then(db => new Promise((res, rej) => {
    const t = db.transaction("f", mode), rq = fn(t.objectStore("f"));
    t.oncomplete = () => res(rq.result); t.onerror = () => rej(t.error); t.onabort = () => rej(t.error);
  }));
  const fPut = f => tx("readwrite", st => st.put(f)).catch(e => console.error(e));
  const fGet = id => mem[id] ? Promise.resolve(mem[id]) : tx("readonly", st => st.get(id)).catch(() => undefined);
  const fDel = id => { delete mem[id]; return tx("readwrite", st => st.delete(id)).catch(() => {}); };
  const gz = (u8, S) => new Response(new Blob([u8]).stream().pipeThrough(new S("gzip"))).arrayBuffer().then(b => new Uint8Array(b));

  async function upFile(id) {
    const f = await fGet(id); if (!f) return;
    let b = f.bytes, z = 0;
    if (typeof CompressionStream !== "undefined") { try { const c = await gz(b, CompressionStream); if (c.length < b.length) { b = c; z = 1; } } catch (e) {} }
    const base = ffull(id), old = await fb.get(base).catch(() => null), n = Math.max(1, Math.ceil(b.length / CH));
    for (let i = 0; i < n; i++) await fb.set(base + "/parts/" + i, { b: fb.bytes(b.subarray(i * CH, (i + 1) * CH)) });
    await fb.set(base, { name: f.name, at: f.at, size: f.size, n, z });
    if (old) for (let i = n; i < old.n; i++) await fb.del(base + "/parts/" + i);
  }
  async function delFile(id) {
    const base = ffull(id), old = await fb.get(base);
    if (!old) return;
    await fb.del(base);
    for (let i = 0; i < old.n; i++) await fb.del(base + "/parts/" + i);
  }
  let fBusy = false;
  async function pushFiles() {
    if (!user || fBusy) return;
    fBusy = true;
    while (user && FP.length) {
      const o = FP[0];
      try { await (o.op === "put" ? upFile(o.id) : delFile(o.id)); } catch (e) { console.error(e); break; }
      FP.shift(); saveFP(); paintAccount();
    }
    fBusy = false;
  }
  addEventListener("online", () => { pushPending(); pushFiles(); });
  // les opérations sur les fichiers passent l'une après l'autre (un changement de date = suppression puis ajout)
  let fq = Promise.resolve();
  const queue = fn => { fq = fq.then(fn).catch(e => console.error(e)).then(() => { saveFP(); pushFiles(); paint(); }); };

  // Fichier d'un dépôt : sur cet appareil, sinon dans Firebase (puis gardé sur l'appareil)
  async function getFile(id) {
    const f = await fGet(id);
    if (f) return f;
    if (!user) throw new Error(state === "out" ? "Connecte-toi (bouton Historique) pour récupérer ce fichier depuis Firebase." : "Fichier introuvable sur cet appareil.");
    const base = ffull(id), m = await fb.get(base);
    if (!m) throw new Error("Fichier introuvable : il est peut-être encore en attente d'envoi sur un autre appareil.");
    const parts = await Promise.all(Array.from({ length: m.n }, (_, i) => fb.get(base + "/parts/" + i)));
    if (parts.some(p => !p)) throw new Error("Fichier incomplet dans Firebase.");
    const chunks = parts.map(p => p.b.toUint8Array()), b = new Uint8Array(chunks.reduce((a, c) => a + c.length, 0));
    chunks.reduce((o, c) => (b.set(c, o), o + c.length), 0);
    const g = { id, name: m.name, at: m.at, size: m.size, bytes: m.z ? await gz(b, DecompressionStream) : b };
    fPut(g);
    return g;
  }
  function download(f) {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([f.bytes]));
    a.download = f.name || "export.xlsx";
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 10000);
  }

  /* ---------- API utilisée par la page ---------- */
  // file : { name, bytes } du fichier déposé, gardé avec l'instantané
  function record(s, file) {
    if (file) {
      s.f = 1;
      const f = { id: s.id, name: file.name, at: s.at, size: file.bytes.length, bytes: file.bytes };
      mem[s.id] = f;
      queue(async () => { await fPut(f); FP.push({ op: "put", id: s.id }); });
    }
    L.snaps[s.id] = s; addPending(s.id); saveL(); pushPending(); paint();
    return user ? "cloud" : "local";
  }
  function remove(id) {
    const had = L.snaps[id] && L.snaps[id].f;
    delete L.snaps[id]; addPending(id); saveL(); pushPending(); paint();
    if (had) queue(async () => { await fDel(id); FP.push({ op: "del", id }); });
  }

  /* ---------- affichage ---------- */
  const list = () => Object.values(L.snaps).sort((a, b) => b.id.localeCompare(a.id));
  // id : AAAA-MM-JJ (anciens instantanés, un par jour) ou AAAA-MM-JJ_HHMMSS (un par fichier)
  const idDate = id => { const [j, t = ""] = id.split("_"), [y, m, d] = j.split("-"); return new Date(+y, m - 1, +d, +t.slice(0, 2) || 0, +t.slice(2, 4) || 0, +t.slice(4, 6) || 0); };
  const frDate = id => { const [j, t] = id.split("_"), [y, m, d] = j.split("-"); return d + "/" + m + "/" + y + (t ? " " + t.slice(0, 2) + "h" + t.slice(2, 4) : ""); };
  function cols(snaps) {
    const m = {};
    snaps.forEach(s => (s.jalons || []).forEach(j => { if (!m[j.k] || j.num < m[j.k].num) m[j.k] = j; }));
    return Object.values(m).sort((a, b) => a.num - b.num);
  }
  // compteurs d'un instantané pour la vue choisie (toutes sociétés ou une société)
  function counts(s, soc) {
    if (!soc) return { n: s.jal || {}, total: s.total };
    const n = (s.soc || {})[soc] || {};
    return { n, total: Object.values(n).reduce((a, b) => a + b, 0) };
  }
  const delta = (v, p) => {
    if (p === undefined) return "";
    const d = v - p;
    return d ? `<span class="hd ${d > 0 ? "up" : "dn"}">${d > 0 ? "▲" : "▼"}${Math.abs(d)}</span>` : `<span class="hd">=</span>`;
  };

  function paintAccount() {
    const b = $("hAcc"); if (!b) return;
    if (state === "load") { b.innerHTML = `<p class="meta">Connexion à Firebase…</p>`; return; }
    if (state === "off") { b.innerHTML = `<p class="meta">Firebase injoignable : l'historique est gardé dans ce navigateur seulement.</p>`; return; }
    if (state === "in") {
      const n = L.pending.length + FP.length;
      b.innerHTML = `<div class="row"><span class="meta">Synchronisé avec ${esc(user.email)}${n ? ` · ${n} en attente d'envoi` : ""}</span><button type="button" id="hOut">Se déconnecter</button></div>`;
      $("hOut").onclick = () => fb.signOut();
      return;
    }
    if ($("hEm")) return;   // formulaire déjà affiché : on ne l'efface pas pendant la saisie
    b.innerHTML = `<p class="meta">Connecte-toi avec le même compte que Suivi-dossier pour retrouver l'historique sur tous tes appareils. Sans connexion, il reste dans ce navigateur.</p>
      <div class="row"><input id="hEm" type="email" placeholder="E-mail" autocomplete="email" autocapitalize="off"><input id="hPw" type="password" placeholder="Mot de passe" autocomplete="current-password">
      <button type="button" class="primary" id="hIn">Se connecter</button><button type="button" id="hRe">Mot de passe oublié</button></div><p class="meta" id="hErr" role="alert"></p>`;
    const err = t => { $("hErr").textContent = t; };
    const MSG = { "auth/invalid-credential": "E-mail ou mot de passe incorrect.", "auth/wrong-password": "Mot de passe incorrect.", "auth/user-not-found": "Aucun compte avec cet e-mail.", "auth/invalid-email": "Adresse e-mail invalide.", "auth/missing-password": "Saisis ton mot de passe.", "auth/network-request-failed": "Pas de connexion internet.", "auth/too-many-requests": "Trop d'essais : réessaie dans quelques minutes." };
    const msg = e => MSG[e && e.code] || "Échec de la connexion" + (e && e.code ? " (" + e.code + ")" : "") + ".";
    $("hIn").onclick = () => {
      const e = $("hEm").value.trim(); if (!e) { err("Saisis ton e-mail."); return; }
      err(""); $("hIn").disabled = true;
      fb.signIn(e, $("hPw").value).then(() => {}, x => { $("hIn").disabled = false; err(msg(x)); });
    };
    $("hPw").onkeydown = ev => { if (ev.key === "Enter") { ev.preventDefault(); $("hIn").click(); } };
    $("hRe").onclick = () => {
      const e = $("hEm").value.trim(); if (!e) { err("Saisis ton e-mail puis touche « Mot de passe oublié »."); return; }
      fb.resetPw(e).then(() => err("E-mail de réinitialisation envoyé."), x => err(msg(x)));
    };
  }

  function paintLast() {
    const b = $("lastFile"); if (!b) return;
    const s = list().find(x => x.f);
    b.hidden = !s;
    if (s) { b.dataset.id = s.id; b.textContent = "Rouvrir le dernier fichier : " + (s.file || "export") + " (" + frDate(s.id) + ")"; }
  }
  function paint() {
    paintAccount(); paintLast();
    const dlg = $("histo"); if (!dlg || !dlg.open) return;
    const snaps = list(), sel = $("hSoc"), soc = sel.value;
    const socs = [...new Set(snaps.flatMap(s => Object.keys(s.soc || {})))].sort((a, b) => a.localeCompare(b, "fr"));
    sel.innerHTML = `<option value="">Toutes les sociétés</option>` + socs.map(s => `<option${s === soc ? " selected" : ""}>${esc(s)}</option>`).join("");
    $("hXls").disabled = !snaps.length;
    if (!snaps.length) { $("hTab").innerHTML = `<div class="empty">Aucun dépôt enregistré pour l'instant. Chaque fichier déposé ajoutera une ligne ici.</div>`; return; }
    const J = cols(snaps);
    const rowsH = snaps.map((s, i) => {
      const c = counts(s, sel.value), p = snaps[i + 1] && counts(snaps[i + 1], sel.value);
      const fb_ = s.f ? `<span class="hf"><button type="button" class="hfile" data-act="open" data-id="${s.id}">Rouvrir</button><button type="button" class="hfile" data-act="dl" data-id="${s.id}" aria-label="Télécharger le fichier du ${frDate(s.id)}">Télécharger</button></span>` : "";
      return `<tr><td class="d">${frDate(s.id)}<span class="age">${esc(s.file || "")}</span>${fb_}</td><td class="hn"><b>${c.total}</b>${delta(c.total, p && p.total)}</td>` +
        (sel.value ? "" : `<td class="hn">${s.ignored ?? "—"}${s.ignored != null && snaps[i + 1] && snaps[i + 1].ignored != null ? delta(s.ignored, snaps[i + 1].ignored) : ""}</td>`) +
        J.map(j => { const v = c.n[j.k] || 0; return `<td class="hn">${v}${delta(v, p && (p.n[j.k] || 0))}</td>`; }).join("") +
        `<td><button type="button" class="hdel" data-id="${s.id}" aria-label="Supprimer le ${frDate(s.id)}">Supprimer</button></td></tr>`;
    }).join("");
    $("hTab").innerHTML = `<div class="hscroll"><table><thead><tr><th>Dépôt</th><th>Total</th>${sel.value ? "" : "<th>Ignorés</th>"}${J.map(j => `<th>${esc(j.lab)}</th>`).join("")}<th></th></tr></thead><tbody>${rowsH}</tbody></table></div>`;
  }

  function exportXls() {
    const snaps = list().slice().reverse(), J = cols(snaps), H = J.map(j => j.lab);
    const d = s => idDate(s.id);
    const a = [["Date", "Fichier", "Total", "Ignorés", ...H]], b = [["Date", "Société", "Total", ...H]], c = [["Date", "Caff", "Société", "Total", ...H]];
    const line = n => { const v = J.map(j => n[j.k] || 0); return [v.reduce((x, y) => x + y, 0), ...v]; };
    snaps.forEach(s => {
      a.push([d(s), s.file || "", s.total, s.ignored ?? "", ...J.map(j => (s.jal || {})[j.k] || 0)]);
      Object.keys(s.soc || {}).sort((x, y) => x.localeCompare(y, "fr")).forEach(so => b.push([d(s), so, ...line(s.soc[so])]));
      Object.keys(s.caff || {}).sort().forEach(k => c.push([d(s), k, s.caff[k].soc, ...line(s.caff[k].n)]));
    });
    const wb = XLSX.utils.book_new();
    [["Par jalon", a], ["Par société", b], ["Par caff", c]].forEach(([n, data]) => {
      const ws = XLSX.utils.aoa_to_sheet(data, { cellDates: true, dateNF: "dd/mm/yyyy hh:mm" });
      ws["!cols"] = data[0].map((h, i) => ({ wch: Math.min(40, Math.max(10, ...data.map(r => r[i] instanceof Date ? 16 : String(r[i] ?? "").length)) + 2) }));
      XLSX.utils.book_append_sheet(wb, ws, n);
    });
    try { XLSX.writeFile(wb, "Historique_indicateurs_" + new Date().toISOString().slice(0, 10) + ".xlsx", { cellDates: true }); } catch (e) {}
  }

  document.addEventListener("DOMContentLoaded", () => {
    $("openHisto").addEventListener("click", () => { $("histo").showModal(); paint(); });
    $("hSoc").addEventListener("change", paint);
    $("hXls").addEventListener("click", exportXls);
    $("hTab").addEventListener("click", e => {
      const h = e.target.closest(".hfile");
      if (h) { useFile(h.dataset.id, h.dataset.act, h); return; }
      const b = e.target.closest(".hdel"); if (!b) return;
      if (b.dataset.sure) { remove(b.dataset.id); return; }
      b.dataset.sure = "1"; b.textContent = "Confirmer"; b.classList.add("primary");
      setTimeout(() => { if (b.isConnected) { delete b.dataset.sure; b.textContent = "Supprimer"; b.classList.remove("primary"); } }, 5000);
    });
    $("lastFile").addEventListener("click", e => useFile(e.currentTarget.dataset.id, "open", e.currentTarget));
    paint();
  });
  // Rouvre le fichier dans la page (window.REOPEN, défini par la page) ou le télécharge
  function useFile(id, act, btn) {
    const err = $("hFErr"), t = btn.textContent;
    err.textContent = ""; btn.disabled = true; btn.textContent = "Chargement…";
    getFile(id).then(f => {
      if (act === "dl") download(f);
      else { if ($("histo").open) $("histo").close(); window.REOPEN(f, id); }
    }, x => {
      err.textContent = x.message || "Impossible de récupérer ce fichier.";
      if (!$("histo").open) { $("histo").showModal(); paint(); }
    }).finally(() => { btn.disabled = false; btn.textContent = t; paintLast(); });
  }

  window.HISTO = { record, remove };
})();

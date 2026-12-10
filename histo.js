/* Historique des indicateurs : un instantané par jour de dépôt (nombre de dossiers par jalon, par société, par caff).
   Stockage : Firebase (même projet et même compte que Suivi-dossier, dans users/<uid>/relancesHisto/<AAAA-MM-JJ>)
   avec une copie dans ce navigateur. Sans connexion, les instantanés restent sur l'appareil et partent
   dans Firebase à la prochaine connexion. */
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
        watch: (p, next, err) => FS.onSnapshot(FS.collection(fs, p), s => next(s.docs.map(d => d.data())), err)
      };
      AU.onAuthStateChanged(auth, u => {
        user = u ? { uid: u.uid, email: u.email } : null;
        state = user ? "in" : "out";
        if (unsub) { unsub(); unsub = null; }
        if (user) { pushPending(); unsub = fb.watch(full(), fromCloud, e => { console.error(e); paint(); }); }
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

  /* ---------- API utilisée par la page ---------- */
  function record(s) {
    L.snaps[s.id] = s; addPending(s.id); saveL(); pushPending(); paint();
    return user ? "cloud" : "local";
  }
  function remove(id) {
    delete L.snaps[id]; addPending(id); saveL(); pushPending(); paint();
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
      const n = L.pending.length;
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

  function paint() {
    paintAccount();
    const dlg = $("histo"); if (!dlg || !dlg.open) return;
    const snaps = list(), sel = $("hSoc"), soc = sel.value;
    const socs = [...new Set(snaps.flatMap(s => Object.keys(s.soc || {})))].sort((a, b) => a.localeCompare(b, "fr"));
    sel.innerHTML = `<option value="">Toutes les sociétés</option>` + socs.map(s => `<option${s === soc ? " selected" : ""}>${esc(s)}</option>`).join("");
    $("hXls").disabled = !snaps.length;
    if (!snaps.length) { $("hTab").innerHTML = `<div class="empty">Aucun dépôt enregistré pour l'instant. Chaque fichier déposé ajoutera une ligne ici.</div>`; return; }
    const J = cols(snaps);
    const rowsH = snaps.map((s, i) => {
      const c = counts(s, sel.value), p = snaps[i + 1] && counts(snaps[i + 1], sel.value);
      return `<tr><td class="d">${frDate(s.id)}<span class="age">${esc(s.file || "")}</span></td><td class="hn"><b>${c.total}</b>${delta(c.total, p && p.total)}</td>` +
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
      const b = e.target.closest(".hdel"); if (!b) return;
      if (b.dataset.sure) { remove(b.dataset.id); return; }
      b.dataset.sure = "1"; b.textContent = "Confirmer"; b.classList.add("primary");
      setTimeout(() => { if (b.isConnected) { delete b.dataset.sure; b.textContent = "Supprimer"; b.classList.remove("primary"); } }, 5000);
    });
    paint();
  });

  window.HISTO = { record, remove };
})();

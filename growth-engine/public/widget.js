// Website chat widget. Businesses paste one line:  <script src="https://ENGINE/widget.js" data-business="their-id" async></script>
// Behaviour: a bubble in the corner; after a few seconds a short, page-aware greeting pops up ("Looking at massages? ...").
// Desktop: the chat opens itself once per visit if the visitor is reading (scrolled, stayed) or about to leave.
// Phones: never takes over the screen, only the small greeting. Closing it is remembered for the day.
(function () {
  const me = document.currentScript || document.querySelector('script[data-business]');
  if (!me) return;
  const base = new URL(me.src).origin, biz = me.dataset.business, colour = me.dataset.colour || "#1f5f8b";
  const delay = Number(me.dataset.delay || 6) * 1000, autoOpen = me.dataset.autoOpen !== "off";
  const key = (k) => `ge_${biz}_${k}`, today = new Date().toISOString().slice(0, 10);
  const mobile = matchMedia("(max-width: 640px)").matches;
  const dismissed = () => localStorage.getItem(key("closed")) === today;

  const css = document.createElement("style");
  css.textContent = `.ge-b{position:fixed;right:18px;bottom:18px;z-index:2147483000;width:60px;height:60px;border-radius:50%;border:0;background:${colour};color:#fff;box-shadow:0 6px 20px rgba(0,0,0,.25);cursor:pointer;font:600 24px system-ui}
.ge-t{position:fixed;right:18px;bottom:88px;z-index:2147483000;max-width:270px;background:#fff;color:#1d2733;border-radius:14px;padding:12px 30px 12px 14px;box-shadow:0 8px 28px rgba(0,0,0,.18);font:15px/1.4 system-ui;cursor:pointer;animation:ge-in .3s ease}
.ge-t .x{position:absolute;top:6px;right:8px;border:0;background:none;font-size:16px;color:#8a94a6;cursor:pointer}
.ge-p{position:fixed;right:18px;bottom:88px;z-index:2147483000;width:380px;height:600px;max-height:calc(100vh - 110px);border:0;border-radius:16px;box-shadow:0 12px 40px rgba(0,0,0,.25);background:#fff;animation:ge-in .25s ease}
@media (max-width:640px){.ge-p{right:0;bottom:0;width:100vw;height:100vh;max-height:none;border-radius:0}}
@keyframes ge-in{from{opacity:0;transform:translateY(10px)}to{opacity:1;transform:none}}`;
  document.head.appendChild(css);

  let panel, teaser, greeting = null;

  // What the visitor looks at on this site, this visit only (no cookies, nothing across other sites): pages, sections read, time.
  const trail = JSON.parse(sessionStorage.getItem(key("trail")) || '{"pages":[],"sections":[],"start":0}');
  if (!trail.start) trail.start = Date.now();
  const save = () => { sessionStorage.setItem(key("trail"), JSON.stringify(trail)); panel?.contentWindow?.postMessage({ ge_context: summary() }, base); };
  const page = (document.querySelector("h1")?.textContent || document.title || location.pathname).trim().replace(/\s+/g, " ").slice(0, 80);
  if (trail.pages[trail.pages.length - 1] !== page) trail.pages.push(page); trail.pages = trail.pages.slice(-8);
  const seen = new Map();
  const io = "IntersectionObserver" in window ? new IntersectionObserver((es) => es.forEach((e) => {
    const name = e.target.textContent.trim().replace(/\s+/g, " ").slice(0, 60);
    if (e.isIntersecting) seen.set(name, Date.now());
    else if (seen.has(name)) { if (Date.now() - seen.get(name) > 2500 && !trail.sections.includes(name)) { trail.sections.push(name); trail.sections = trail.sections.slice(-12); save(); } seen.delete(name); }
  }), { threshold: 0.6 }) : null;
  document.querySelectorAll("h2, h3, [data-section]").forEach((el) => io?.observe(el));
  function summary() {
    const mins = Math.max(1, Math.round((Date.now() - trail.start) / 60000));
    return `Pages this visit: ${trail.pages.join(" > ")}. ${trail.sections.length ? `Sections they read: ${trail.sections.join("; ")}. ` : ""}On the site about ${mins} min. ${document.referrer && !document.referrer.startsWith(location.origin) ? `Came from ${new URL(document.referrer).hostname}.` : ""}`.slice(0, 900);
  }
  save();
  const bubble = document.createElement("button");
  bubble.className = "ge-b"; bubble.setAttribute("aria-label", "Chat with us"); bubble.textContent = "\u2709";
  document.body.appendChild(bubble);

  // Page-aware greeting: uses the page heading/title; falls back to a general hello. Knows if the business is closed.
  function makeGreeting(info) {
    const h = (document.querySelector("h1")?.textContent || document.title || "").trim().replace(/\s+/g, " ");
    const topic0 = h && h.length < 60 && !new RegExp(info.name.split(" ")[0], "i").test(h) && !/^home$/i.test(h) ? h : null;
    const topic = topic0 && /^[A-Z][a-z]/.test(topic0) ? topic0[0].toLowerCase() + topic0.slice(1) : topic0;
    if (info.open_now === false) return topic ? `Looking at ${topic}? We're closed right now, but I can answer questions and book you in.` : `We're closed right now, but I can answer questions and book you in for later.`;
    return topic ? `Looking at ${topic}? Happy to answer anything or find you a time.` : `Hi! Got a question, or want me to find you a time?`;
  }

  function open() {
    teaser?.remove(); teaser = null;
    if (panel) { panel.style.display = panel.style.display === "none" ? "" : "none"; return; }
    panel = document.createElement("iframe");
    panel.className = "ge-p"; panel.title = "Chat";
    panel.src = `${base}/demo/${encodeURIComponent(biz)}?embed=1${greeting ? "&greet=" + encodeURIComponent(greeting) : ""}&page=${encodeURIComponent(location.pathname)}`;
    document.body.appendChild(panel);
    panel.addEventListener("load", () => panel.contentWindow.postMessage({ ge_context: summary() }, base));
    sessionStorage.setItem(key("opened"), "1");
  }
  bubble.onclick = open;
  addEventListener("message", (e) => { if (e.origin === base && e.data === "ge-close" && panel) { panel.style.display = "none"; localStorage.setItem(key("closed"), today); } });

  function tease() {
    if (teaser || panel || dismissed() || !greeting) return;
    teaser = document.createElement("div"); teaser.className = "ge-t"; teaser.textContent = greeting;
    const x = document.createElement("button"); x.className = "x"; x.textContent = "\u00d7"; x.setAttribute("aria-label", "Dismiss");
    x.onclick = (e) => { e.stopPropagation(); teaser.remove(); teaser = null; localStorage.setItem(key("closed"), today); };
    teaser.appendChild(x); teaser.onclick = open; document.body.appendChild(teaser);
  }

  fetch(`${base}/demo-info/${encodeURIComponent(biz)}`).then((r) => r.json()).then((info) => {
    if (!info.name) return;
    greeting = makeGreeting(info);
    setTimeout(tease, delay);
    if (!autoOpen || mobile) return;
    // Desktop: open once per visit when someone is clearly reading (scrolled half the page, or 25s on the page), or heading for the exit.
    const once = () => { if (!panel && !dismissed() && !sessionStorage.getItem(key("opened"))) open(); };
    setTimeout(once, 25000);
    addEventListener("scroll", function s() { if (scrollY + innerHeight > document.body.scrollHeight * 0.6) { removeEventListener("scroll", s); setTimeout(once, 1500); } }, { passive: true });
    document.addEventListener("mouseout", function m(e) { if (!e.relatedTarget && e.clientY < 10) { document.removeEventListener("mouseout", m); once(); } });
  }).catch(() => {});
})();

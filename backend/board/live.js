/* The Ministry board, live: sign-in, then the pilot districts in Riyadh read the real counts from the
   Aoun server every few seconds (bookings, call reasons, results, early findings, walks, neighbours
   helped). Interventions approved here go to the server and change what people can book.
   The rest of the Kingdom stays the board's simulation, and the page says so. */
const TOKEN_KEY = "aoun_min";
const tok = () => { try { return sessionStorage.getItem(TOKEN_KEY) || ""; } catch (e) { return ""; } };
const setTok = (t) => { try { t ? sessionStorage.setItem(TOKEN_KEY, t) : sessionStorage.removeItem(TOKEN_KEY); } catch (e) {} };
const api = (path, opts) => fetch("/ministry/api" + path, Object.assign({}, opts, {
  headers: Object.assign({ "content-type": "application/json", authorization: "Bearer " + tok() }, (opts && opts.headers) || {}),
})).then((r) => { if (r.status === 401) { setTok(""); throw new Error("401"); } if (!r.ok) throw new Error(String(r.status)); return r.json(); });

// The 2.0 coordination API (same staff sign-in).
const api2 = (path, opts) => fetch("/v2" + path, Object.assign({}, opts, {
  headers: Object.assign({ "content-type": "application/json", authorization: "Bearer " + tok() }, (opts && opts.headers) || {}),
})).then((r) => { if (r.status === 401) { setTok(""); throw new Error("401"); }
  return r.json().catch(() => ({})).then((j) => { if (!r.ok) { const e = new Error(String(j.detail || r.status)); e.status = r.status; throw e; } return j; }); });
// Time on the coordination tab is measured against the server's clock, which the demo can move forward.
const agoAt = (iso, nowIso) => {
  if (!iso) return "لم يعمل بعد";
  const m = Math.max(0, Math.round((new Date(nowIso || Date.now()).getTime() - new Date(iso).getTime()) / 60000));
  return m < 1 ? "الآن" : m < 60 ? "قبل " + m + " د" : m < 1440 ? "قبل " + Math.round(m / 60) + " س" : "قبل " + Math.round(m / 1440) + " يوم";
};
const riyadh = (iso, o) => new Date(iso).toLocaleString("ar-SA-u-nu-latn-ca-gregory", Object.assign({ timeZone: "Asia/Riyadh" }, o));
const AGENT_STYLE = {
  orchestrator: ["#E5F3FC", "#1574AD", "M21 12a9 9 0 1 1-3-6.7L21 8M21 3v5h-5"],
  eligibility: ["#E6EEF7", "#3D6D94", "M9 11l3 3L22 4M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11"],
  behavioral: ["#FFF3DC", "#7A4E00", "M12 8a4 4 0 1 0 0-.01M4 21c0-4 4-7 8-7s8 3 8 7"],
  city_intelligence: ["#E9E9F7", "#3E3E8F", "M3 21h18M5 21V7l7-4 7 4v14M9 9h1M14 9h1M9 13h1M14 13h1M9 17h1M14 17h1"],
  resource: ["#E4F0F5", "#1574AD", "M4 21v-7M4 10V3M12 21v-9M12 8V3M20 21v-5M20 12V3M1 14h6M9 8h6M17 16h6"],
  follow_up: ["#FDECE7", "#8A2A1C", "M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9M13.7 21a2 2 0 0 1-3.4 0"],
};
const OPS_ERR = { campaign_not_pending: "المقترح لم يعد بانتظار الاعتماد.", refresh_proposal: "تغيّرت البيانات منذ المقترح. حدّث واطلب مقترحًا جديدًا.",
  resources_changed: "الموارد المتبقية لا تكفي لهذا الخيار.", no_feasible_intervention: "لا يوجد خيار ممكن بهذه الحدود.",
  insufficient_cohort: "الحي أصغر من حد الخصوصية.", campaign_not_active: "الحملة ليست نشطة.", campaign_not_found: "الحملة غير موجودة." };

const FEED_STYLE = {
  booked: ["#E5F3FC", "#1574AD", "M3 4h18v17H3zM16 2v4M8 2v4M3 10h18"],
  cancelled: ["#FFF6E0", "#7A4E00", "M3 4h18v17H3zM9 13l6 6M15 13l-6 6"],
  barrier: ["#FFF6E0", "#7A4E00", "M12 9v4M12 17h.01M10.3 3.9L1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z"],
  result: ["#E6EEF7", "#3D6D94", "M9 3h6v4H9zM5 5h14v16H5zM9 12h6M9 16h4"],
  early: ["#FDE7E2", "#8A2A1C", "M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16M21 21l-4.3-4.3"],
  referral: ["#FDE7E2", "#8A2A1C", "M5 12h14M13 6l6 6-6 6"],
  walk: ["#FFF3DC", "#7A4E00", "M13 4a1.5 1.5 0 1 0 0-.01M9 21l2-6 3 3v3M7 12l3-3 3 2 3 1"],
  helped: ["#E1EBF3", "#3D6D94", "M6 12h4M8 10v4M15 11h.01M18 13h.01M7 6h10a4 4 0 0 1 4 4v4a4 4 0 0 1-4 4l-2-2H9l-2 2a4 4 0 0 1-4-4v-4a4 4 0 0 1 4-4z"],
  intervention: ["#E5F3FC", "#1574AD", "M12 2l8 4v6c0 5-3.5 8.5-8 10-4.5-1.5-8-5-8-10V6z"],
  contacted: ["#E5F3FC", "#1574AD", "M12 3a3 3 0 0 0-3 3v5a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3zM19 10v1a7 7 0 0 1-14 0v-1M12 18v3"],
};
const IV_STYLE = {
  mobile_clinic: ["#E4F0F5", "#1574AD", "M3 7h11v9H3zM14 10h4l3 3v3h-7M7 19a2 2 0 1 0 0-4 2 2 0 0 0 0 4M17 19a2 2 0 1 0 0-4 2 2 0 0 0 0 4"],
  transport: ["#FFF1DC", "#B26A12", "M5 17h14M6 17l1.5-6h9L18 17M8 21a1 1 0 1 0 0-2M16 21a1 1 0 1 0 0-2"],
  evening_hours: ["#E9E9F7", "#3E3E8F", "M3 4h18v17H3zM16 2v4M8 2v4M3 10h18"],
  language: ["#E6EEF7", "#3D6D94", "M4 5h7M7.5 5v2c0 4-2 7-5 8M13 19l4-10 4 10M14.5 16h5"],
  challenge: ["#E5F3FC", "#1574AD", "M12 2l2.9 6.9L22 9.6l-5.5 4.8L18.2 22 12 18.3 5.8 22l1.7-7.6L2 9.6l7.1-.7z"],
};
const ago = (iso) => {
  const m = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000));
  return m < 1 ? "الآن" : m < 60 ? "قبل " + m + " د" : m < 1440 ? "قبل " + Math.round(m / 60) + " س" : "قبل " + Math.round(m / 1440) + " يوم";
};
const fmtN = (n) => Math.round(n).toLocaleString("en-US");

class AounMinistry extends Component {
  constructor(props) {
    super(props);
    this.state = Object.assign({}, this.state, { live: null, needLogin: false, loginErr: "", loggingIn: false, busy: {}, cmd: null, opsBusy: "", opsMsg: "" });
    this._lim = null;
  }
  componentDidMount() {
    super.componentDidMount && super.componentDidMount();
    this.poll();
    this.pt = setInterval(() => this.poll(), 6000);
    this.ht = setInterval(() => { if (!this.state.heroT || Date.now() - this.state.heroT > 9000) this.setState({ hero: (this.state.hero || 0) + 1 }); }, 8000);
    document.addEventListener("keydown", (e) => { if (e.key === "Enter" && this.state.needLogin) this.login(); });
  }
  componentWillUnmount() { super.componentWillUnmount && super.componentWillUnmount(); clearInterval(this.pt); clearInterval(this.ht); }
  poll() {
    if (!tok()) {
      // Demo mode: open straight away, no password. In production the server says no and the sign-in form shows.
      if (!this._demoTried) { this._demoTried = true;
        return fetch("/ministry/api/demo-login", { method: "POST" }).then((r) => (r.ok ? r.json() : null))
          .then((j) => { if (j && j.token) { setTok(j.token); this.poll(); } else this.setState({ needLogin: true }); })
          .catch(() => this.setState({ needLogin: true })); }
      return this.state.needLogin || this.setState({ needLogin: true });
    }
    api("/live?range=" + (this.state.range || "year")).then((live) => { this._d = null; this.setState({ live, needLogin: false }); })
      .catch((e) => { if (e.message === "401") { this._demoTried = false; this.setState({ live: null }); } });
    this._n = (this._n || 0) + 1;
    if (this.state.tab === "calls" || !this.state.ins || this._n % 5 === 0)
      api("/insights?range=" + (this.state.range || "year")).then((ins) => this.setState({ ins })).catch(() => {});
    if (this.state.tab === "ops" || !this.state.cmd || this._n % 5 === 0) this.loadCmd();
  }
  login() {
    const id = (document.getElementById("min-id") || {}).value || "", pw = (document.getElementById("min-pw") || {}).value || "";
    if (!id || !pw) return this.setState({ loginErr: "اكتب رقم الموظف وكلمة المرور" });
    this.setState({ loggingIn: true, loginErr: "" });
    fetch("/ministry/api/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ staff_id: id.trim(), password: pw }) })
      .then((r) => r.json().then((j) => ({ ok: r.ok, status: r.status, j })))
      .then(({ ok, status, j }) => {
        if (!ok) return this.setState({ loggingIn: false, loginErr: status === 429 ? "محاولات كثيرة، جرّب بعد ربع ساعة" : "رقم الموظف أو كلمة المرور غير صحيحة" });
        setTok(j.token); this.setState({ loggingIn: false, needLogin: false, staff: j.staff_id }); this.poll();
      }).catch(() => this.setState({ loggingIn: false, loginErr: "تعذّر الاتصال بالخادم" }));
  }
  logout() { setTok(""); this.setState({ needLogin: true, live: null, ins: null }); }
  approveLive(id, kind) {
    if (this.state.busy[id]) return;
    this.setState({ busy: Object.assign({}, this.state.busy, { [id]: true }) });
    api("/interventions/" + id + "/approve", { method: "POST", body: kind ? JSON.stringify({kind}) : undefined }).then(() => { this._n = 4; this.poll(); }).catch(() => {})
      .finally(() => this.setState({ busy: Object.assign({}, this.state.busy, { [id]: false }) }));
  }
  proposeLive(district, kind) {
    return api("/interventions", { method: "POST", body: JSON.stringify({ district, kind }) }).then((r) => {
      const iv = r.interventions.find((x) => x.district === district && x.kind === kind && x.status === "proposed");
      if (iv) this.approveLive(iv.id);
    });
  }

  /* ---------- غرفة التنسيق (2.0) ---------- */
  loadCmd() { return api2("/ministry/command").then((cmd) => this.setState({ cmd })).catch(() => {}); }
  opsRun(key, call, done) {
    if (this.state.opsBusy) return;
    this.setState({ opsBusy: key, opsMsg: "" });
    return call().then((r) => { this.setState({ opsMsg: done ? done(r) : "" }); if (r && r.overview) this.setState({ cmd: r.overview });
      else if (r && r.agents) this.setState({ cmd: r }); else return this.loadCmd(); })
      .catch((e) => this.setState({ opsMsg: OPS_ERR[e.message] || "تعذّر التنفيذ (" + e.message + ")" }))
      .finally(() => { this.setState({ opsBusy: "" }); this._n = 4; this.poll(); });
  }
  limits() {
    const d = (this.state.cmd && this.state.cmd.limits) || { budget_sar: 12000, staff_shifts: 12, days: 3, max_travel_minutes: 30 };
    if (!this._lim) this._lim = Object.assign({}, d);
    return this._lim;
  }
  opsPropose(district, ar) {
    const L = this.limits(), num = (k) => Math.max(0, parseInt(L[k], 10) || 0);
    const body = { budget_sar: num("budget_sar"), staff_shifts: num("staff_shifts"), days: Math.min(7, Math.max(1, num("days"))), max_travel_minutes: Math.max(1, num("max_travel_minutes")) };
    this.opsRun("p:" + district, () => api2("/ministry/districts/" + district + "/proposals", { method: "POST", body: JSON.stringify(body) }),
      () => "وكيل الموارد قارن الخيارات لحي " + ar + " بالحدود المحددة. راجعها واعتمد أحدها.");
  }
  opsApprove(cid, kind, title, district) {
    this.opsRun("a:" + cid + kind, () => api2("/ministry/campaigns/" + cid + "/approval", { method: "POST", body: JSON.stringify({ kind }) }),
      (r) => "اعتمدت «" + title + "» لحي " + district + ": " + fmtN((r.allocated || {}).seats || 0) + " مكانًا قابلًا للحجز، والدعوات في طريقها للسكان.");
  }
  opsSim(cid, miss) {
    this.opsRun("s:" + cid + miss, () => api2("/ministry/demo/simulate", { method: "POST", body: JSON.stringify({ campaign_id: cid, miss_rate: miss }) }),
      (r) => "محاكاة: " + fmtN(r.booked) + " ساكن افتراضي حجز، " + fmtN(r.attended) + " حضر و" + fmtN(r.missed) + " غاب، وتقدّمت الساعة لما بعد فترة المتابعة.");
  }

  opsVals() {
    const C = this.state.cmd, busy = this.state.opsBusy;
    const n = (x) => (x === null || x === undefined ? "<5" : fmtN(x));
    const base = { loading: !C, kpis: [], agents: [], districts: [], proposals: [], running: [], outreach: [], log: [], limits: [], inventory: [],
      distHead: [], optHead: [], noRunning: false, noLog: false, demo: false, cycle: "", clock: "", msg: this.state.opsMsg, hasMsg: !!this.state.opsMsg,
      tick: () => this.opsRun("tick", () => api2("/ministry/command/tick", { method: "POST" }), () => "شغّلت دورة تنسيق الآن."), tickLabel: "شغّل دورة الآن",
      day: () => this.opsRun("day", () => api2("/ministry/demo/clock?hours=24", { method: "POST" }), () => "تقدّمت ساعة العرض يومًا، وشغّل المنسّق دورة."),
      minGroup: 50, hasCallbacks: false, callbacks: "" };
    if (!C) return base;
    const now = C.now, shown = C.districts.filter((d) => !d.suppressed);
    const sum = (k) => shown.reduce((a, d) => a + (d[k] || 0), 0);
    const active = C.campaigns.filter((c) => c.status === "active");
    const sent = C.outreach.reduce((a, o) => a + (o.delivered || 0), 0);
    base.kpis = [["متأخرون عن الفحص", fmtN(sum("overdue"))], ["عجز المواعيد", fmtN(sum("gap"))], ["حجوزات قائمة", fmtN(sum("booked"))],
      ["فحوص أكدتها العيادة", fmtN(sum("completed"))], ["حملات نشطة", fmtN(active.length)], ["رسائل أرسلها وكيل المتابعة", fmtN(sent)]].map(([k, v]) => ({ k, n: v }));
    base.cycle = C.last_cycle ? "آخر دورة " + agoAt(C.last_cycle.at, now) + " · كل " + C.interval_seconds + " ثوانٍ" : "بانتظار أول دورة";
    base.clock = (C.demo ? "ساعة العرض: " : "الوقت: ") + riyadh(now, { weekday: "long", day: "numeric", month: "long", hour: "numeric", minute: "2-digit" });
    base.demo = !!C.demo;
    base.minGroup = C.min_group;
    base.tickLabel = busy === "tick" ? "جاري التشغيل…" : "شغّل دورة الآن";
    base.agents = C.agents.map((a, i) => { const st = AGENT_STYLE[a.key] || AGENT_STYLE.orchestrator;
      return { step: i + 1, name: a.name_ar, role: a.role_ar, total: n(a.total), last: "آخر قرار " + agoAt(a.last_at, now), chip: st[0], ink: st[1], d: st[2],
        bg: a.key === "orchestrator" ? "#F3F9FD" : "#FFFFFF",
        actions: a.actions.slice(0, 3).map((x) => ({ t: x.action_ar + " · " + x.reason_ar, n: n(x.n) })) }; });
    base.distHead = ["الحي", "المسجّلون", "المتأخرون", "بإذن تواصل", "مواعيد متاحة", "العجز", "محجوز", "مكتمل", ""];
    base.districts = C.districts.map((d) => {
      if (d.suppressed) return { ar: d.ar, hidden: true, shown: false };
      const key = "p:" + d.district;
      return { ar: d.ar, hidden: false, shown: true,
        cells: [d.cohort, d.overdue, d.contactable, d.available_slots, d.gap, d.booked, d.completed].map((v, j) => ({ v: fmtN(v), w: j === 4 ? 800 : 500, ink: j === 4 && v > 0 ? "#8A2A1C" : "#0E2E45" })),
        canPropose: !d.has_active && d.gap > 0, proposeLabel: busy === key ? "جاري المقارنة…" : d.has_draft ? "أعد المقارنة بالحدود" : "اطلب مقترحًا",
        propose: () => this.opsPropose(d.district, d.ar),
        hasTag: d.has_active || d.gap === 0, tag: d.has_active ? "حملة نشطة" : d.has_draft ? "مقترح بانتظارك" : "لا عجز",
        tagBg: d.has_active ? "#E5F3FC" : d.has_draft ? "#FFF6E0" : "#F0F5F7", tagInk: d.has_active ? "#1574AD" : d.has_draft ? "#7A4E00" : "#56707F" };
    });
    const L = this.limits();
    const LIM = [["budget_sar", "الميزانية (ريال)", 0, 1000000], ["staff_shifts", "ورديات الكوادر", 0, 1000], ["days", "عدد الأيام", 1, 7], ["max_travel_minutes", "أقصى تنقل (دقيقة)", 1, 180]];
    base.limits = LIM.map(([k, label, min, max]) => ({ k: label, v: L[k], min, max, set: (e) => { this._lim[k] = e.target.value; } }));
    if (C.inventory) {
      const I = C.inventory, I0 = C.initial_inventory;
      base.inventory = [["الميزانية (ريال)", "budget_sar"], ["ورديات الكوادر", "staff_shifts"], ["أيام العيادة المتنقلة", "mobile_days"]]
        .map(([k, f]) => ({ k, v: fmtN(I[f]) + " من " + fmtN(I0[f]), w: Math.round(100 * I[f] / Math.max(1, I0[f])) + "%" }));
    }
    base.hasCallbacks = C.nurse_callbacks_pending !== 0;
    base.callbacks = n(C.nurse_callbacks_pending);
    const BAR = { work_hours: "وقت الدوام", far: "المسافة", transport: "ما عنده مشوار", fear: "الخوف", no_need: "ما يحس بحاجة" };
    base.optHead = ["#", "الخيار", "السعة", "الأيام", "التكلفة", "الورديات", "التنقل", "حجوزات متوقعة", "ريال لكل حجز", ""];
    base.proposals = C.campaigns.filter((c) => c.status === "proposed").map((c) => {
      const inp = c.inputs, k = c.constraints;
      const top = Object.entries(inp.barriers || {}).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([b, v]) => (BAR[b] || b) + " " + fmtN(v)).join("، ");
      return { district: c.district_ar, when: "أنشأه وكيل الموارد " + agoAt(c.created_at, now),
        why: "المتأخرون عن الفحص " + fmtN(inp.overdue) + "، منهم " + fmtN(inp.contactable) + " بإذن تواصل، والمواعيد المتاحة " + fmtN(inp.available_slots) + "، فالعجز " + fmtN(inp.gap) + "." + (top ? " أكثر الأسباب التي ذكرها السكان: " + top + "." : ""),
        limits: "الحدود: " + fmtN(k.budget_sar) + " ريال · " + fmtN(k.staff_shifts) + " وردية · حتى " + k.days + " أيام · تنقل حتى " + k.max_travel_minutes + " دقيقة",
        options: c.alternatives.map((o, i) => { const key = "a:" + c.id + o.kind;
          return { rank: i + 1, title: o.title_ar, best: i === 0, bg: i === 0 ? "#F3F9FD" : "transparent",
            cells: [[fmtN(o.seats) + " " + o.unit_ar], [fmtN(o.days)], [fmtN(o.cost_sar) + " ريال"], [fmtN(o.staff_shifts)], [o.travel_minutes + " د"],
              [fmtN(o.estimated_bookings), 800, "#1574AD"], [fmtN(Math.round(o.cost_sar / Math.max(1, o.estimated_bookings)))]].map(([v, w, ink]) => ({ v, w: w || 500, ink: ink || "#0E2E45" })),
            label: busy === key ? "جاري الاعتماد…" : "اعتماد", approve: () => this.opsApprove(c.id, o.kind, o.title_ar, c.district_ar) }; }) };
    });
    const IMPACT = { insufficient_baseline: "لا تتوفر فترة أساس أو حي مقارنة صالح لهذه الحملة.", insufficient_cohort: "الفوج أصغر من حد الخصوصية للقياس.",
      small_cell_suppressed: "أعداد صغيرة مخفية للخصوصية، فلا يُعرض التقدير.", comparison_exposed: "حي المقارنة تعرّض لحملة أخرى، فالمقارنة غير صالحة.",
      overlapping_local_campaign: "حملة أخرى في نفس الحي تتداخل مع فترة القياس.", campaign_exposure_unknown: "لا يمكن تحديد تعرّض الأحياء لحملات أخرى." };
    base.running = C.campaigns.filter((c) => c.status !== "proposed" && c.monitor).slice(0, 4).map((c) => {
      const m = c.monitor, b = m.bookings, sel = c.selected, decided = b.attended + b.missed, miss = decided ? b.missed / decided : 0;
      const replan = m.next_action === "review_barriers_and_replan", imp = m.impact || {};
      const next = c.review ? "الغياب تجاوز ٢٥٪، فراجع وكيل ذكاء المدينة الأسباب " + agoAt(c.review.reviewed_at, now) + (c.review.next_proposal ? " واقترح خطة جديدة للحي تنتظر اعتمادك أعلاه." : "، ولا يوجد خيار ممكن بالموارد المتبقية.")
        : replan ? "الغياب تجاوز ٢٥٪: سيراجع وكيل ذكاء المدينة الأسباب في الدورة القادمة."
        : c.status === "closed" ? "انتهت فترة الحملة. أُعيدت الرحلات غير المستخدمة للمخزون."
        : decided < 5 ? "يراقب المنسّق الحملة. تبدأ المراجعة بعد ٥ زيارات مُبلّغ عنها." : "الحضور جيد: يستمر المنسّق في المراقبة.";
      const pct = (x) => (Math.round(x * 1000) / 10) + "%";
      const est = imp.status === "estimated";
      const impactText = est ? "إتمام الفحص من تقارير العيادة لفوج ثابت، قبل الحملة وبعدها، مقارنة بحي " + (C.districts.find((d) => d.district === imp.comparison_district) || {}).ar + "."
        : imp.status === "observing" ? "القياس مستمر حتى " + riyadh(imp.available_at, { weekday: "long", day: "numeric", month: "long" }) + "، بعد آخر يوم خدمة."
        : IMPACT[imp.status] || "لا يوجد تقدير بعد.";
      const r = imp.rates || {};
      const sim = "s:" + c.id;
      return { title: sel.title_ar, district: c.district_ar,
        status: c.status === "active" ? "نشطة" : "منتهية", statusBg: c.status === "active" ? "#E5F3FC" : "#F0F5F7", statusInk: c.status === "active" ? "#1574AD" : "#56707F",
        detail: "اعتُمدت " + agoAt(c.approved_at, now) + " · " + fmtN(sel.seats) + " " + (sel.kind === "transport_program" ? "رحلة" : "مكان") + " خلال " + sel.days + " أيام · " + fmtN(sel.cost_sar) + " ريال · " + (sel.window || ""),
        funnel: [["دعوات وصلت", m.delivered_invitations, "#1574AD"], ["مؤكدة", b.confirmed, "#1574AD"], ["حضروا", b.attended, "#1574AD"], ["غابوا", b.missed, "#8A2A1C"], ["أُلغيت", b.cancelled, "#56707F"]]
          .map(([k, v, ink]) => ({ k, n: fmtN(v), ink })),
        missPct: decided ? pct(miss) : "—", missW: Math.min(100, Math.round(miss * 100)) + "%", missInk: replan || miss >= 0.25 ? "#B5523B" : "#1574AD",
        next, nextBg: replan || c.review ? "#FDECE7" : "#F3F9FD", nextInk: replan || c.review ? "#8A2A1C" : "#0E2E45",
        impactText, hasImpact: est, local: "حي " + c.district_ar, comp: "حي " + ((C.districts.find((d) => d.district === imp.comparison_district) || {}).ar || ""),
        lb: est ? pct(r.local.before) : "", la: est ? pct(r.local.after) : "", cb: est ? pct(r.comparison.before) : "", ca: est ? pct(r.comparison.after) : "",
        did: est ? (imp.change_percentage_points > 0 ? "+" : "") + imp.change_percentage_points : "",
        canSim: C.demo && c.status === "active" && decided === 0,
        simLabel: busy === sim + "0.2" ? "جاري المحاكاة…" : "محاكاة الحملة (حضور ٨٠٪)",
        sim: () => this.opsSim(c.id, 0.2), simHigh: () => this.opsSim(c.id, 0.4) };
    });
    base.noRunning = base.running.length === 0;
    base.outreach = C.outreach.map((o) => ({ k: o.ar, d: n(o.delivered), p: n(o.pending), c: n(o.cancelled) }));
    const AG = {}; C.agents.forEach((a) => { AG[a.key] = a.name_ar; });
    base.log = C.log.slice(0, 10).map((x) => ({ agent: AG[x.agent] || x.agent, action: x.action_ar, detail: (x.district_ar ? "حي " + x.district_ar + " · " : "") + x.reason_ar,
      when: agoAt(x.at, now), c: (AGENT_STYLE[x.agent] || AGENT_STYLE.orchestrator)[1] }));
    base.noLog = base.log.length === 0;
    return base;
  }

  /* The board's model, with the live counts added to the pilot districts in Riyadh. */
  data() {
    const d = super.data();
    const L = this.state && this.state.live;
    if (!L || d.__live === L) return d;
    d.__live = L;
    const byAr = {}; L.districts.forEach((x) => { byAr[x.ar] = x; });
    d.hoods.forEach((h) => {
      const x = h.city === "الرياض" ? byAr[h.name] : null;
      if (!x) return;
      if (!h.__base) h.__base = { screened: h.screened, added: h.added, early: h.early, barrier: h.barrier };
      const b = h.__base, extra = x.results;
      h.screened = Math.min(h.elig, b.screened + extra); h.added = b.added + extra; h.early = b.early + x.early;
      if (x.screening_program) {
        const program = x.screening_program;
        h.elig = program.overdue + program.booked + program.completed;
        h.screened = program.completed;
        h.added = program.completed;
      }
      h.late = h.elig - h.screened; h.pct = (h.elig ? Math.round(h.screened / h.elig * 100) : 0);
      const top = Object.entries(x.barriers).sort((p, q) => q[1] - p[1])[0];
      h.barrier = top && top[1] >= 3 ? top[0] : b.barrier;
      h.live = x;
    });
    return d;
  }

  renderVals() {
    const v = super.renderVals(), s = this.state, L = s.live;
    v.login = { show: !!s.needLogin, err: s.loginErr, hasErr: !!s.loginErr, busy: s.loggingIn, label: s.loggingIn ? "جاري الدخول…" : "تسجيل الدخول",
      submit: () => this.login() };
    v.logout = () => this.logout();
    v.dataBadge = L ? "مباشر من التجربة · بقية المملكة محاكاة" : "بيانات تجريبية للعرض";
    v.dataBadgeBg = L ? "#E5F3FC" : "#FFF6E0";
    v.dataBadgeInk = L ? "#1574AD" : "#7A4E00";
    v.is = Object.assign({}, v.is, { calls: s.tab === "calls", agents: s.tab === "agents", ops: s.tab === "ops" });
    v.ops = this.opsVals();
    // Top bar tabs: the selected one is a filled blue block with a light bar under it.
    v.navTabs = (v.tabs || []).map((tb) => { const on = tb.current === "page";
      return Object.assign({}, tb, { bg: on ? "#1574AD" : "transparent", ink: on ? "#FFFFFF" : "#0E2E45", bar: on ? "#59C2F9" : "transparent", weight: on ? 700 : 500 }); });
    // Hero: three slides from live numbers, arrows work, it also moves on by itself.
    const I = s.ins, topR = I && I.reasons && I.reasons[0];
    const slides = [
      { kicker: "صوت الأحياء", title: topR ? "أكثر سبب يمنع سكان الرياض من الفحص المبكر: «" + topR.ar + "»" : "اعرف ليش الناس ما يفحصون في كل حي",
        text: "كل مكالمة من رفيدة ورفيد تترك رمز سبب واحد لحيّها، بدون اسم أو رقم. شوف الأسباب حي حي وش اللي نجح معها.", cta: "افتح صوت الأحياء", tab: "calls" },
      { kicker: "عون 2.0 · غرفة التنسيق", title: "المنسّق وخمسة وكلاء: من الإحالة المستحقة إلى فحص تؤكده العيادة",
        text: "يشخّصون فجوة كل حي، ويقارنون الحلول بنفس الميزانية، ثم ينتظرون اعتمادك، ويتابعون الدعوات والغياب حتى يُقاس الأثر.", cta: "افتح غرفة التنسيق", tab: "ops" },
      { kicker: "تدخلات بضغطة", title: "اعتمد عيادة متنقلة أو دعم مواصلات، وتصير مواعيد فعلية في تطبيق عون",
        text: "كل تدخل تعتمده يوصل للتطبيق ولرفيدة فورًا، ويبلغ الأطباء في الحي.", cta: "شوف التدخلات", tab: "actions" },
      { kicker: "مباشر", title: "رفيدة ورفيد يتصلون الآن بلهجة سعودية وبسبع لغات",
        text: "يسألون عن السبب، يحلّونه في نفس المكالمة، ويحجزون في صحتي.", cta: "أداء الوكلاء", tab: "agents" },
    ];
    const hi = ((s.hero || 0) % slides.length + slides.length) % slides.length, sl = slides[hi];
    v.hero = Object.assign({ show: v.is.home && !s.needLogin }, sl, {
      next: () => this.setState({ hero: hi + 1, heroT: Date.now() }), prev: () => this.setState({ hero: hi - 1 + slides.length, heroT: Date.now() }),
      go: () => this.setState({ tab: sl.tab }),
      dots: slides.map((_, j) => ({ w: j === hi ? "26px" : "8px", c: j === hi ? "#59C2F9" : "rgba(255,255,255,.35)" })) });
    v.a11y = { on: s.big ? "true" : "false", zoom: s.big ? 1.15 : 1, toggle: () => this.setState({ big: !s.big }) };
    v.ins = this.insightsVals();
    if (!L) { v.livePanel = { show: false }; return v; }

    v.liveCount = fmtN(L.calls_now);
    const ivAll = L.interventions, approved = ivAll.filter((x) => x.status === "approved");

    // Live feed first, then the board's own simulated lines.
    const liveFeed = L.feed.slice(0, 5).map((f, j) => {
      const st = FEED_STYLE[f.kind] || FEED_STYLE.booked;
      return { text: f.text_ar, bg: st[0], color: st[1], d: st[2], time: ago(f.at), cls: j === 0 ? "aoun-feed" : "" };
    });
    v.feed = liveFeed.concat(v.feed).slice(0, 5);

    // Active interventions: the approved ones from the server come first.
    const liveActive = approved.slice(0, 4).map((iv) => {
      const st = IV_STYLE[iv.kind] || IV_STYLE.challenge;
      if (iv.report) {
        const r = iv.report;
        const measured = r.impact.status === "estimated" ? " · التغيّر مقارنة بالحي المرجعي " + fmtN(r.impact.change_percentage_points) + " نقطة مئوية" : "";
        return { title: iv.title_ar, where: "حي " + iv.district_ar, status: fmtN(r.bookings.attended) + " فحص مكتمل · " + fmtN(r.delivered_invitations) + " دعوة" + measured,
          prog: Math.min(100,100 * r.bookings.attended / Math.max(1,r.allocated.seats)) + "%", bg: st[0], color: st[1], d: st[2] };
      }
      const x = L.districts.find((d) => d.key === iv.district) || {};
      const status = iv.kind === "mobile_clinic" || iv.kind === "evening_hours" ? iv.slots + " موعد جديد · " + fmtN(x.booked || 0) + " حجز في الحي"
        : iv.kind === "transport" ? "مشاوير مجانية للمواعيد" : iv.kind === "challenge" ? "يظهر في تطبيق كل ساكن" : "رفيدة تتصل بلغتهم";
      return { title: iv.title_ar, where: "حي " + iv.district_ar + "، الرياض · اعتُمد " + ago(iv.approved_at), prog: Math.min(95, 20 + (x.booked || 0) * 8) + "%",
        status, bg: st[0], color: st[1], d: st[2] };
    });
    v.active = liveActive.concat(v.active).slice(0, 4);

    // KPI "active interventions"
    v.kpis = v.kpis.map((k) => k.label === "تدخلات نشطة" ? Object.assign({}, k, { value: String(parseInt(k.value, 10) + approved.length), sub: approved.length + " اعتمدتها عبر عون" }) : k);

    // A pilot district: real suggestions with a real "approve".
    const hoodName = s.hood, cityName = s.city;
    const pilot = cityName === "الرياض" && hoodName ? L.districts.find((d) => d.ar === hoodName) : null;
    if (pilot) {
      const mine = ivAll.filter((x) => x.district === pilot.key);
      const kinds = ["mobile_clinic", "evening_hours", "transport", "language", "challenge"];
      const LBL = { mobile_clinic: "يضيف ٩ مواعيد مجانية عند جامع الحي", evening_hours: "يضيف مواعيد ٨ و٩ بالليل لأسبوع", transport: "المشوار للموعد مجاني لسكان الحي",
        language: "رفيدة تتصل بالأوردو والهندية والبنغالية", challenge: "هدف جماعي يظهر في تطبيق السكان ولعبة حيّ عون" };
      const TITLE = { mobile_clinic: "عيادة متنقلة عند جامع الحي", evening_hours: "مواعيد مسائية", transport: "دعم المواصلات", language: "تواصل بلغات العمالة", challenge: "تحدي «حيّ صحي»" };
      const topBar = Object.entries(pilot.barriers).sort((p, q) => q[1] - p[1])[0];
      v.hoodRecs = kinds.map((k) => {
        const iv = mine.find((x) => x.kind === k && x.status === "approved") || mine.find((x) => x.kind === k);
        const done = !!(iv && iv.status === "approved"), st = IV_STYLE[k];
        return { title: TITLE[k], why: LBL[k] + (k === "mobile_clinic" && topBar ? ". أكثر سبب ذكره السكان لرفيدة: «" + topBar[0] + "»." : "."),
          impact: done ? (iv.slots ? "أُضيف " + iv.slots + " موعد للحجز" : "مفعّل الآن") : "يصل للتطبيق ورفيدة فور الاعتماد",
          d: st[2], bg: st[0], color: st[1], done, pending: !done,
          approve: () => (iv ? this.approveLive(iv.id) : this.proposeLive(pilot.key, k)) };
      });
      const plan = mine.find(iv => iv.status === "proposed" && iv.alternatives);
      if (plan) {
        v.hoodRecs = plan.alternatives.map(option => {
          const style = IV_STYLE[option.kind] || IV_STYLE.challenge;
          const unit = option.kind === "transport_program" ? " مشوار" : " موعد";
          return { title: option.title_ar, why: fmtN(option.seats) + unit + " · " + fmtN(option.cost_sar) + " ريال · " + fmtN(option.staff_shifts) + " وردية",
            impact: "الحجوزات المتوقعة " + fmtN(option.estimated_bookings), d: style[2], bg: style[0], color: style[1], done: false, pending: true,
            approve: () => this.approveLive(plan.id, option.kind) };
        });
      }
      const bars = Object.entries(pilot.barriers).sort((p, q) => q[1] - p[1]).slice(0, 4);
      v.livePanel = { show: true, title: "مباشر من تجربة عون في حي " + pilot.ar,
        stats: [["حجوزات", pilot.booked], ["نتائج أدخلها الأطباء", pilot.results], ["اكتشاف مبكر", pilot.early], ["إحالات", pilot.referrals],
          ["دقائق مشي في ممشى الحي", pilot.walk_minutes], ["جيران ساعدوهم في حيّ عون", pilot.helped]].map(([k, n]) => ({ k, n: fmtN(n) })),
        bars: bars.map(([k, n]) => ({ k, n: fmtN(n) })), hasBars: bars.length > 0,
        note: "أعداد مجمّعة للحي فقط، بدون أي اسم أو رقم أو تشخيص. تتحدث كل ٦ ثوانٍ." };
      const program = pilot.screening_program;
      if (program) {
        v.livePanel.stats = [["المتأخرون عن الفحص",program.overdue],["المواعيد المتاحة",program.available_slots],
          ["العجز في المواعيد",program.gap],["فحوص مكتملة",program.completed]].map(([k,n]) => ({k,n:fmtN(n)}));
        const study = pilot.campaign_impact;
        if (study?.status === "estimated") {
          v.livePanel.stats.push({ k:"تغيّر الإتمام مقارنة بالحي المرجعي (نقطة مئوية)", n:fmtN(study.change_percentage_points) });
        } else if (study) {
          v.livePanel.note = study.status === "observing" ? "قياس أثر الحملة مستمر حتى نهاية فترة المتابعة." :
            "لا تتوفر مقارنة صالحة لتقدير أثر الحملة حاليًا.";
        }
      }
    } else {
      v.livePanel = { show: false };
    }

    // The interventions table: approving a pilot district goes to the server.
    v.actionRows = (v.actionRows || []).map((r) => {
      const x = r.city === "الرياض" ? L.districts.find((d) => d.ar === r.name) : null;
      if (!x) return r;
      const mine = ivAll.filter((iv) => iv.district === x.key);
      const done = mine.some((iv) => iv.status === "approved"), first = mine.find((iv) => iv.status === "proposed");
      return Object.assign({}, r, { name: r.name + " · مباشر", done, pending: !done, approve: () => first && this.approveLive(first.id) });
    });
    return v;
  }

  /* «صوت الأحياء»: the reasons people gave on the calls, per district, and what fixed them. */
  insightsVals() {
    const I = this.state.ins;
    if (!I) return { loading: true, kpis: [], reasons: [], worked: [], cols: [], heat: [], heatCells: [], ncols: 1, cards: [], withReason: "—", note: "" };
    const n = (x) => (x === null || x === undefined ? "<5" : fmtN(x));
    const pct = (a, b) => (a && b ? Math.round(a * 100 / b) + "%" : "—");
    const c = I.city;
    const kpis = [["اتصال من رفيدة ورفيد", n(c.contacted)], ["ردّوا على المكالمة", pct(c.answered, c.contacted)],
      ["ذكروا سببًا", n(I.city_with_reason)], ["حجزوا", pct(c.booked, c.contacted)],
      ["نتائج وصلت من الأطباء", n(c.results)], ["طلبوا عدم الاتصال", n(c.opted_out)]].map(([k, v]) => ({ k, n: v }));
    const PAL = ["#1574AD", "#C98A1B", "#3E3E8F", "#3D6D94", "#B5523B", "#7A4E00", "#3BA6E0", "#8C6D3F", "#6A7883", "#A0446B"];
    const colorOf = {}; I.reasons.forEach((r, i) => { colorOf[r.code] = PAL[i % PAL.length]; });
    const maxR = Math.max(1, ...I.reasons.map((r) => r.n || 0));
    const reasons = I.reasons.slice(0, 8).map((r) => ({ ar: r.ar, n: n(r.n), w: Math.round((r.n || 2) * 100 / maxR) + "%", color: colorOf[r.code] }));
    const worked = I.worked.slice(0, 7).map((w) => ({ ar: w.ar, best: "الأنجح: " + w.best_ar + (w.solutions[1] ? " · ثم " + w.solutions[1].ar : ""), pct: w.best_pct + "%" }));
    const cols = I.reasons.slice(0, 7);
    const heat = I.districts.map((d) => {
      const tot = Object.values(d.barriers).reduce((a, x) => a + (x || 0), 0);
      return { ar: d.ar, cells: cols.map((col) => {
        const v = d.barriers[col.code];
        if (v === undefined || v === 0) return { t: "—", bg: "#F6F8F9", ink: "#99A4AC" };
        if (v === null) return { t: "<5", bg: "#F1F3F4", ink: "#7D8B96" };
        const p = tot ? v / tot : 0, a = Math.min(1, 0.12 + p * 2.2);
        return { t: Math.round(p * 100) + "%", bg: "rgba(21,116,173," + a.toFixed(2) + ")", ink: a > 0.5 ? "#FFFFFF" : "#0E2E45" };
      }) };
    });
    const RIDE = { car: "سيارة", metro: "مترو", car_wheelchair: "سيارة للكرسي المتحرك" };
    const L = I.labels || {};
    const cards = I.districts.map((d) => {
      const asks = [];
      const push = (obj, lbl, pre) => Object.entries(obj || {}).sort((a, b) => (b[1] || 0) - (a[1] || 0)).slice(0, 3)
        .forEach(([k, v]) => asks.push((pre || "") + (lbl[k] || k) + " · " + n(v)));
      push(d.prefs, L.prefs || {}); push(d.rides, RIDE, "مشوار "); push(Object.fromEntries(Object.entries(d.langs || {}).filter(([k]) => k !== "ar")), L.langs || {}, "لغة ");
      const sg = d.suggestion, busy = sg && sg.intervention_id && this.state.busy[sg.intervention_id];
      return { ar: d.ar, en: d.en,
        funnel: [["تواصلنا", n(d.contacted)], ["ردّوا", n(d.answered)], ["حجزوا", n(d.booked)], ["حُلّ عائقهم", n(d.solved)]].map(([k, v]) => ({ k, n: v })),
        top: d.top.slice(0, 3).map((t) => ({ ar: t.ar, pct: t.pct + "%", w: t.pct + "%", color: colorOf[t.code] || "#1574AD" })),
        asks: asks.slice(0, 6), hasAsks: asks.length > 0,
        hasSug: !!sg, sugTitle: sg ? sg.title_ar : "", sugWhy: sg ? "لأن أكثر سبب في الحي: «" + sg.because_ar + "». " + sg.detail_ar : "",
        sugPending: !!sg && sg.status !== "approved", sugDone: !!sg && sg.status === "approved", sugBtn: busy ? "جاري الاعتماد…" : "اعتماد",
        approve: () => sg && (sg.intervention_id ? this.approveLive(sg.intervention_id) : this.proposeLive(d.key, sg.kind)) };
    });
    const heatCells = [];
    heat.forEach((r) => { heatCells.push({ t: r.ar, bg: "transparent", ink: "#0E2E45", align: "right", weight: 700 });
      r.cells.forEach((c) => heatCells.push(Object.assign({ align: "center", weight: 600 }, c))); });
    return { loading: false, kpis, reasons, worked, cols, heat, heatCells, ncols: cols.length, cards, withReason: n(I.city_with_reason),
      note: "أعداد مجمّعة لكل حي من رموز ثابتة فقط، وأي خانة أقل من " + I.small_cell + " أشخاص تظهر «<5». آخر تحديث " + ago(I.updated_at) + "." };
  }

}

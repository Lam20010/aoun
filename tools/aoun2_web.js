
/*A2-JS*/
/* ===== عون 2.0 in the web demo: «رسائل عون» and «رتّبي موعدك», from the live server =====
   The demo phone gets its own invented person from the server (as the mobile app does), then shows what the
   follow-up agent delivered and lets the person arrange a visit with the behavioral and resource agents.
   Nothing is booked until the person confirms. */
;(function () {
  const P = Component.prototype;
  const KEY = 'aoun_web_patient';
  const store = { get() { try { return localStorage.getItem(KEY) || ''; } catch (e) { return ''; } }, set(v) { try { v ? localStorage.setItem(KEY, v) : localStorage.removeItem(KEY); } catch (e) {} } };
  let token = store.get(), pending = null;
  window.__aounP = token || null;
  const person = (self) => {
    if (token) return Promise.resolve(token);
    pending = pending || fetch('/patient/demo', { method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ gender: self.state.voice === 'm' ? 'm' : 'f', lang: ['ar', 'en', 'ur'].indexOf(self.state.lang) >= 0 ? self.state.lang : 'ar' }) })
      .then((r) => (r.ok ? r.json() : Promise.reject(r.status))).then((j) => { token = j.token; window.__aounP = token; store.set(token); return token; })
      .finally(() => { pending = null; });
    return pending;
  };
  const call = (self, path, opts, retried) => person(self).then((t) => fetch(path, Object.assign({}, opts, {
    headers: { 'content-type': 'application/json', authorization: 'Bearer ' + t } })))
    .then((r) => {
      if (r.status === 401 && !retried) { token = ''; store.set(''); return call(self, path, opts, true); }
      return r.json().catch(() => ({})).then((j) => { if (!r.ok) { const e = new Error(String(j.detail || r.status)); e.detail = j.detail; throw e; } return j; });
    });
  const riyadh = (iso, o) => new Date(iso).toLocaleString('ar-SA-u-nu-latn-ca-gregory', Object.assign({ timeZone: 'Asia/Riyadh' }, o));
  const day = (iso) => riyadh(iso, { weekday: 'long', day: 'numeric', month: 'long' });
  const hour = (iso) => riyadh(iso, { hour: 'numeric', minute: '2-digit' });
  const ICON = { bell: 'M6 16V11a6 6 0 0 1 12 0v5l2 2H4zM10 20a2 2 0 0 0 4 0', shield: 'M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z',
    cal: 'M4 6h16v14H4zM4 10h16M8 3v4M16 3v4', clock: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 7v5l3 2', check: 'M20 6L9 17l-5-5' };
  const BARRIERS = [['work_hours', 'وقت الدوام'], ['transport', 'ما عندي مشوار'], ['far', 'المركز بعيد'], ['fear', 'متوترة من الفحص'],
    ['no_need', 'ما أحس إني محتاجة'], ['other', 'شي ثاني'], ['none', 'بس أبي موعد']];

  P.a2Load = function () {
    if (this.a2Busy) return;
    this.a2Busy = true;
    Promise.all([call(this, '/v2/patient/journey'), call(this, '/v2/patient/inbox'), call(this, '/v2/patient/memory')])
      .then(([journey, box, saved]) => {
        const st = { a2J: journey, a2Box: box.messages };
        if (saved.saved && !this.state.a2Touched) st.a2P = { barrier: saved.barrier, evening: saved.evening, ride: saved.ride, step_free: saved.step_free, remember: true };
        this.setState(st);
      }).catch(() => {}).finally(() => { this.a2Busy = false; });
  };
  P.a2Open = function (tab, campaign) {
    this.setState({ a2: true, a2Tab: tab || 'inbox', a2Campaign: campaign || null, a2Note: '', prof: false, siri: false });
    this.a2Load();
  };
  P.a2Prefs = function () { return this.state.a2P || { barrier: 'none', evening: false, ride: false, step_free: false, remember: false }; };
  P.a2Set = function (patch) { this.setState({ a2P: Object.assign({}, this.a2Prefs(), patch), a2Offers: null, a2Support: '', a2Touched: true }); };
  P.a2Search = function () {
    if (this.state.a2Wait) return;
    this.setState({ a2Wait: 'search', a2Note: '' });
    call(this, '/v2/patient/options', { method: 'POST', body: JSON.stringify(this.a2Prefs()) })
      .then((r) => this.setState({ a2Offers: r.options, a2Support: r.next_action }))
      .catch((e) => this.setState({ a2Note: e.detail === 'screening_not_open' ? 'ما عندك إحالة فحص مفتوحة الآن.' : 'تعذّر البحث الآن. حاولي مرة ثانية.' }))
      .finally(() => this.setState({ a2Wait: '' }));
  };
  P.a2Confirm = function (o) {
    if (this.state.a2Wait) return;
    this.setState({ a2Wait: o.offer_id, a2Note: '' });
    call(this, '/v2/patient/confirm', { method: 'POST', body: JSON.stringify({ offer_id: o.offer_id, accepted: true }) })
      .then(() => { this.setState({ a2Offers: null, a2Tab: 'inbox', a2Done: o }); this.a2Load(); if (this.liveNote) this.liveNote('تم الحجز: ' + day(o.start) + ' ' + hour(o.start) + ' · ' + o.center); })
      .catch((e) => { const stale = e.detail === 'request_new_offer' || e.detail === 'slot_taken';
        this.setState({ a2Note: stale ? 'هالموعد ما عاد متاح. جبت لك مواعيد جديدة.' : 'تعذّر التأكيد. حاولي مرة ثانية.' }); if (stale) setTimeout(() => this.a2Search(), 50); })
      .finally(() => this.setState({ a2Wait: '' }));
  };
  P.a2Callback = function () {
    const J = this.state.a2J; if (!J || !J.case_id) return;
    call(this, '/v2/patient/referrals/' + encodeURIComponent(J.case_id) + '/callback', { method: 'POST', body: JSON.stringify({ confirmed: true }) })
      .then(() => { this.setState({ a2Asked: true }); this.a2Load(); }).catch(() => this.setState({ a2Note: 'تعذّر إرسال الطلب.' }));
  };

  P.a2Vals = function () {
    const s = this.state, J = s.a2J, box = s.a2Box || [], stage = J && J.stage;
    const canChoose = stage === 'invited' || stage === 'missed' || stage === 'due';
    // Load once the app is open, then keep it fresh while it is.
    if (s.stage === 'app' && !this.a2Timer) { this.a2Load(); this.a2Timer = setInterval(() => { if (this.state.stage === 'app') this.a2Load(); }, 8000); }
    const latest = box[0], camp = box.find((m) => m.kind === 'campaign_invitation' && m.campaign && m.campaign.active);
    const card = { show: false, inbox: () => this.a2Open('inbox'), dot: stage === 'invited' || stage === 'missed' };
    if (stage === 'missed') Object.assign(card, { show: true, kicker: 'رسالة من عون', title: 'فاتك موعدك، ولا يهمك', body: 'اختاري وقتًا ثانيًا، وما راح نعرض نفس الموعد.', cta: 'اختاري وقتًا ثانيًا', d: ICON.clock, ink: '#7A4E00', edge: '#F2B33D', open: () => this.a2Open('arrange') });
    else if (stage === 'invited' && camp) Object.assign(card, { show: true, kicker: 'من وزارة الصحة لحيّك', title: camp.campaign.title_ar, body: 'مواعيد مجانية لمدة ' + camp.campaign.days + ' أيام (' + camp.campaign.window + '). اختاري وقتك.', cta: 'اختاري وقتك', d: ICON.shield, ink: '#2F6F70', edge: '#5AA7A7', open: () => this.a2Open('arrange', camp.campaign_id) });
    else if (stage === 'invited' || stage === 'due') Object.assign(card, { show: true, kicker: 'رسالة من عون', title: 'فحصك المبكر مستحق', body: 'قولي لنا وش يصعّب عليك الفحص، ونقترح وقتًا يناسبك.', cta: 'رتّبي موعدك', d: ICON.bell, ink: '#2F6F70', edge: '#5AA7A7', open: () => this.a2Open('arrange') });
    else if (stage === 'booked' && J.current) Object.assign(card, { show: true, kicker: 'موعدك محجوز', title: day(J.current.start) + ' · ' + hour(J.current.start), body: J.current.center + ' · نذكّرك قبله بيوم.', cta: 'رسائل عون', d: ICON.check, ink: '#2F6F70', edge: '#D5EFE8', open: () => this.a2Open('inbox') });
    else if (stage === 'completed') Object.assign(card, { show: true, kicker: 'فحصك مكتمل', title: 'أكدت العيادة فحصك', body: 'شكرًا لك. النتيجة تصلك من طبيبك.', cta: 'رسائل عون', d: ICON.check, ink: '#2F6F70', edge: '#D5EFE8', open: () => this.a2Open('inbox') });
    if (!s.a2) return { show: false, card };

    const STATUS = { invited: ['وصلتك دعوة للفحص المبكر', 'اختاري وقتًا يناسبك من «رتّبي موعدك».', '#E1F2EE'], due: ['فحصك المبكر مستحق', 'اختاري وقتًا يناسبك.', '#E1F2EE'],
      booked: ['موعدك محجوز', J && J.current ? day(J.current.start) + ' ' + hour(J.current.start) + ' · ' + J.current.center : '', '#E1F2EE'],
      missed: ['فاتك الموعد', J && J.last ? 'كان ' + day(J.last.start) + ' ' + hour(J.last.start) + '. اختاري وقتًا ثانيًا.' : '', '#FFF6E0'],
      completed: ['فحصك مكتمل', 'أكدته العيادة وأُغلقت الإحالة.', '#E1F2EE'] };
    const stt = stage && STATUS[stage];
    const msgs = box.map((m) => {
      const v = m.visit; let title = '', body = '', d = ICON.bell, chip = '#E1F2EE', ink = '#2F6F70', cta = '', go = null;
      if (m.kind === 'screening_invitation') { title = 'دعوة للفحص المبكر'; body = 'من وزارة الصحة عبر صحتي: فحصك مستحق ومجاني. قولي لنا وش يناسبك ونرتب لك.'; if (canChoose) { cta = 'رتّبي موعدك'; go = () => this.setState({ a2Tab: 'arrange' }); } }
      else if (m.kind === 'campaign_invitation' && m.campaign) { d = ICON.shield; title = m.campaign.title_ar;
        body = 'اعتمدت وزارة الصحة مواعيد إضافية في حيّك لمدة ' + m.campaign.days + ' أيام (' + m.campaign.window + ').' + (m.campaign.active ? '' : ' انتهت الحملة.');
        if (m.campaign.active && canChoose) { cta = 'اختاري وقتك'; go = () => this.setState({ a2Tab: 'arrange', a2Campaign: m.campaign_id }); } }
      else if (m.kind === 'appointment_reminder' && v) { d = ICON.cal; title = 'تذكير بموعدك'; body = day(v.start) + ' ' + hour(v.start) + ' · ' + v.center; }
      else if (m.kind === 'rebooking_invitation') { d = ICON.clock; chip = '#FFF6E0'; ink = '#7A4E00'; title = 'فاتك موعدك';
        body = v ? 'كان ' + day(v.start) + ' ' + hour(v.start) + '. ولا يهمك، نرتب لك وقت ثاني.' : 'نرتب لك وقت ثاني.';
        if (stage === 'missed' || stage === 'due') { cta = 'اختاري وقتًا ثانيًا'; go = () => this.setState({ a2Tab: 'arrange' }); } }
      return { title, body, d, chip, ink, cta, hasCta: !!go, go: go || (() => {}), when: riyadh(m.delivered_at, { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }) };
    });
    const p = this.a2Prefs(), wait = s.a2Wait;
    const TOG = [['evening', 'بعد الدوام', 'من ٤ العصر'], ['ride', 'أحتاج توصيل', 'التوصيل مجاني للموعد'], ['step_free', 'مدخل بدون درج', ''], ['remember', 'احفظي تفضيلاتي', 'تقدرين تمسحينها من الإعدادات']];
    const offers = (s.a2Offers || []).map((o, i) => ({ best: i === 0, edge: i === 0 ? '#5AA7A7' : '#E1EAE8', day: day(o.start), time: hour(o.start), place: o.center,
      tags: [o.travel_minutes + ' دقيقة تقريبًا', o.ride ? 'التوصيل مشمول' : '', o.step_free ? 'بدون درج' : '', 'مجاني · صحتي'].filter(Boolean).join(' · '),
      label: wait === o.offer_id ? 'جاري التأكيد…' : 'أأكّد هالموعد', confirm: () => this.a2Confirm(o) }));
    const sup = s.a2Support === 'offer_nurse_callback' || (s.a2Offers && !s.a2Offers.length)
      ? { title: s.a2Offers && !s.a2Offers.length ? 'ما لقينا موعد بهالتفضيلات' : 'تبين ممرضة تكلمك قبل الموعد؟',
          body: s.a2Offers && !s.a2Offers.length ? 'جرّبي تطفين أحد الخيارات، أو اطلبي اتصال من فريق الرعاية.' : 'تشرح لك الفحص وتجاوب على أسئلتك، بدون أي التزام.',
          canAsk: !s.a2Asked && !(J && J.callback_at), asked: !!(s.a2Asked || (J && J.callback_at)), ask: () => this.a2Callback() }
      : s.a2Support === 'offer_screening_information'
      ? { title: 'ليش الفحص وأنا ما أحس بشي؟', body: 'الفحص المبكر يكشف المشكلة قبل ما تظهر أعراضها، ووقتها علاجها أسهل. وهو مجاني في المركز الصحي.', canAsk: false, asked: false, ask: () => {} } : null;
    return {
      show: true, card, title: s.a2Tab === 'arrange' ? 'رتّبي موعدك' : 'رسائل عون', close: () => this.setState({ a2: false }),
      tabs: [['inbox', 'رسائل عون'], ['arrange', 'رتّبي موعدك']].map(([k, label]) => ({ label, bg: s.a2Tab === k ? '#2F6F70' : 'transparent', ink: s.a2Tab === k ? '#FFFFFF' : '#2F6F70', pick: () => this.setState({ a2Tab: k }) })),
      hasStatus: !!stt, status: stt ? { title: stt[0], body: stt[1], bg: stt[2] } : {}, note: s.a2Note, hasNote: !!s.a2Note,
      isInbox: s.a2Tab !== 'arrange', isArrange: s.a2Tab === 'arrange', msgs, noMsgs: !!J && !box.length,
      canArrange: canChoose, barriers: BARRIERS.map(([k, label]) => { const on = p.barrier === k;
        return { label, on: on ? 'true' : 'false', bg: on ? '#2F6F70' : '#FFFFFF', ink: on ? '#FFFFFF' : '#0F2E30', edge: on ? '#2F6F70' : '#D5E2DF',
          pick: () => this.a2Set({ barrier: k, evening: k === 'work_hours' ? true : p.evening, ride: k === 'transport' ? true : p.ride }) }; }),
      toggles: TOG.map(([k, label, hint]) => ({ label, hint, on: p[k] ? 'true' : 'false', track: p[k] ? '#2F6F70' : '#C7DAD7', side: p[k] ? 'left' : 'right', flip: () => this.a2Set({ [k]: !p[k] }) })),
      search: () => this.a2Search(), searchLabel: wait === 'search' ? 'جاري البحث…' : 'اعرضي المواعيد المناسبة',
      hasOffers: !!s.a2Offers && s.a2Offers.length > 0, offersTitle: '٣. اختاري وقتك وأكّديه', offers,
      hasSupport: !!sup, support: sup || {},
    };
  };

  const R = P.renderVals;
  const WEEK = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
  P.renderVals = function () {
    const v = R.call(this); v.a2 = this.a2Vals();
    // A real booking made through the agents replaces the scripted visit on the home card.
    const J = this.state.a2J, cur = J && J.current;
    if (cur && v.home && v.home.rows) {
      const idx = WEEK[new Date(cur.start).toLocaleDateString('en-US', { timeZone: 'Asia/Riyadh', weekday: 'short' })];
      v.home = Object.assign({}, v.home, {
        status: '✓ موعد مؤكد · محجوز في صحتي', when: day(cur.start) + ' · ' + hour(cur.start),
        rows: [{ t: 'فحص السكر التراكمي', d: 'M5 4h14v16H5zM9 9h6M9 13h6', ink: '#173F42', w: 500 },
          { t: cur.center + (cur.kind === 'mobile_clinic' ? ' · عيادة متنقلة' : ''), d: 'M12 21s-7-6-7-11a7 7 0 0 1 14 0c0 5-7 11-7 11z', ink: '#173F42', w: 500 },
          { t: cur.ride ? 'التوصيل محجوز للموعد' : 'بدون توصيل', d: 'M4 16v-4l2-5h12l2 5v4zM7 16v2M17 16v2', ink: '#2F6F70', w: 700 }],
        days: (v.home.days || []).map((d, i) => Object.assign({}, d, { bg: i === idx ? '#173F42' : 'transparent', ink: i === idx ? '#FFFFFF' : '#3A5658', dot: i === idx ? '#96D7C6' : '#DDE9E6' })),
        openPlan: () => this.a2Open('inbox'),
      });
    }
    return v;
  };
  const cwu = P.componentWillUnmount;
  P.componentWillUnmount = function () { clearInterval(this.a2Timer); if (cwu) cwu.call(this); };
})();
/*/A2-JS*/

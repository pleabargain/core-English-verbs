// Verb Trainer — Irregular Verbs Explorer
// Study, practise and review English verb forms across 12 tenses.
// The scoring helpers (spelling distance, Leitner boxes, random picks) run in
// engine.wasm, compiled from the Blood source in the blood/ folder.
(function () {
    'use strict';

    const TENSES = [
        'Present Simple', 'Present Continuous', 'Present Perfect', 'Present Perfect Continuous',
        'Simple Past', 'Past Continuous', 'Past Perfect', 'Past Perfect Continuous',
        'Simple Future', 'Future Continuous', 'Future Perfect', 'Future Perfect Continuous'
    ];
    const PRONOUNS = new Set(['I', 'He', 'She', 'It', 'We', 'You', 'They']);
    const DAY_MS = 86400000;
    const STORE_FONT = 'ive.fontScale';
    const STORE_PROGRESS = 'ive.progress.v1';
    const STORE_VERB = 'ive.lastVerb';
    const FONT_MIN = 0.9;
    const FONT_MAX = 2.0;
    const FONT_STEP = 0.1;

    // ---------- Small DOM helpers ----------
    const $ = (id) => document.getElementById(id);

    function el(tag, attrs, children) {
        const node = document.createElement(tag);
        if (attrs) {
            for (const key of Object.keys(attrs)) {
                const value = attrs[key];
                if (value === null || value === undefined || value === false) continue;
                if (key === 'class') node.className = value;
                else if (key === 'text') node.textContent = value;
                else if (key === 'html') node.innerHTML = value;
                else if (key.startsWith('on') && typeof value === 'function') node.addEventListener(key.slice(2), value);
                else if (key === 'disabled' || key === 'hidden' || key === 'selected') node[key] = Boolean(value);
                else node.setAttribute(key, String(value));
            }
        }
        if (children) {
            for (const child of Array.isArray(children) ? children : [children]) {
                if (child === null || child === undefined || child === false) continue;
                node.appendChild(typeof child === 'string' ? document.createTextNode(child) : child);
            }
        }
        return node;
    }

    // ---------- Verb data ----------
    const rawVerbs = Array.isArray(window.VERBS) ? window.VERBS : [];
    const seenVerbs = new Set();
    const verbs = [];
    for (const v of rawVerbs) {
        if (!v || !v.verb || seenVerbs.has(v.verb)) continue;
        if (!Array.isArray(v.answer) || v.answer.length < 12) continue;
        seenVerbs.add(v.verb);
        verbs.push(v);
    }
    verbs.sort((a, b) => a.verb.localeCompare(b.verb));
    const verbByName = new Map(verbs.map((v) => [v.verb, v]));

    function categoryKey(verbObj) {
        const cat = String(verbObj.category || '').toLowerCase();
        if (cat.includes('irregular')) return 'irregular';
        if (cat.includes('phrasal')) return 'phrasal';
        return 'regular';
    }

    // ---------- WASM engine (Blood) ----------
    let engine = null;
    let rngSeed = BigInt(Date.now()) ^ 0x9e3779b97f4a7c15n;

    async function loadEngine() {
        const statusEl = $('engineStatus');
        try {
            if (typeof WebAssembly === 'undefined') throw new Error('WebAssembly not supported');
            const response = await fetch('engine.wasm');
            if (!response.ok) throw new Error('engine.wasm HTTP ' + response.status);
            const bytes = await response.arrayBuffer();
            const result = await WebAssembly.instantiate(bytes, {});
            engine = result.instance.exports;
            if (typeof engine.__wasm_call_ctors === 'function') engine.__wasm_call_ctors();
            const version = Number(engine.engine_version());
            statusEl.textContent = 'Blood WASM engine: active (v' + version + ')';
            document.documentElement.dataset.engine = 'wasm';
        } catch (err) {
            engine = null;
            statusEl.textContent = 'Blood WASM engine: JavaScript fallback';
            document.documentElement.dataset.engine = 'js';
        }
    }

    const encoder = new TextEncoder();

    function withBytes(a, b, fn) {
        const A = encoder.encode(a);
        const B = encoder.encode(b);
        const pa = engine.blood_alloc(A.length, 1) >>> 0;
        const pb = engine.blood_alloc(B.length, 1) >>> 0;
        try {
            const mem = new Uint8Array(engine.memory.buffer);
            mem.set(A, pa);
            mem.set(B, pb);
            return fn(pa, A.length, pb, B.length);
        } finally {
            engine.blood_free(pa, A.length);
            engine.blood_free(pb, B.length);
        }
    }

    function jsLevenshtein(a, b) {
        const m = a.length;
        const n = b.length;
        if (m === 0) return n;
        if (n === 0) return m;
        let prev = new Array(n + 1);
        for (let j = 0; j <= n; j++) prev[j] = j;
        for (let i = 1; i <= m; i++) {
            const cur = [i];
            for (let j = 1; j <= n; j++) {
                const cost = a.charCodeAt(i - 1) === b.charCodeAt(j - 1) ? 0 : 1;
                cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost);
            }
            prev = cur;
        }
        return prev[n];
    }

    function editDistance(a, b) {
        if (engine) {
            return Number(withBytes(a, b, (pa, la, pb, lb) => engine.edit_distance(pa, la, pb, lb)));
        }
        return jsLevenshtein(a, b);
    }

    function similarity(a, b) {
        if (engine) {
            return Number(withBytes(a, b, (pa, la, pb, lb) => engine.similarity(pa, la, pb, lb)));
        }
        const longest = Math.max(a.length, b.length);
        if (longest === 0) return 100;
        const d = jsLevenshtein(a, b);
        return d >= longest ? 0 : Math.round(((longest - d) * 100) / longest);
    }

    function nextBox(box, correct) {
        if (engine) return Number(engine.next_box(BigInt(box), BigInt(correct ? 1 : 0)));
        return correct ? Math.min(box + 1, 6) : 0;
    }

    function reviewInterval(box) {
        if (engine) return Number(engine.review_interval(BigInt(box)));
        return [0, 1, 2, 4, 7, 15][box] ?? 30;
    }

    function randInt(n) {
        if (!Number.isFinite(n) || n <= 1) return 0;
        if (engine) {
            rngSeed = BigInt.asUintN(64, rngSeed + 1n);
            return Number(engine.random_index(rngSeed, BigInt(n)));
        }
        return Math.floor(Math.random() * n);
    }

    function shuffle(list) {
        const arr = list.slice();
        for (let i = arr.length - 1; i > 0; i--) {
            const j = randInt(i + 1);
            const tmp = arr[i];
            arr[i] = arr[j];
            arr[j] = tmp;
        }
        return arr;
    }

    // ---------- Answer parsing and checking ----------
    function parseCell(cell) {
        const parts = String(cell || '').split('|').map((s) => s.trim()).filter(Boolean);
        const out = [];
        for (const part of parts) {
            const sp = part.indexOf(' ');
            if (sp > 0) {
                const first = part.slice(0, sp);
                const rest = part.slice(sp + 1).trim();
                if (first.includes('/') || PRONOUNS.has(first)) {
                    out.push({ subject: first, form: rest });
                    continue;
                }
            }
            out.push({ subject: '', form: part });
        }
        return out;
    }

    function stripParens(s) {
        return s.replace(/\s*\([^)]*\)/g, ' ').replace(/\s+/g, ' ').trim();
    }

    function expandForms(form) {
        const bases = [form];
        const noParens = stripParens(form);
        if (noParens && noParens.toLowerCase() !== form.toLowerCase()) bases.push(noParens);
        const out = new Set();
        for (const base of bases) {
            out.add(base);
            const tokens = base.split(' ');
            if (tokens.some((t) => t.includes('/'))) {
                let combos = [''];
                for (const tok of tokens) {
                    const alts = tok.split('/');
                    const next = [];
                    for (const prefix of combos) {
                        for (const alt of alts) next.push((prefix ? prefix + ' ' : '') + alt);
                    }
                    combos = next.slice(0, 8);
                }
                combos.forEach((c) => out.add(c));
            }
        }
        return Array.from(out);
    }

    function normalize(s) {
        return String(s)
            .toLowerCase()
            .normalize('NFKC')
            .replace(/[\u2018\u2019]/g, "'")
            .replace(/[.,!?;:]/g, ' ')
            .replace(/\s+/g, ' ')
            .trim();
    }

    function checkTypedAnswer(user, item) {
        const u = normalize(user);
        const normalizedAlts = item.accepted.map((alt) => ({ alt, norm: normalize(alt) }));
        let best = 0;
        for (const cand of normalizedAlts) {
            if (cand.norm === u) return { result: 'correct', best: 100, matched: cand.alt };
            const sim = similarity(u, cand.norm);
            if (sim > best) best = sim;
        }
        if (u.length > 0) {
            for (const cand of normalizedAlts) {
                const d = editDistance(u, cand.norm);
                const len = Math.max(u.length, cand.norm.length);
                if (d <= 1 && len >= 5) return { result: 'close', best: Math.max(best, similarity(u, cand.norm)), matched: cand.alt };
            }
        }
        return { result: 'wrong', best, matched: '' };
    }

    // ---------- Item bank ----------
    const ITEMS = [];
    const itemsByVerb = new Map();
    for (const v of verbs) {
        const list = [];
        for (let t = 0; t < 12; t++) {
            for (const f of parseCell(v.answer[t])) {
                const item = {
                    verb: v.verb,
                    verbObj: v,
                    tense: t,
                    tenseName: TENSES[t],
                    subject: f.subject,
                    form: f.form,
                    accepted: expandForms(f.form),
                    key: v.verb + '|' + t + '|' + f.form
                };
                ITEMS.push(item);
                list.push(item);
            }
        }
        itemsByVerb.set(v.verb, list);
    }

    function makeOptions(item) {
        const correct = item.form;
        const seen = new Set([normalize(correct)]);
        const pool = [];
        for (let t = 0; t < 12; t++) {
            if (t === item.tense) continue;
            for (const f of parseCell(item.verbObj.answer[t])) {
                const key = normalize(f.form);
                if (!seen.has(key)) {
                    seen.add(key);
                    pool.push(f.form);
                }
            }
        }
        const opts = [correct];
        for (const cand of shuffle(pool)) {
            if (opts.length >= 4) break;
            opts.push(cand);
        }
        let guard = 0;
        while (opts.length < 4 && guard++ < 60) {
            const other = verbs[randInt(verbs.length)];
            if (other.verb === item.verb) continue;
            const parts = parseCell(other.answer[item.tense]);
            if (!parts.length) continue;
            const cand = parts[0].form;
            const key = normalize(cand);
            if (seen.has(key)) continue;
            seen.add(key);
            opts.push(cand);
        }
        return shuffle(opts);
    }

    // ---------- Progress storage ----------
    function loadProgress() {
        try {
            const raw = JSON.parse(localStorage.getItem(STORE_PROGRESS) || '{}');
            return raw && typeof raw === 'object' ? raw : {};
        } catch (e) {
            return {};
        }
    }

    let progress = loadProgress();

    function saveProgress() {
        try {
            localStorage.setItem(STORE_PROGRESS, JSON.stringify(progress));
        } catch (e) {
            // Storage can be full or blocked; keep working in memory.
        }
    }

    function recordAnswer(item, correct) {
        const entry = progress[item.verb] || { box: 0, right: 0, wrong: 0, lastSeen: 0 };
        entry.box = nextBox(entry.box, correct);
        if (correct) entry.right += 1;
        else entry.wrong += 1;
        entry.lastSeen = Date.now();
        progress[item.verb] = entry;
        saveProgress();
    }

    function dueAt(entry) {
        return entry.lastSeen + reviewInterval(entry.box) * DAY_MS;
    }

    function isDue(entry) {
        return dueAt(entry) <= Date.now();
    }

    function weakness(verbName) {
        const entry = progress[verbName];
        if (!entry) return 0;
        return entry.box * 1e12 + (entry.wrong - entry.right) * 1e6 + entry.lastSeen;
    }

    function weakVerbNames(limit) {
        return Object.keys(progress)
            .filter((name) => verbByName.has(name))
            .sort((a, b) => weakness(a) - weakness(b))
            .slice(0, limit || 12);
    }

    // ---------- Font size controls ----------
    let fontScale = readFontScale();

    function readFontScale() {
        try {
            const s = parseFloat(localStorage.getItem(STORE_FONT));
            if (Number.isFinite(s)) return clampScale(s);
        } catch (e) {}
        return 1;
    }

    function clampScale(scale) {
        return Math.round(Math.min(FONT_MAX, Math.max(FONT_MIN, scale)) * 100) / 100;
    }

    function applyFontScale(scale, persist) {
        fontScale = clampScale(scale);
        document.documentElement.style.setProperty('--font-scale', String(fontScale));
        const label = Math.round(fontScale * 100) + '%';
        $('fontValue').textContent = label;
        $('fontDown').disabled = fontScale <= FONT_MIN + 0.001;
        $('fontUp').disabled = fontScale >= FONT_MAX - 0.001;
        $('fontReset').setAttribute('aria-label', 'Reset text size (now ' + label + ')');
        if (persist) {
            try {
                localStorage.setItem(STORE_FONT, String(fontScale));
            } catch (e) {}
        }
    }

    // ---------- Study tab ----------
    let currentVerbName = null;

    function populateVerbSelect() {
        const select = $('verbSelect');
        const category = $('categoryFilter').value;
        const previous = select.value || currentVerbName;
        select.textContent = '';
        const list = verbs.filter((v) => category === 'all' || categoryKey(v) === category);
        for (const v of list) {
            select.appendChild(el('option', { value: v.verb, text: v.verb }));
        }
        if (previous && list.some((v) => v.verb === previous)) {
            select.value = previous;
        } else if (list.length) {
            select.selectedIndex = 0;
        }
        const chosen = select.value;
        if (chosen) showVerb(chosen, false);
    }

    function showVerb(name, save) {
        const v = verbByName.get(name);
        if (!v) return;
        currentVerbName = name;
        $('verbSelect').value = name;
        $('currentVerbName').textContent = name;
        if (save !== false) {
            try {
                localStorage.setItem(STORE_VERB, name);
            } catch (e) {}
        }

        const meta = $('verbMeta');
        meta.textContent = '';
        if (v.topic) meta.appendChild(el('span', { class: 'badge topic', text: v.topic }));
        meta.appendChild(el('span', { class: 'badge', text: categoryKey(v) }));
        const entry = progress[name];
        if (entry) {
            meta.appendChild(el('span', { class: 'badge', text: 'Box ' + entry.box + '/6' }));
        }

        const grid = $('tenseTable');
        grid.textContent = '';
        for (let i = 0; i < 12; i++) {
            grid.appendChild(el('div', { class: 'tense-cell' }, [
                el('div', { class: 'tense-label', text: TENSES[i] }),
                el('div', { class: 'tense-form', text: v.answer[i] || '—' })
            ]));
        }

        const extra = $('extraInfo');
        extra.textContent = '';
        extra.appendChild(el('div', { class: 'extra-block' }, [
            el('h3', { text: 'Synonyms' }),
            el('div', { class: 'chips' }, (v.synonyms || []).map((s) => el('span', { class: 'chip', text: s })))
        ]));
        extra.appendChild(el('div', { class: 'extra-block' }, [
            el('h3', { text: 'Antonyms' }),
            el('div', { class: 'chips' }, (v.antonyms || []).map((s) => el('span', { class: 'chip', text: s })))
        ]));
        extra.appendChild(el('div', { class: 'extra-block' }, [
            el('h3', { text: 'Example questions' }),
            el('ul', { class: 'question-list' }, (v.questions || []).map((q) => el('li', { text: q })))
        ]));
    }

    // ---------- Practice tab ----------
    let session = null;
    let answered = false;

    function fillTenseSelect() {
        const select = $('quizTense');
        for (let i = 0; i < 12; i++) {
            select.appendChild(el('option', { value: String(i), text: TENSES[i] }));
        }
    }

    function pickItems(pool, count) {
        const shuffled = shuffle(pool);
        const chosen = [];
        const chosenSet = new Set();
        const usedVerbs = new Set();
        for (const item of shuffled) {
            if (chosen.length >= count) break;
            if (usedVerbs.has(item.verb)) continue;
            usedVerbs.add(item.verb);
            chosen.push(item);
            chosenSet.add(item.key);
        }
        for (const item of shuffled) {
            if (chosen.length >= count) break;
            if (chosenSet.has(item.key)) continue;
            chosen.push(item);
            chosenSet.add(item.key);
        }
        return chosen;
    }

    function startSession(options) {
        const opts = options || {};
        const mode = opts.mode || $('quizMode').value;
        const scope = opts.scope || $('quizScope').value;
        const tenseValue = opts.tense !== undefined ? String(opts.tense) : $('quizTense').value;
        const count = Number(opts.count || $('quizCount').value) || 10;

        let pool;
        if (opts.items) {
            pool = opts.items.slice();
        } else if (scope === 'current' && currentVerbName && itemsByVerb.has(currentVerbName)) {
            pool = itemsByVerb.get(currentVerbName).slice();
        } else if (scope === 'weak') {
            const names = weakVerbNames(10);
            pool = [];
            for (const name of names) pool.push.apply(pool, itemsByVerb.get(name) || []);
            if (!pool.length) pool = ITEMS.slice();
        } else {
            pool = ITEMS.slice();
        }
        if (tenseValue !== 'all') {
            const t = Number(tenseValue);
            pool = pool.filter((item) => item.tense === t);
        }
        if (!pool.length) {
            alert('No questions match these settings. Try another tense or scope.');
            return;
        }

        const items = pickItems(pool, Math.min(count, pool.length));
        session = { items, index: 0, answers: [], mode };
        $('quizSummary').hidden = true;
        $('quizCard').hidden = false;
        renderQuestion();
    }

    function renderQuestion() {
        const item = session.items[session.index];
        answered = false;
        const correctSoFar = session.answers.filter((a) => a.correct).length;
        $('quizProgress').textContent = 'Question ' + (session.index + 1) + ' of ' + session.items.length;
        $('quizScore').textContent = correctSoFar + ' correct';
        $('quizVerbLine').textContent = item.verb + ' — ' + item.tenseName;
        $('quizSubject').textContent = item.subject ? 'Subject: ' + item.subject : 'Complete the sentence:';
        const sentence = $('quizSentence');
        sentence.textContent = '';
        if (item.subject) sentence.appendChild(document.createTextNode(item.subject + ' '));
        sentence.appendChild(el('span', { class: 'blank', text: '______' }));
        sentence.appendChild(document.createTextNode(' (' + item.verb + ')'));

        const feedback = $('feedback');
        feedback.hidden = true;
        feedback.className = 'feedback';
        feedback.textContent = '';

        const nextBtn = $('nextBtn');
        nextBtn.hidden = true;
        const revealBtn = $('revealBtn');
        revealBtn.hidden = false;
        revealBtn.disabled = false;

        const typeArea = $('typeArea');
        const choiceArea = $('choiceArea');
        const input = $('answerInput');

        if (session.mode === 'choice') {
            typeArea.hidden = true;
            choiceArea.hidden = false;
            choiceArea.textContent = '';
            const options = makeOptions(item);
            for (const option of options) {
                choiceArea.appendChild(el('button', {
                    type: 'button',
                    class: 'choice-btn',
                    text: option,
                    onclick: () => answerChoice(option)
                }));
            }
            $('checkBtn').hidden = true;
        } else {
            typeArea.hidden = false;
            choiceArea.hidden = true;
            $('checkBtn').hidden = false;
            input.value = '';
            input.disabled = false;
            input.focus();
        }
    }

    function answerChoice(option) {
        if (answered) return;
        const item = session.items[session.index];
        const result = normalize(option) === normalize(item.form) ? 'correct' : 'wrong';
        finishAnswer(item, option, result, 100);
    }

    function submitTyped() {
        if (answered) return;
        const input = $('answerInput');
        const user = input.value;
        if (!normalize(user)) {
            input.focus();
            return;
        }
        const item = session.items[session.index];
        const check = checkTypedAnswer(user, item);
        finishAnswer(item, user, check.result, check.best);
    }

    function revealAnswer() {
        if (answered) return;
        const item = session.items[session.index];
        finishAnswer(item, '(not answered)', 'wrong', 0, true);
    }

    function finishAnswer(item, given, result, similarityPercent, revealed) {
        answered = true;
        const correct = result === 'correct' || result === 'close';
        recordAnswer(item, correct);
        session.answers.push({ item, given, result, correct });

        const correctSoFar = session.answers.filter((a) => a.correct).length;
        $('quizScore').textContent = correctSoFar + ' correct';

        const feedback = $('feedback');
        feedback.className = 'feedback ' + result;
        feedback.hidden = false;
        feedback.textContent = '';

        let title;
        if (result === 'correct') title = 'Correct!';
        else if (result === 'close') title = 'Almost right — watch the spelling.';
        else title = revealed ? 'Answer shown.' : 'Not quite.';
        feedback.appendChild(el('strong', { text: title }));

        if (result !== 'correct') {
            feedback.appendChild(el('div', { class: 'answer-line' },
                'Correct answer: ' + item.form + ' · ' + item.subject));
        } else if (result === 'close') {
            feedback.appendChild(el('div', { class: 'answer-line' }, 'Spelling: ' + item.form));
        }

        if (result === 'wrong' && !revealed && typeof similarityPercent === 'number' && Number.isFinite(similarityPercent)) {
            feedback.appendChild(el('div', { class: 'answer-line' }, 'You wrote: ' + given + ' (similarity ' + similarityPercent + '%)'));
        }

        const questions = item.verbObj.questions || [];
        if (questions.length) {
            const example = questions[randInt(questions.length)];
            feedback.appendChild(el('p', { class: 'example', text: 'Example: ' + example }));
        }

        const input = $('answerInput');
        const checkBtn = $('checkBtn');
        if (session.mode !== 'choice') {
            input.disabled = true;
            checkBtn.disabled = true;
        } else {
            const itemOptions = item;
            const buttons = $('choiceArea').querySelectorAll('.choice-btn');
            buttons.forEach((btn) => {
                btn.disabled = true;
                if (normalize(btn.textContent) === normalize(itemOptions.form)) btn.classList.add('correct');
                else if (normalize(btn.textContent) === normalize(given) && result !== 'correct') btn.classList.add('wrong');
            });
        }

        $('revealBtn').hidden = true;
        const nextBtn = $('nextBtn');
        nextBtn.hidden = false;
        nextBtn.textContent = session.index === session.items.length - 1 ? 'See results' : 'Next';
        nextBtn.focus();
    }

    function nextQuestion() {
        if (!session) return;
        $('checkBtn').disabled = false;
        if (session.index < session.items.length - 1) {
            session.index += 1;
            renderQuestion();
        } else {
            renderSummary();
        }
    }

    function renderSummary() {
        const answers = session.answers;
        const total = answers.length;
        const correct = answers.filter((a) => a.correct).length;
        const missed = answers.filter((a) => !a.correct);
        const pct = total ? Math.round((correct * 100) / total) : 0;

        $('quizCard').hidden = true;
        const box = $('quizSummary');
        box.hidden = false;
        box.textContent = '';
        box.appendChild(el('h2', { text: 'Session complete' }));
        box.appendChild(el('div', { class: 'summary-score', text: correct + ' / ' + total }));
        box.appendChild(el('p', { class: 'muted', text: 'Accuracy: ' + pct + '%' + (pct >= 80 ? ' — great work!' : ' — keep practising.') }));

        if (missed.length) {
            box.appendChild(el('h3', { text: 'Review these' }));
            const list = el('ul', { class: 'missed-list' });
            for (const a of missed) {
                list.appendChild(el('li', null, [
                    el('div', { text: a.item.verb + ' — ' + a.item.tenseName + ' (' + a.item.subject + ')' }),
                    el('div', { class: 'your', text: 'You: ' + a.given }),
                    el('div', { class: 'right', text: 'Answer: ' + a.item.form })
                ]));
            }
            box.appendChild(list);
        } else {
            box.appendChild(el('p', { text: 'No mistakes in this session.' }));
        }

        const row = el('div', { class: 'row' });
        if (missed.length) {
            row.appendChild(el('button', {
                type: 'button',
                class: 'btn primary',
                text: 'Practice missed (' + missed.length + ')',
                onclick: () => startSession({ items: missed.map((a) => a.item), scope: $('quizScope').value })
            }));
        }
        row.appendChild(el('button', {
            type: 'button',
            class: 'btn',
            text: 'New session',
            onclick: () => startSession()
        }));
        box.appendChild(row);
        box.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }

    // ---------- Progress tab ----------
    function renderProgress() {
        const names = Object.keys(progress).filter((n) => verbByName.has(n));
        let right = 0;
        let wrong = 0;
        let mastered = 0;
        let due = 0;
        for (const name of names) {
            const entry = progress[name];
            right += entry.right || 0;
            wrong += entry.wrong || 0;
            if (entry.box >= 4) mastered += 1;
            if (isDue(entry)) due += 1;
        }
        const total = right + wrong;
        const accuracy = total ? Math.round((right * 100) / total) + '%' : '—';

        const stats = [
            { label: 'Verbs practiced', value: names.length + ' / ' + verbs.length },
            { label: 'Answers', value: String(total) },
            { label: 'Accuracy', value: accuracy },
            { label: 'Mastered (box 4+)', value: String(mastered) },
            { label: 'Due now', value: String(due) }
        ];
        const grid = $('statsGrid');
        grid.textContent = '';
        for (const stat of stats) {
            grid.appendChild(el('div', { class: 'stat-card' }, [
                el('div', { class: 'stat-value', text: stat.value }),
                el('div', { class: 'stat-label', text: stat.label })
            ]));
        }

        const weak = weakVerbNames(12);
        const list = $('weakList');
        list.textContent = '';
        $('weakIntro').hidden = weak.length > 0;
        $('reviewWeak').disabled = weak.length === 0;
        for (const name of weak) {
            const entry = progress[name];
            const pips = el('div', { class: 'box-meter', 'aria-hidden': 'true' });
            for (let i = 0; i < 6; i++) {
                pips.appendChild(el('span', { class: 'box-pip' + (i < entry.box ? ' on' : '') }));
            }
            const dueText = isDue(entry)
                ? 'due now'
                : 'due in ' + Math.max(1, Math.ceil((dueAt(entry) - Date.now()) / DAY_MS)) + 'd';
            const left = el('div', null, [
                el('div', { class: 'verb-name', text: name }),
                pips,
                el('div', { class: 'weak-stats', text: 'Box ' + entry.box + '/6 · ' + entry.right + ' right · ' + entry.wrong + ' wrong · ' + dueText })
            ]);
            const practiceBtn = el('button', {
                type: 'button',
                class: 'btn',
                text: 'Practice',
                onclick: () => {
                    showVerb(name);
                    $('quizScope').value = 'current';
                    $('quizCount').value = '5';
                    switchTab('practice');
                    startSession({ scope: 'current', count: 5 });
                }
            });
            list.appendChild(el('div', { class: 'weak-item' }, [left, practiceBtn]));
        }
    }

    // ---------- Tabs ----------
    function switchTab(name) {
        const tabs = ['study', 'practice', 'progress'];
        for (const tab of tabs) {
            const active = tab === name;
            const btn = $('tab-btn-' + tab);
            const panel = $('tab-' + tab);
            btn.classList.toggle('active', active);
            btn.setAttribute('aria-selected', active ? 'true' : 'false');
            panel.hidden = !active;
        }
        if (name === 'progress') renderProgress();
        if (name === 'practice' && !session) $('quizCard').hidden = true;
    }

    // ---------- PWA ----------
    function setupPWA() {
        const installBtn = $('installBtn');
        let deferredPrompt = null;
        window.addEventListener('beforeinstallprompt', (event) => {
            event.preventDefault();
            deferredPrompt = event;
            installBtn.hidden = false;
        });
        installBtn.addEventListener('click', async () => {
            if (!deferredPrompt) return;
            deferredPrompt.prompt();
            try {
                await deferredPrompt.userChoice;
            } catch (e) {}
            deferredPrompt = null;
            installBtn.hidden = true;
        });
        window.addEventListener('appinstalled', () => {
            installBtn.hidden = true;
        });

        const offlineBanner = $('offlineBanner');
        function updateOnline() {
            offlineBanner.hidden = navigator.onLine !== false;
        }
        window.addEventListener('online', updateOnline);
        window.addEventListener('offline', updateOnline);
        updateOnline();

        if ('serviceWorker' in navigator) {
            window.addEventListener('load', () => {
                navigator.serviceWorker.register('sw.js').then((registration) => {
                    $('swStatus').textContent = 'Offline ready: ' + (registration.active || registration.installing ? 'yes' : 'soon');
                    if (navigator.serviceWorker.ready) {
                        navigator.serviceWorker.ready.then(() => {
                            $('swStatus').textContent = 'Offline ready: yes';
                        });
                    }
                }).catch(() => {
                    $('swStatus').textContent = 'Offline ready: no';
                });
            });
        }
    }

    // ---------- Boot ----------
    function init() {
        applyFontScale(fontScale, false);
        $('fontDown').addEventListener('click', () => applyFontScale(fontScale - FONT_STEP, true));
        $('fontUp').addEventListener('click', () => applyFontScale(fontScale + FONT_STEP, true));
        $('fontReset').addEventListener('click', () => applyFontScale(1, true));

        fillTenseSelect();
        populateVerbSelect();
        if (!verbs.length) {
            $('currentVerbName').textContent = '(no data)';
            $('tenseTable').appendChild(el('p', { text: 'Verb data failed to load.' }));
        }
        let savedVerb = null;
        try {
            savedVerb = localStorage.getItem(STORE_VERB);
        } catch (e) {}
        if (savedVerb && verbByName.has(savedVerb)) {
            const opt = Array.from($('verbSelect').options).find((o) => o.value === savedVerb);
            if (opt) showVerb(savedVerb, false);
        }

        $('verbSelect').addEventListener('change', function () {
            showVerb(this.value);
        });
        $('categoryFilter').addEventListener('change', populateVerbSelect);
        $('randomVerb').addEventListener('click', () => {
            $('categoryFilter').value = 'all';
            populateVerbSelect();
            if (!verbs.length) return;
            const pick = verbs[randInt(verbs.length)];
            if (pick.verb === currentVerbName && verbs.length > 1) {
                const next = verbs[(verbs.indexOf(pick) + 1 + randInt(verbs.length - 1)) % verbs.length];
                showVerb(next.verb);
            } else {
                showVerb(pick.verb);
            }
        });

        document.querySelectorAll('.tab').forEach((btn) => {
            btn.addEventListener('click', () => switchTab(btn.dataset.tab));
        });

        $('startQuiz').addEventListener('click', () => startSession());
        $('checkBtn').addEventListener('click', submitTyped);
        $('answerInput').addEventListener('keydown', (event) => {
            if (event.key === 'Enter') {
                event.preventDefault();
                if (answered) nextQuestion();
                else submitTyped();
            }
        });
        $('nextBtn').addEventListener('click', nextQuestion);
        $('revealBtn').addEventListener('click', revealAnswer);
        $('reviewWeak').addEventListener('click', () => {
            $('quizScope').value = 'weak';
            switchTab('practice');
            startSession({ scope: 'weak' });
        });
        $('resetProgress').addEventListener('click', () => {
            if (!window.confirm('Reset all progress? This cannot be undone.')) return;
            progress = {};
            saveProgress();
            if (currentVerbName) showVerb(currentVerbName, false);
            renderProgress();
        });

        setupPWA();
        loadEngine().then(() => {
            renderProgress();
            if (currentVerbName) showVerb(currentVerbName, false);
        });
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init);
    } else {
        init();
    }
})();

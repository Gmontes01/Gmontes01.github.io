import { createSession } from './lambda-engine.js';

const CSS_URL = new URL('../css/lambda-window.css', import.meta.url).href;
const DEFAULT_MAX_STEPS = 1000;
const MAX_HISTORY_ITEMS = 120;
const DEFAULT_PLACEHOLDER = 'Enter a lambda expression or .lc program...\nExample: (\\x y. x) a b';

let stylesheetEnsured = false;

/**
 * Ensures css/lambda-window.css is linked in document.head once,
 * so pages only need `<script type="module" src="js/lambda-window.js"></script>`.
 */
function ensureStylesheet() {
    if (stylesheetEnsured || typeof document === 'undefined' || !document.head) {
        return;
    }
    stylesheetEnsured = true;

    const existingLinks = document.querySelectorAll('link[rel="stylesheet"]');
    for (const link of existingLinks) {
        const rawHref = link.getAttribute('href') || '';
        if (link.href === CSS_URL || /(?:^|\/)lambda-window\.css(?:[?#]|$)/.test(rawHref)) {
            return;
        }
    }

    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = CSS_URL;
    document.head.appendChild(link);
}

function normalizeMaxSteps(value) {
    const parsed = Number.parseInt(value, 10);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : DEFAULT_MAX_STEPS;
}

/**
 * Dedents inline HTML text content inside `<lambda-window>...</lambda-window>`
 * by trimming leading/trailing blank lines and removing common indentation.
 */
function dedent(text) {
    if (!text) return '';
    const lines = text.replace(/\r\n?/g, '\n').split('\n');

    while (lines.length > 0 && lines[0].trim() === '') {
        lines.shift();
    }
    while (lines.length > 0 && lines[lines.length - 1].trim() === '') {
        lines.pop();
    }
    if (lines.length === 0) return '';

    let minIndent = Infinity;
    for (const line of lines) {
        if (line.trim() === '') continue;
        const match = line.match(/^[ \t]*/);
        if (match && match[0].length < minIndent) {
            minIndent = match[0].length;
        }
    }

    if (!Number.isFinite(minIndent) || minIndent === 0) {
        return lines.join('\n');
    }
    return lines.map((line) => line.slice(minIndent)).join('\n');
}

function el(tag, className, textContent) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (textContent !== undefined) node.textContent = textContent;
    return node;
}

/**
 * Programmatically mounts an isolated Lambda Calculus editor window into `container`.
 *
 * @param {HTMLElement | string} container
 * @param {object} [options]
 * @param {string} [options.title]
 * @param {string} [options.code]
 * @param {string} [options.placeholder]
 * @param {number} [options.maxSteps=1000]
 * @param {number} [options.rows=7]
 */
export function createLambdaWindow(container, options = {}) {
    ensureStylesheet();

    const host = typeof container === 'string'
        ? document.querySelector(container)
        : container;

    if (!host) {
        throw new Error('createLambdaWindow: container element not found.');
    }

    let maxSteps = normalizeMaxSteps(options.maxSteps);
    let session = null;
    let history = [];
    let currentState = 'ready';

    // Root container
    const root = el('div', 'lw-window');

    // Header
    const header = el('div', 'lw-header');
    const titleWrap = el('div', 'lw-title-wrap');
    const lambdaMark = el('span', 'lw-lambda-mark', 'λ');
    lambdaMark.setAttribute('aria-hidden', 'true');
    const titleEl = el('span', 'lw-title', options.title !== undefined ? options.title : 'Lambda Calculus');
    titleWrap.append(lambdaMark, titleEl);

    const statusBadge = el('span', 'lw-status', 'Ready');
    statusBadge.dataset.state = 'ready';
    statusBadge.setAttribute('role', 'status');
    statusBadge.setAttribute('aria-live', 'polite');

    header.append(titleWrap, statusBadge);

    // Editor
    const editorWrap = el('div', 'lw-editor-wrap');
    const editor = el('textarea', 'lw-editor');
    editor.rows = Number.isFinite(Number(options.rows)) && Number(options.rows) > 0
        ? Number(options.rows)
        : 7;
    editor.spellcheck = false;
    editor.autocomplete = 'off';
    editor.setAttribute('autocapitalize', 'off');
    editor.setAttribute('autocorrect', 'off');
    editor.setAttribute('aria-label', 'Lambda calculus code editor');
    editor.placeholder = options.placeholder !== undefined ? options.placeholder : DEFAULT_PLACEHOLDER;
    editor.value = options.code !== undefined ? String(options.code) : '';
    editorWrap.append(editor);

    // Toolbar
    const toolbar = el('div', 'lw-toolbar');
    const actions = el('div', 'lw-actions');

    const reduceBtn = el('button', 'lw-btn lw-btn-primary', 'Reduce');
    reduceBtn.type = 'button';
    reduceBtn.title = 'Reduce expression to Normal Form (Ctrl+Enter)';

    const stepBtn = el('button', 'lw-btn lw-btn-step', 'Step');
    stepBtn.type = 'button';
    stepBtn.title = 'Perform one normal-order beta reduction step';

    const resetBtn = el('button', 'lw-btn lw-btn-reset', 'Reset');
    resetBtn.type = 'button';
    resetBtn.title = 'Reset reduction back to step 0 without erasing code';

    actions.append(reduceBtn, stepBtn, resetBtn);

    const meta = el('div', 'lw-meta');
    const targetNameEl = el('span', 'lw-target-name lw-hidden');
    const stepMetaEl = el('span', 'lw-step-meta', `Limit: ${maxSteps}`);
    meta.append(targetNameEl, stepMetaEl);

    toolbar.append(actions, meta);

    // Output
    const output = el('div', 'lw-output');

    const placeholderMsg = el('p', 'lw-placeholder-msg', 'Click Reduce or Step to evaluate.');
    const warningsBox = el('div', 'lw-warnings lw-hidden');
    const errorBox = el('div', 'lw-error lw-hidden');

    const resultGroup = el('div', 'lw-result-group lw-hidden');

    const resugaredBlock = el('div', 'lw-result-block lw-resugared lw-hidden');
    const resugaredLabel = el('div', 'lw-result-label', 'Resugared');
    const resugaredCode = el('pre', 'lw-result-code');
    resugaredBlock.append(resugaredLabel, resugaredCode);

    const rawBlock = el('div', 'lw-result-block lw-raw');
    const rawLabel = el('div', 'lw-result-label', 'Raw λ-term');
    const rawCode = el('pre', 'lw-result-code');
    rawBlock.append(rawLabel, rawCode);

    resultGroup.append(resugaredBlock, rawBlock);

    // Collapsible Step History
    const historyDetails = el('details', 'lw-details lw-hidden');
    const historySummary = el('summary', null, 'Step History');
    const historyList = el('ol', 'lw-history-list');
    historyDetails.append(historySummary, historyList);

    output.append(placeholderMsg, warningsBox, errorBox, resultGroup, historyDetails);

    root.append(header, editorWrap, toolbar, output);
    host.appendChild(root);

    function setStatus(state, label) {
        currentState = state;
        statusBadge.dataset.state = state;
        statusBadge.textContent = label;
    }

    function updateMeta() {
        if (session && session.targetName) {
            targetNameEl.textContent = session.targetName;
            targetNameEl.classList.remove('lw-hidden');
        } else {
            targetNameEl.textContent = '';
            targetNameEl.classList.add('lw-hidden');
        }

        if (session) {
            stepMetaEl.textContent = `Steps: ${session.stepCount} / ${maxSteps}`;
        } else {
            stepMetaEl.textContent = `Limit: ${maxSteps}`;
        }

        stepBtn.disabled = Boolean(session && session.isNormalForm);
        resetBtn.disabled = !session && currentState === 'ready';
    }

    function renderWarnings(warnings) {
        warningsBox.textContent = '';
        if (!warnings || warnings.length === 0) {
            warningsBox.classList.add('lw-hidden');
            return;
        }
        for (const msg of warnings) {
            warningsBox.appendChild(el('div', 'lw-warning-item', `Warning: ${msg}`));
        }
        warningsBox.classList.remove('lw-hidden');
    }

    function renderError(message) {
        placeholderMsg.classList.add('lw-hidden');
        resultGroup.classList.add('lw-hidden');
        historyDetails.classList.add('lw-hidden');
        warningsBox.classList.add('lw-hidden');

        errorBox.textContent = message;
        errorBox.classList.remove('lw-hidden');
        setStatus('error', 'Error');
        updateMeta();
    }

    function renderResult(raw, resugared) {
        placeholderMsg.classList.add('lw-hidden');
        errorBox.classList.add('lw-hidden');
        resultGroup.classList.remove('lw-hidden');

        const showResugared = Boolean(resugared && resugared !== raw);
        if (showResugared) {
            resugaredCode.textContent = resugared;
            resugaredBlock.classList.remove('lw-hidden');
            rawLabel.textContent = 'Raw λ-term';
        } else {
            resugaredCode.textContent = '';
            resugaredBlock.classList.add('lw-hidden');
            rawLabel.textContent = 'λ-term';
        }
        rawCode.textContent = raw;
    }

    function renderHistory() {
        historyList.textContent = '';
        if (history.length <= 1) {
            historyDetails.classList.add('lw-hidden');
            return;
        }

        historySummary.textContent = `Step History (${history.length} states)`;
        history.forEach((entry, idx) => {
            const isCurrent = idx === history.length - 1;
            const li = el('li', isCurrent ? 'lw-history-item lw-history-current' : 'lw-history-item');
            const label = entry.note ? `Step ${entry.step} (${entry.note})` : `Step ${entry.step}`;
            const stepSpan = el('span', 'lw-history-step', label);
            const exprText = entry.resugared && entry.resugared !== entry.raw
                ? `${entry.resugared}   [${entry.raw}]`
                : entry.raw;
            const exprSpan = el('span', 'lw-history-expr', exprText);
            li.append(stepSpan, exprSpan);
            historyList.appendChild(li);
        });

        historyDetails.classList.remove('lw-hidden');
        historyList.scrollTop = historyList.scrollHeight;
    }

    function recordHistory(entry) {
        if (history.length > 0 && history[history.length - 1].step === entry.step) {
            history[history.length - 1] = entry;
        } else {
            history.push(entry);
            if (history.length > MAX_HISTORY_ITEMS) {
                // Keep step 0 and the most recent entries
                history = [history[0], ...history.slice(history.length - (MAX_HISTORY_ITEMS - 1))];
            }
        }
    }

    function invalidateSession() {
        session = null;
        history = [];
        errorBox.classList.add('lw-hidden');
        warningsBox.classList.add('lw-hidden');
        resultGroup.classList.add('lw-hidden');
        historyDetails.classList.add('lw-hidden');
        placeholderMsg.classList.remove('lw-hidden');
        setStatus('ready', 'Ready');
        updateMeta();
    }

    function ensureSession() {
        if (session) return session;

        const source = editor.value;
        if (!source.trim()) {
            renderError('Enter a lambda expression to evaluate.');
            return null;
        }

        try {
            session = createSession(source);
        } catch (err) {
            session = null;
            history = [];
            renderError(err instanceof Error ? err.message : String(err));
            return null;
        }

        const initial = session.formatCurrent();
        history = [{
            step: session.stepCount,
            raw: initial.raw,
            resugared: initial.resugared,
        }];
        renderWarnings(session.warnings);
        return session;
    }

    function doStep() {
        const active = ensureSession();
        if (!active) return null;

        if (active.isNormalForm) {
            const current = active.formatCurrent();
            renderResult(current.raw, current.resugared);
            renderHistory();
            setStatus('normal', active.stepCount === 0 ? 'Normal Form' : `Normal Form · Step ${active.stepCount}`);
            updateMeta();
            return {
                reduced: false,
                stepCount: active.stepCount,
                raw: current.raw,
                resugared: current.resugared,
                isNormalForm: true,
            };
        }

        let res;
        try {
            res = active.step();
        } catch (err) {
            renderError(err instanceof Error ? err.message : String(err));
            return null;
        }

        if (res.reduced) {
            recordHistory({
                step: res.stepCount,
                raw: res.raw,
                resugared: res.resugared,
                note: res.isNormalForm ? 'NF' : '',
            });
        }

        renderResult(res.raw, res.resugared);
        renderHistory();

        if (res.isNormalForm) {
            setStatus('normal', res.stepCount === 0 ? 'Normal Form' : `Normal Form · Step ${res.stepCount}`);
        } else {
            setStatus('stepping', `Step ${res.stepCount}`);
        }

        updateMeta();
        return res;
    }

    function doReduce() {
        const active = ensureSession();
        if (!active) return null;

        let res;
        try {
            res = active.reduceAll(maxSteps);
        } catch (err) {
            renderError(err instanceof Error ? err.message : String(err));
            return null;
        }

        recordHistory({
            step: res.totalSteps,
            raw: res.raw,
            resugared: res.resugared,
            note: res.hitLimit ? 'limit' : (res.isNormalForm ? 'NF' : ''),
        });

        renderResult(res.raw, res.resugared);
        renderHistory();

        if (res.hitLimit) {
            setStatus('limit', `Step Limit (${res.totalSteps})`);
        } else if (res.isNormalForm) {
            const stepWord = res.totalSteps === 1 ? 'step' : 'steps';
            setStatus('normal', res.totalSteps === 0 ? 'Normal Form' : `Normal Form (${res.totalSteps} ${stepWord})`);
        } else {
            setStatus('stepping', `Step ${res.totalSteps}`);
        }

        updateMeta();
        return res;
    }

    function doReset() {
        if (!session) {
            invalidateSession();
            return null;
        }

        const initial = session.reset();
        history = [{
            step: session.stepCount,
            raw: initial.raw,
            resugared: initial.resugared,
        }];
        renderWarnings(session.warnings);
        renderResult(initial.raw, initial.resugared);
        renderHistory();
        setStatus('ready', 'Step 0');
        updateMeta();
        return initial;
    }

    function setCode(newCode, { focus = false } = {}) {
        editor.value = newCode !== undefined && newCode !== null ? String(newCode) : '';
        invalidateSession();
        if (focus) {
            editor.focus();
        }
    }

    function getCode() {
        return editor.value;
    }

    // Event Listeners
    editor.addEventListener('input', () => {
        invalidateSession();
    });

    editor.addEventListener('keydown', (event) => {
        if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
            event.preventDefault();
            doReduce();
            return;
        }

        if (event.key === 'Tab') {
            event.preventDefault();
            const start = editor.selectionStart;
            const end = editor.selectionEnd;
            const value = editor.value;

            if (event.shiftKey) {
                const lineStart = value.lastIndexOf('\n', start - 1) + 1;
                if (value.slice(lineStart, lineStart + 2) === '  ') {
                    editor.value = value.slice(0, lineStart) + value.slice(lineStart + 2);
                    const nextStart = Math.max(lineStart, start - 2);
                    const nextEnd = Math.max(lineStart, end - 2);
                    editor.setSelectionRange(nextStart, nextEnd);
                    invalidateSession();
                } else if (value.slice(lineStart, lineStart + 1) === '\t' || value.slice(lineStart, lineStart + 1) === ' ') {
                    editor.value = value.slice(0, lineStart) + value.slice(lineStart + 1);
                    const nextStart = Math.max(lineStart, start - 1);
                    const nextEnd = Math.max(lineStart, end - 1);
                    editor.setSelectionRange(nextStart, nextEnd);
                    invalidateSession();
                }
            } else {
                editor.value = value.slice(0, start) + '  ' + value.slice(end);
                editor.setSelectionRange(start + 2, start + 2);
                invalidateSession();
            }
        }
    });

    reduceBtn.addEventListener('click', () => doReduce());
    stepBtn.addEventListener('click', () => doStep());
    resetBtn.addEventListener('click', () => doReset());

    updateMeta();

    return {
        element: root,
        editor,
        getCode,
        setCode,
        reduce: doReduce,
        step: doStep,
        reset: doReset,
        get maxSteps() {
            return maxSteps;
        },
        set maxSteps(val) {
            maxSteps = normalizeMaxSteps(val);
            updateMeta();
        },
        setTitle(nextTitle) {
            titleEl.textContent = nextTitle !== undefined && nextTitle !== null ? String(nextTitle) : 'Lambda Calculus';
        },
        setPlaceholder(nextPlaceholder) {
            editor.placeholder = nextPlaceholder !== undefined && nextPlaceholder !== null ? String(nextPlaceholder) : DEFAULT_PLACEHOLDER;
        },
        destroy() {
            root.remove();
        },
    };
}

/**
 * Custom element `<lambda-window>` for declarative embedding.
 *
 * Attributes:
 * - `title`: optional window header title
 * - `code`: initial source code (falls back to dedented text content)
 * - `placeholder`: editor placeholder text
 * - `max-steps`: maximum reduction steps (default: 1000)
 * - `rows`: initial editor row count (default: 7)
 */
export class LambdaWindowElement extends HTMLElement {
    static get observedAttributes() {
        return ['title', 'code', 'placeholder', 'max-steps'];
    }

    connectedCallback() {
        if (this._controller) return;

        const hasCodeAttr = this.hasAttribute('code');
        const initialCode = hasCodeAttr
            ? (this.getAttribute('code') || '')
            : dedent(this.textContent || '');

        this.textContent = '';

        this._controller = createLambdaWindow(this, {
            title: this.hasAttribute('title') ? this.getAttribute('title') : 'Lambda Calculus',
            code: initialCode,
            placeholder: this.hasAttribute('placeholder') ? this.getAttribute('placeholder') : DEFAULT_PLACEHOLDER,
            maxSteps: this.hasAttribute('max-steps') ? this.getAttribute('max-steps') : DEFAULT_MAX_STEPS,
            rows: this.hasAttribute('rows') ? this.getAttribute('rows') : 7,
        });
    }

    attributeChangedCallback(name, oldValue, newValue) {
        if (!this._controller || oldValue === newValue) return;

        switch (name) {
            case 'title':
                this._controller.setTitle(newValue ?? 'Lambda Calculus');
                break;
            case 'code':
                this._controller.setCode(newValue ?? '');
                break;
            case 'placeholder':
                this._controller.setPlaceholder(newValue ?? DEFAULT_PLACEHOLDER);
                break;
            case 'max-steps':
                this._controller.maxSteps = newValue ?? DEFAULT_MAX_STEPS;
                break;
        }
    }

    get code() {
        return this._controller ? this._controller.getCode() : (this.getAttribute('code') || '');
    }

    set code(value) {
        if (this._controller) {
            this._controller.setCode(value);
        } else {
            this.setAttribute('code', value ?? '');
        }
    }

    get maxSteps() {
        return this._controller ? this._controller.maxSteps : normalizeMaxSteps(this.getAttribute('max-steps'));
    }

    set maxSteps(value) {
        if (this._controller) {
            this._controller.maxSteps = value;
        } else {
            this.setAttribute('max-steps', String(value));
        }
    }

    getCode() {
        return this.code;
    }

    setCode(value, options) {
        if (this._controller) {
            this._controller.setCode(value, options);
        } else {
            this.setAttribute('code', value ?? '');
        }
    }

    reduce() {
        return this._controller ? this._controller.reduce() : null;
    }

    step() {
        return this._controller ? this._controller.step() : null;
    }

    reset() {
        return this._controller ? this._controller.reset() : null;
    }
}

if (typeof customElements !== 'undefined' && !customElements.get('lambda-window')) {
    customElements.define('lambda-window', LambdaWindowElement);
}

ensureStylesheet();

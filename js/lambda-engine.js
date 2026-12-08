/**
 * Untyped Lambda Calculus Engine
 *
 * Zero-dependency browser ES module faithfully mirroring the C++11 lambda
 * calculus compiler (`technical_blog_folder/lambda_calculus/`):
 *   - Block comments (`""" ... """`)
 *   - Lexing & recursive-descent parsing (`\`, `lambda`, `λ`, currying, greedy scope, left-associative application)
 *   - `.lc` program format (`NAME = expr;` + `***` + optional title + target expression) and standalone expressions
 *   - Normal-order (leftmost-outermost) beta reduction (single-step and full with step/size limits)
 *   - Capture-avoiding substitution with prime (`'`) renaming
 *   - O(1) bijection alpha-equivalence and greedy symbolic resugaring (`express`)
 */

export const NodeType = Object.freeze({
    VARIABLE: 'VARIABLE',
    LAMBDA: 'LAMBDA',
    APPLICATION: 'APPLICATION',
});

const DEFAULT_MAX_STEPS = 1000;
const MAX_NODE_COUNT = 50000;

// ==========================================
// 1. AST NODE & CORE OPERATIONS
// ==========================================

export class LambdaExpression {
    constructor(type, name = '', expression1 = null, expression2 = null) {
        this.type = type;
        this.name = name;
        this.expression1 = expression1;
        this.expression2 = expression2;
    }

    static deepcopy(node) {
        if (node === null || node === undefined) return null;
        return new LambdaExpression(
            node.type,
            node.name,
            LambdaExpression.deepcopy(node.expression1),
            LambdaExpression.deepcopy(node.expression2)
        );
    }

    clone() {
        return LambdaExpression.deepcopy(this);
    }

    isValid() {
        switch (this.type) {
            case NodeType.VARIABLE:
                return this.name.length > 0 && this.expression1 === null && this.expression2 === null;
            case NodeType.LAMBDA:
                return (
                    this.name.length > 0 &&
                    this.expression1 !== null &&
                    this.expression2 === null &&
                    this.expression1.isValid()
                );
            case NodeType.APPLICATION:
                return (
                    this.name === '' &&
                    this.expression1 !== null &&
                    this.expression2 !== null &&
                    this.expression1.isValid() &&
                    this.expression2.isValid()
                );
            default:
                return false;
        }
    }

    isRedux() {
        return this.type === NodeType.APPLICATION && this.expression1.type === NodeType.LAMBDA;
    }

    hasRedex() {
        switch (this.type) {
            case NodeType.VARIABLE:
                return false;
            case NodeType.LAMBDA:
                return this.expression1.hasRedex();
            case NodeType.APPLICATION:
                return this.isRedux() || this.expression1.hasRedex() || this.expression2.hasRedex();
            default:
                return false;
        }
    }

    nodeCount() {
        switch (this.type) {
            case NodeType.VARIABLE:
                return 1;
            case NodeType.LAMBDA:
                return 1 + this.expression1.nodeCount();
            case NodeType.APPLICATION:
                return 1 + this.expression1.nodeCount() + this.expression2.nodeCount();
            default:
                return 0;
        }
    }

    rename(oldName, newName) {
        this.renameFree(oldName, newName);
    }

    renameFree(oldName, newName) {
        switch (this.type) {
            case NodeType.VARIABLE:
                if (this.name === oldName) this.name = newName;
                break;
            case NodeType.APPLICATION:
                this.expression1.renameFree(oldName, newName);
                this.expression2.renameFree(oldName, newName);
                break;
            case NodeType.LAMBDA:
                if (this.name === oldName) {
                    this.name = newName;
                    this.expression1.renameBound(oldName, newName);
                } else {
                    this.expression1.renameFree(oldName, newName);
                }
                break;
        }
    }

    renameBound(oldName, newName) {
        switch (this.type) {
            case NodeType.VARIABLE:
                if (this.name === oldName) this.name = newName;
                break;
            case NodeType.APPLICATION:
                this.expression1.renameBound(oldName, newName);
                this.expression2.renameBound(oldName, newName);
                break;
            case NodeType.LAMBDA:
                if (this.name !== oldName) {
                    this.expression1.renameBound(oldName, newName);
                }
                break;
        }
    }

    occursFreeIn(varName) {
        switch (this.type) {
            case NodeType.VARIABLE:
                return this.name === varName;
            case NodeType.APPLICATION:
                return this.expression1.occursFreeIn(varName) || this.expression2.occursFreeIn(varName);
            case NodeType.LAMBDA:
                if (this.name === varName) return false;
                return this.expression1.occursFreeIn(varName);
            default:
                return false;
        }
    }

    containsName(varName) {
        switch (this.type) {
            case NodeType.VARIABLE:
                return this.name === varName;
            case NodeType.APPLICATION:
                return this.expression1.containsName(varName) || this.expression2.containsName(varName);
            case NodeType.LAMBDA:
                return this.name === varName || this.expression1.containsName(varName);
            default:
                return false;
        }
    }

    generateFreshName(base, replacement) {
        let candidate = base;
        while (true) {
            let fresh = true;
            if (this.expression1 && this.expression1.containsName(candidate)) fresh = false;
            if (replacement && replacement.occursFreeIn(candidate)) fresh = false;
            if (fresh) break;
            candidate += "'";
        }
        return candidate;
    }

    substitute(varName, replacement) {
        switch (this.type) {
            case NodeType.VARIABLE:
                if (this.name === varName) {
                    const temp = LambdaExpression.deepcopy(replacement);
                    this.type = temp.type;
                    this.name = temp.name;
                    this.expression1 = temp.expression1;
                    this.expression2 = temp.expression2;
                }
                break;
            case NodeType.APPLICATION:
                this.expression1.substitute(varName, replacement);
                this.expression2.substitute(varName, replacement);
                break;
            case NodeType.LAMBDA:
                if (this.name === varName) return;
                if (replacement.occursFreeIn(this.name)) {
                    const fresh = this.generateFreshName(this.name, replacement);
                    this.expression1.renameBound(this.name, fresh);
                    this.name = fresh;
                }
                this.expression1.substitute(varName, replacement);
                break;
        }
    }

    /**
     * Performs ONE normal-order (leftmost-outermost) beta-reduction step in place.
     * @returns {boolean} true if a redex was reduced, false if already in Normal Form.
     */
    reduce() {
        if (this.isRedux()) {
            const lambda = this.expression1;
            const body = lambda.expression1;
            const argument = this.expression2;

            body.substitute(lambda.name, argument);

            this.type = body.type;
            this.name = body.name;
            this.expression1 = body.expression1;
            this.expression2 = body.expression2;

            return true;
        }

        switch (this.type) {
            case NodeType.VARIABLE:
                return false;
            case NodeType.LAMBDA:
                return this.expression1.reduce();
            case NodeType.APPLICATION:
                if (this.expression1.reduce()) return true;
                return this.expression2.reduce();
            default:
                return false;
        }
    }

    /**
     * Reduces until Normal Form or throws on step/memory limit.
     */
    reduceTotal(maxSteps = DEFAULT_MAX_STEPS) {
        let steps = 0;
        while (this.reduce()) {
            if (steps >= maxSteps) {
                throw new Error('DIVERGENCE_ERROR: Maximum reduction steps exceeded');
            }
            if (this.nodeCount() > MAX_NODE_COUNT) {
                throw new Error(
                    'MEMORY_ERROR: The expression experienced exponential blowup and exhausted memory.'
                );
            }
            steps++;
        }
        return steps;
    }

    alphaEquals(other) {
        return alphaEquals(this, other);
    }

    betaEquivalence(other, maxDepth = DEFAULT_MAX_STEPS) {
        const left = this.clone();
        const right = other.clone();
        left.reduceTotal(maxDepth);
        right.reduceTotal(maxDepth);
        return left.alphaEquals(right);
    }

    toString() {
        switch (this.type) {
            case NodeType.VARIABLE:
                return this.name;
            case NodeType.LAMBDA:
                return `(λ${this.name}. ${this.expression1.toString()})`;
            case NodeType.APPLICATION:
                return `(${this.expression1.toString()} ${this.expression2.toString()})`;
            default:
                return '<malformed>';
        }
    }
}

export function makeVar(name) {
    return new LambdaExpression(NodeType.VARIABLE, name, null, null);
}

export function makeLambda(boundVar, body) {
    return new LambdaExpression(NodeType.LAMBDA, boundVar, body, null);
}

export function makeApp(func, arg) {
    return new LambdaExpression(NodeType.APPLICATION, '', func, arg);
}

// ==========================================
// 2. O(1) BIJECTION ALPHA-EQUIVALENCE
// ==========================================

function isAlphaEquiv(a, b, envAtoB, envBtoA) {
    if (a === null && b === null) return true;
    if (a === null || b === null) return false;
    if (a.type !== b.type) return false;

    switch (a.type) {
        case NodeType.VARIABLE: {
            const aIsBound = envAtoB.has(a.name);
            const bIsBound = envBtoA.has(b.name);

            if (aIsBound && bIsBound) {
                return envAtoB.get(a.name) === b.name;
            }
            if (!aIsBound && !bIsBound) {
                return a.name === b.name;
            }
            return false;
        }

        case NodeType.APPLICATION:
            return (
                isAlphaEquiv(a.expression1, b.expression1, envAtoB, envBtoA) &&
                isAlphaEquiv(a.expression2, b.expression2, envAtoB, envBtoA)
            );

        case NodeType.LAMBDA: {
            const aHadPrev = envAtoB.has(a.name);
            const prevA = aHadPrev ? envAtoB.get(a.name) : undefined;

            const bHadPrev = envBtoA.has(b.name);
            const prevB = bHadPrev ? envBtoA.get(b.name) : undefined;

            envAtoB.set(a.name, b.name);
            envBtoA.set(b.name, a.name);

            const bodiesMatch = isAlphaEquiv(a.expression1, b.expression1, envAtoB, envBtoA);

            if (aHadPrev) envAtoB.set(a.name, prevA);
            else envAtoB.delete(a.name);

            if (bHadPrev) envBtoA.set(b.name, prevB);
            else envBtoA.delete(b.name);

            return bodiesMatch;
        }

        default:
            return false;
    }
}

export function alphaEquals(a, b) {
    return isAlphaEquiv(a, b, new Map(), new Map());
}

// ==========================================
// 3. LEXER & RECURSIVE-DESCENT PARSER
// ==========================================

const DELIMITERS = new Set(['.', '(', ')', ';', '\\', 'λ']);
const WHITESPACE = new Set([' ', '\t', '\r', '\n']);

export function tokenize(str) {
    const tokens = [];
    let currWord = '';

    for (let i = 0; i < str.length; i++) {
        const c = str[i];
        if (WHITESPACE.has(c)) {
            if (currWord.length > 0) {
                tokens.push(currWord);
                currWord = '';
            }
        } else if (DELIMITERS.has(c)) {
            if (currWord.length > 0) {
                tokens.push(currWord);
                currWord = '';
            }
            tokens.push(c);
        } else {
            currWord += c;
        }
    }

    if (currWord.length > 0) {
        tokens.push(currWord);
    }

    return tokens;
}

class LambdaParser {
    constructor(tokens) {
        this.tokens = tokens;
        this.pos = 0;
    }

    peek() {
        return this.pos >= this.tokens.length ? '' : this.tokens[this.pos];
    }

    advance() {
        return this.pos >= this.tokens.length ? '' : this.tokens[this.pos++];
    }

    parseAtom() {
        const t = this.peek();

        if (t === '(') {
            this.advance();
            if (this.peek() === ')') {
                throw new Error("Parse Error: Empty parentheses '()'");
            }
            const expr = this.parseExpression();
            if (this.advance() !== ')') {
                throw new Error("Parse Error: Missing closing ')'");
            }
            return expr;
        }

        if (t === 'lambda' || t === 'λ' || t === '\\') {
            this.advance();
            const boundVars = [];
            while (this.peek() !== '.' && this.peek() !== '') {
                const v = this.advance();
                if (v === '(' || v === ')' || v === ';' || v === '\\' || v === 'λ' || v === 'lambda') {
                    throw new Error(`Parse Error: Unexpected token '${v}' in lambda parameter list`);
                }
                boundVars.push(v);
            }

            if (boundVars.length === 0) {
                throw new Error('Parse Error: Lambda missing variable');
            }
            if (this.advance() !== '.') {
                throw new Error("Parse Error: Expected '.' after variables");
            }

            const body = this.parseExpression();
            if (!body) {
                throw new Error('Parse Error: Lambda missing body');
            }

            let result = body;
            for (let i = boundVars.length - 1; i >= 0; i--) {
                result = makeLambda(boundVars[i], result);
            }
            return result;
        }

        if (t === ')') {
            throw new Error("Parse Error: Unexpected closing ')'");
        }

        if (t === '.') {
            throw new Error("Parse Error: Unexpected '.'");
        }

        if (t === ';') {
            this.advance();
            return null;
        }

        this.advance();
        return makeVar(t);
    }

    parseExpression() {
        if (this.peek() === '' || this.peek() === ')') return null;

        let expr = this.parseAtom();

        while (this.peek() !== '' && this.peek() !== ')' && this.peek() !== ';') {
            const nextArg = this.parseAtom();
            if (nextArg) {
                expr = makeApp(expr, nextArg);
            }
        }

        return expr;
    }
}

export function parseString(str) {
    const tokens = tokenize(str);
    if (tokens.length === 0) return null;

    const parser = new LambdaParser(tokens);
    const expr = parser.parseExpression();

    if (parser.peek() !== '' && parser.peek() !== ';') {
        throw new Error(`Parse Error: Unexpected token '${parser.peek()}'`);
    }

    return expr;
}

// ==========================================
// 4. ENVIRONMENT PARSER & RESUGARING
// ==========================================

function isValidVarName(name) {
    return /^[a-zA-Z_]+$/.test(name);
}

function isSeparator(line) {
    const t = line.trim();
    if (t.length < 3) return false;
    for (let i = 0; i < t.length; i++) {
        if (t[i] !== '*') return false;
    }
    return true;
}

function hasLambdaSyntax(line) {
    return (
        line.includes('\\') ||
        line.includes('λ') ||
        line.includes('(') ||
        line.includes('.') ||
        line.includes('lambda')
    );
}

export function removeComments(source) {
    let result = '';
    let inComment = false;

    for (let i = 0; i < source.length; i++) {
        if (
            i + 2 < source.length &&
            source[i] === '"' &&
            source[i + 1] === '"' &&
            source[i + 2] === '"'
        ) {
            inComment = !inComment;
            i += 2;
        } else if (!inComment) {
            result += source[i];
        }
    }

    if (inComment) {
        throw new Error('Syntax Error: Unclosed comment detected. Missing a closing \'"""\'.');
    }

    return result;
}

/**
 * Greedy symbolic resugaring ("Maximal Munch"):
 * Recursively folds AST subtrees alpha-equivalent to any pre-reduced
 * environment variable back into that variable's name.
 * Does not mutate `target`.
 */
export function express(target, envEntries) {
    if (!target) return null;
    return expressInPlace(target.clone(), envEntries);
}

function expressInPlace(node, envEntries) {
    if (!node) return null;

    switch (node.type) {
        case NodeType.VARIABLE:
            return node;

        case NodeType.LAMBDA:
        case NodeType.APPLICATION: {
            for (const entry of envEntries) {
                const candidate = entry.reducedAst || entry.ast;
                if (candidate && alphaEquals(node, candidate)) {
                    return makeVar(entry.name);
                }
            }
            if (node.type === NodeType.LAMBDA) {
                node.expression1 = expressInPlace(node.expression1, envEntries);
            } else {
                node.expression1 = expressInPlace(node.expression1, envEntries);
                node.expression2 = expressInPlace(node.expression2, envEntries);
            }
            return node;
        }

        default:
            return node;
    }
}

/**
 * Parses either a full `.lc` program (`NAME = expr;` + `***` + optional title + target)
 * or a standalone single lambda expression (when no `***` separator is present).
 *
 * @param {string} source
 * @returns {{ env: Array<{name: string, raw: string, reduced: string, ast: LambdaExpression, reducedAst: LambdaExpression}>, targetName: string | null, targetAst: LambdaExpression | null, warnings: string[] }}
 */
export function parseProgram(source) {
    const cleanCode = removeComments(source ?? '');
    const lines = cleanCode.split(/\r?\n/);

    let hasSeparator = false;
    let assignmentBlock = '';
    const evalLines = [];

    for (const line of lines) {
        if (!hasSeparator && isSeparator(line)) {
            hasSeparator = true;
            continue;
        }
        if (hasSeparator) {
            const trimmed = line.trim();
            if (trimmed.length > 0) {
                evalLines.push(trimmed);
            }
        } else {
            assignmentBlock += line + ' ';
        }
    }

    let targetName = null;
    let evalBlock = '';

    if (hasSeparator) {
        if (evalLines.length >= 2 && !hasLambdaSyntax(evalLines[0])) {
            targetName = evalLines[0];
            evalBlock = evalLines.slice(1).join(' ');
        } else if (evalLines.length >= 1) {
            evalBlock = evalLines.join(' ');
        }
    } else {
        const trimmedClean = cleanCode.trim();
        if (trimmedClean.length > 0 && !trimmedClean.includes('=') && !trimmedClean.includes(';')) {
            // Standalone single expression (no `***` separator, no assignments)
            evalBlock = trimmedClean.replace(/\r?\n/g, ' ');
            assignmentBlock = '';
        }
    }

    // Parse assignments (statements terminated by ';')
    const env = [];
    const envMap = new Map();
    const warnings = [];

    if (assignmentBlock.trim().length > 0) {
        let start = 0;
        let end = assignmentBlock.indexOf(';');

        while (end !== -1) {
            const stmt = assignmentBlock.slice(start, end).trim();

            if (stmt.length > 0) {
                const eqPos = stmt.indexOf('=');
                if (eqPos === -1) {
                    throw new Error(`Syntax Error: Missing '=' -> ${stmt}`);
                }

                const varName = stmt.slice(0, eqPos).trim();
                const exprStr = stmt.slice(eqPos + 1).trim();

                if (!isValidVarName(varName)) {
                    throw new Error(`Syntax Error: Invalid variable name '${varName}'`);
                }
                if (exprStr.length === 0) {
                    throw new Error(`Syntax Error: Missing expression for '${varName}'`);
                }
                if (envMap.has(varName)) {
                    throw new Error(
                        `Syntax Error: Naming collision. The variable '${varName}' is already defined.`
                    );
                }

                let ast;
                try {
                    ast = parseString(exprStr);
                } catch (err) {
                    throw new Error(`Parse Error: Failed to build AST for '${varName}': ${err.message}`);
                }
                if (!ast) {
                    throw new Error(`Parse Error: Failed to build AST for '${varName}'.`);
                }

                // Sequential substitution in exact declaration order
                for (const prev of env) {
                    ast.substitute(prev.name, prev.ast);
                }

                const entry = {
                    name: varName,
                    ast,
                    raw: ast.toString(),
                    reducedAst: null,
                    reduced: '',
                };
                env.push(entry);
                envMap.set(varName, entry);
            }

            start = end + 1;
            end = assignmentBlock.indexOf(';', start);
        }

        const dangling = assignmentBlock.slice(start).trim();
        if (dangling.length > 0) {
            throw new Error(`Syntax Error: Missing semicolon ';' after -> ${dangling}`);
        }
    }

    // Parse final evaluation target
    let targetAst = null;
    evalBlock = evalBlock.trim();
    if (evalBlock.length > 0) {
        try {
            targetAst = parseString(evalBlock);
        } catch (err) {
            throw new Error(
                `Parse Error: Failed to build AST for the final evaluation block: ${err.message}`
            );
        }
        if (!targetAst) {
            throw new Error('Parse Error: Failed to build AST for the final evaluation block.');
        }

        for (const prev of env) {
            targetAst.substitute(prev.name, prev.ast);
        }
    }

    // Pre-reduce environment variables for symbolic resugaring (tolerating uncalled divergent terms)
    for (const entry of env) {
        const copy = entry.ast.clone();
        try {
            copy.reduceTotal(DEFAULT_MAX_STEPS);
            entry.reducedAst = copy;
            entry.reduced = copy.toString();
        } catch (err) {
            entry.reducedAst = entry.ast.clone();
            entry.reduced = entry.ast.toString();
            warnings.push(
                `Variable '${entry.name}' failed to reduce during pre-computation (${err.message}). Stored unreduced.`
            );
        }
    }

    return {
        env,
        targetName,
        targetAst,
        warnings,
    };
}

// ==========================================
// 5. INTERACTIVE EVALUATION SESSION
// ==========================================

export function createSession(source) {
    const parsed = parseProgram(source);
    const envEntries = parsed.env;
    const initialAst = parsed.targetAst ? parsed.targetAst.clone() : null;

    let currentAst = initialAst ? initialAst.clone() : null;
    let stepCount = 0;

    const envSummary = envEntries.map(({ name, raw, reduced }) => ({
        name,
        raw,
        reduced,
    }));

    function formatCurrent() {
        if (!currentAst) {
            return { raw: '', resugared: '' };
        }
        const raw = currentAst.toString();
        const resugared = express(currentAst, envEntries).toString();
        return { raw, resugared };
    }

    function step() {
        if (!currentAst) {
            return {
                reduced: false,
                stepCount,
                raw: '',
                resugared: '',
                isNormalForm: true,
            };
        }

        const reduced = currentAst.reduce();
        if (reduced) {
            stepCount++;
        }

        const { raw, resugared } = formatCurrent();
        const isNormalForm = !currentAst.hasRedex();

        return {
            reduced,
            stepCount,
            raw,
            resugared,
            isNormalForm,
        };
    }

    function reduceAll(maxSteps = DEFAULT_MAX_STEPS) {
        if (!currentAst) {
            return {
                stepsTaken: 0,
                totalSteps: stepCount,
                raw: '',
                resugared: '',
                isNormalForm: true,
                hitLimit: false,
            };
        }

        let stepsTaken = 0;
        let hitLimit = false;

        while (stepsTaken < maxSteps) {
            if (currentAst.nodeCount() > MAX_NODE_COUNT) {
                hitLimit = true;
                break;
            }
            if (!currentAst.reduce()) {
                break;
            }
            stepsTaken++;
            stepCount++;
        }

        const isNormalForm = !currentAst.hasRedex();
        if (!isNormalForm) {
            hitLimit = true;
        }

        const { raw, resugared } = formatCurrent();

        return {
            stepsTaken,
            totalSteps: stepCount,
            raw,
            resugared,
            isNormalForm,
            hitLimit,
        };
    }

    function reset() {
        currentAst = initialAst ? initialAst.clone() : null;
        stepCount = 0;
        return formatCurrent();
    }

    return {
        env: envSummary,
        targetName: parsed.targetName,
        warnings: [...parsed.warnings],
        get stepCount() {
            return stepCount;
        },
        get isNormalForm() {
            return currentAst ? !currentAst.hasRedex() : true;
        },
        formatCurrent,
        step,
        reduceAll,
        reset,
    };
}

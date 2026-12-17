// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Metatoy LLC

import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { ruleSetHash } from "validonce";
import darkLockup from "./assets/lockup-dark.svg?raw";
import lightLockup from "./assets/lockup-light.svg?raw";
import {
  BACKEND_IDS,
  BACKENDS,
  type BackendId,
  backendInfo,
  FRONTEND_IDS,
  FRONTENDS,
  type FrontendId,
  frameUrl,
} from "./backends";
import { track } from "./analytics";
import { type IssueLite, parseFrameEvent, type RequestRecord } from "./bridge";
import snippets from "./generated/snippets.json";
import { compactRulesLines, type DiffLine, type Kind, type Line, KINDS, prettyLines, ruleDiff, ruleIdOf, ruleRanges } from "./lines";
import { loadRules, type ServerRules, type XValidonce } from "./rules";
import { tint } from "./tint";

const REPO = "https://github.com/metatoy/validonce";
const DOCS = "https://validonce.metatoy.com";
type Theme = "light" | "dark";
type Tab = "rule" | "x" | "response";

// ---------------------------------------------------------------------------
// URL state: ?backend=go&frontend=vue&mode=enforce (mode is left out when it is the default, report)
// ---------------------------------------------------------------------------

/** What the demo server does with a tab whose rules are old (rule-format-v1 "Keeping clients current"). */
type Mode = "report" | "enforce";

interface Selection {
  backend: BackendId;
  frontend: FrontendId;
  mode: Mode;
}

function readSelection(): Selection {
  const p = new URLSearchParams(window.location.search);
  const b = p.get("backend");
  const f = p.get("frontend");
  return {
    backend: (BACKEND_IDS as readonly string[]).includes(b ?? "") ? (b as BackendId) : "fastapi",
    frontend: (FRONTEND_IDS as readonly string[]).includes(f ?? "") ? (f as FrontendId) : "react",
    mode: p.get("mode") === "enforce" ? "enforce" : "report",
  };
}

/**
 * The link "Share this setup" copies: /s/<backend>-<frontend>/, a static page whose share card shows the pair
 * (scripts/share-cards.mjs) and which forwards to /?backend=..&frontend=.. with the rest of the query kept.
 */
function shareUrl(s: Selection): string {
  const u = new URL(window.location.href);
  u.pathname = `/s/${s.backend}-${s.frontend}/`;
  u.search = s.mode === "enforce" ? "?mode=enforce" : "";
  u.hash = "";
  return u.href;
}

/** The playground's own address for a selection: the query form, which the app reads on load. */
function pageUrl(s: Selection): string {
  const u = new URL(window.location.href);
  u.pathname = "/";
  u.search = `?backend=${s.backend}&frontend=${s.frontend}${s.mode === "enforce" ? "&mode=enforce" : ""}`;
  u.hash = "";
  return u.href;
}

/** `sha256-Hj4kQ2…M+M=`: enough to tell two hashes apart; the full one is in the title. */
function shortHash(hash: string): string {
  const b64 = hash.replace(/^sha256-/, "");
  return b64.length > 12 ? `sha256-${b64.slice(0, 6)}…${b64.slice(-4)}` : hash;
}

/**
 * Where "Simulate a rule change" stands. null: not simulated. "changed": simulated, nothing sent
 * yet. Then what the last submit (or the update button) did.
 */
type Outcome =
  | null
  | "changed"
  | "stale-problem"
  | "stale-saved"
  | "recovered"
  | "updated"
  | "saved"
  | "failed";

interface TabRules {
  hash: string;
  rules: XValidonce | null;
}

const STATUS_HEADER = "Validonce-Rules-Status";

function systemTheme(): Theme {
  return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

function storedTheme(): Theme | null {
  try {
    const t = localStorage.getItem("playground-theme");
    return t === "light" || t === "dark" ? t : null;
  } catch (_e) {
    return null;
  }
}

// ---------------------------------------------------------------------------
// The app
// ---------------------------------------------------------------------------

export function App() {
  const [sel, setSel] = useState<Selection>(readSelection);
  // For analytics in the message handler, which is not re-created on every selection change.
  const selRef = useRef(sel);
  selRef.current = sel;
  const interactedRef = useRef(false);
  const [chosenTheme, setChosenTheme] = useState<Theme | null>(storedTheme);
  const [system, setSystem] = useState<Theme>(systemTheme);
  const theme = chosenTheme ?? system;
  const [skip, setSkip] = useState(false);
  const [tab, setTab] = useState<Tab>("rule");
  const [copied, setCopied] = useState(false);

  const [serverIssues, setServerIssues] = useState<IssueLite[]>([]);
  const [request, setRequest] = useState<RequestRecord | null>(null);
  const [loaded, setLoaded] = useState<ServerRules | null>(null);
  const [rulesError, setRulesError] = useState<string | null>(null);
  // "Simulate a rule change": the outcome (null = not simulated), the frame's rules, a load error.
  const [outcome, setOutcome] = useState<Outcome>(null);
  const [tabRules, setTabRules] = useState<TabRules | null>(null);
  const [updateError, setUpdateError] = useState<string | null>(null);
  const simulated = outcome !== null;

  const iframeRef = useRef<HTMLIFrameElement>(null);
  const skipRef = useRef(skip);
  skipRef.current = skip;
  // Where the frame's submit goes: the real route, or the demo route for the chosen mode.
  const route = simulated ? `/contacts/next/${sel.mode}` : "/contacts";
  const routeRef = useRef(route);
  routeRef.current = route;
  const simulatedRef = useRef(simulated);
  simulatedRef.current = simulated;

  // Theme: data-theme on <html> (the CSS also follows the system when nothing is chosen).
  useEffect(() => {
    const root = document.documentElement;
    if (chosenTheme) root.dataset.theme = chosenTheme;
    else delete root.dataset.theme;
  }, [chosenTheme]);
  useEffect(() => {
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const on = () => setSystem(mq.matches ? "dark" : "light");
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, []);
  const toggleTheme = () => {
    const next: Theme = theme === "dark" ? "light" : "dark";
    setChosenTheme(next);
    try {
      localStorage.setItem("playground-theme", next);
    } catch (_e) {
      // private window: the choice just isn't remembered
    }
  };

  // Selection <-> URL.
  const choose = (next: Partial<Selection>) => {
    const merged = { ...sel, ...next };
    window.history.pushState(null, "", pageUrl(merged));
    setSel(merged);
    if (next.backend || next.frontend) track("pg_pick", { backend: merged.backend, frontend: merged.frontend });
  };
  useEffect(() => {
    const on = () => setSel(readSelection());
    window.addEventListener("popstate", on);
    return () => window.removeEventListener("popstate", on);
  }, []);

  // The theme in the URL is only the frame's first paint; changes are sent live (no reload).
  const firstTheme = useRef(theme);
  const src = useMemo(
    () => frameUrl(sel.frontend, sel.backend, firstTheme.current),
    [sel.frontend, sel.backend],
  );
  const frameOrigin = useMemo(() => new URL(src).origin, [src]);

  const themeRef = useRef(theme);
  themeRef.current = theme;
  const post = useCallback(
    (message: Record<string, unknown>) => {
      iframeRef.current?.contentWindow?.postMessage(message, frameOrigin);
    },
    [frameOrigin],
  );
  // The frame's settings: sent when it says it is ready, and again when they change.
  const postSkip = useCallback(() => {
    post({ type: "validonce:set", skipClient: skipRef.current });
    post({ type: "validonce:set", theme: themeRef.current });
    post({ type: "validonce:set", route: routeRef.current });
  }, [post]);

  // A new frame starts clean, with the real rules.
  // biome-ignore lint/correctness/useExhaustiveDependencies: reset when the frame URL changes
  useEffect(() => {
    setServerIssues([]);
    setRequest(null);
    setOutcome(null);
    setTabRules(null);
    setUpdateError(null);
  }, [src]);

  useEffect(() => {
    post({ type: "validonce:set", route });
  }, [route, post]);

  // Messages from the frame: only from our iframe's window and origin.
  useEffect(() => {
    const on = (e: MessageEvent) => {
      if (e.origin !== frameOrigin) return;
      if (e.source !== iframeRef.current?.contentWindow) return;
      const ev = parseFrameEvent(e.data);
      if (!ev) return;
      if (ev.type === "ready") postSkip();
      else if (ev.type === "issues") {
        if (ev.issues.length > 0 && !interactedRef.current) {
          interactedRef.current = true;
          track("pg_interact", { backend: selRef.current.backend, frontend: selRef.current.frontend });
        }
        if (ev.source === "server") setServerIssues(ev.issues);
      } else if (ev.type === "request") {
        track("pg_submit", { backend: selRef.current.backend, frontend: selRef.current.frontend, status: ev.record.status });
        setRequest(ev.record);
        if (!simulatedRef.current) return;
        const r = ev.record;
        const ok = r.status >= 200 && r.status < 300;
        if (/^\s*stale\b/.test(r.responseHeaders[STATUS_HEADER] ?? "")) {
          setOutcome(ok ? "stale-saved" : "stale-problem");
        } else if (ok) {
          setOutcome("saved");
        } else if (r.status === 412) {
          // The frame now recovers; its "rules" message (reason "recovered") says when it is done.
          setOutcome("failed");
        }
      } else if (ev.type === "rules") {
        const rules = ev.rules as XValidonce | null;
        setTabRules({ hash: ev.hash, rules: rules && Array.isArray(rules.rules) ? rules : null });
        if (ev.reason === "recovered" && simulatedRef.current) setOutcome("recovered");
        else if (ev.reason === "updated" && simulatedRef.current) {
          setOutcome("updated");
          setUpdateError(null);
        }
      } else if (ev.type === "rules-error") setUpdateError(ev.message);
    };
    window.addEventListener("message", on);
    return () => window.removeEventListener("message", on);
  }, [frameOrigin, postSkip]);

  // The toggle goes to the frame.
  // biome-ignore lint/correctness/useExhaustiveDependencies: send when the toggle changes
  useEffect(() => {
    postSkip();
  }, [skip, postSkip]);

  useEffect(() => {
    post({ type: "validonce:set", theme });
  }, [theme, post]);

  // x-validonce from the live OpenAPI document (or the translated CRD).
  useEffect(() => {
    let live = true;
    setLoaded(null);
    setRulesError(null);
    loadRules(sel.backend).then(
      (r) => live && setLoaded(r),
      (e: unknown) => live && setRulesError(String(e instanceof Error ? e.message : e)),
    );
    return () => {
      live = false;
    };
  }, [sel.backend]);

  // The numbers: server issues, in the order the server sent them, one per rule id.
  const numbers = useMemo(() => {
    const m = new Map<string, number>();
    for (const i of serverIssues) if (!m.has(i.ruleId)) m.set(i.ruleId, m.size + 1);
    return m;
  }, [serverIssues]);

  // The numbers also go to the frame, by field: the first server issue on a field is the one it shows.
  useEffect(() => {
    const byField: Record<string, number> = {};
    for (const i of serverIssues) {
      const field = i.path[0];
      const n = numbers.get(i.ruleId);
      if (field && n && byField[field] === undefined) byField[field] = n;
    }
    post({ type: "validonce:markers", byField });
  }, [serverIssues, numbers, post]);

  // The server's rules: the real ones, or the next ones once a rule change is simulated.
  const rules = (simulated ? loaded?.next : loaded?.contact) ?? null;
  const serverHash = useMemo(() => {
    try {
      return rules ? ruleSetHash(rules) : null;
    } catch (_e) {
      return null;
    }
  }, [rules]);

  const simulate = () => {
    track("pg_simulate", { backend: sel.backend, frontend: sel.frontend });
    setOutcome("changed");
    setUpdateError(null);
  };
  const undo = () => {
    setOutcome(null);
    setUpdateError(null);
    setServerIssues([]);
    post({ type: "validonce:reset-rules" });
  };
  const updateTab = () => {
    setUpdateError(null);
    post({ type: "validonce:update-rules" });
  };
  // The demo needs the backend's ContactNext rules; the Kubernetes option has no hash support yet.
  const canSimulate = !backendInfo(sel.backend).simulated && Boolean(loaded?.next);

  const kindOf = useMemo(() => {
    const m = new Map<string, string>();
    for (const r of rules?.rules ?? []) m.set(r.id, r.kind);
    return m;
  }, [rules]);

  const backend = backendInfo(sel.backend);
  const frontend = FRONTENDS.find((f) => f.id === sel.frontend) ?? (FRONTENDS[0] as (typeof FRONTENDS)[number]);
  // "React form", but "TanStack Form", not "TanStack Form form".
  const formName = /form$/i.test(frontend.label) ? frontend.label : `${frontend.label} form`;
  const link = shareUrl(sel);
  const shown = link.replace(/^https?:\/\//, "");

  // Share: the system share sheet where there is one (phones), otherwise copy the link.
  const share = async () => {
    const nav = navigator as Navigator & { share?: (d: { title?: string; url?: string }) => Promise<void> };
    if (typeof nav.share === "function" && window.matchMedia("(pointer: coarse)").matches) {
      try {
        await nav.share({ title: "validonce Playground", url: link });
        return;
      } catch (_e) {
        // Cancelled or unavailable: fall back to copying.
      }
    }
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch (_e) {
      window.prompt("Copy this link", link);
    }
  };

  return (
    <div className="page">
      <header className="top">
        <a className="brand" href={REPO} aria-label="validonce">
          <span className="lockup lockup-light" dangerouslySetInnerHTML={{ __html: lightLockup }} />
          <span className="lockup lockup-dark" dangerouslySetInnerHTML={{ __html: darkLockup }} />
        </a>
        <span className="product">Playground</span>
        <nav className="toplinks">
          <button type="button" className="theme" onClick={toggleTheme} data-testid="theme-toggle" aria-label={`Switch to ${theme === "dark" ? "light" : "dark"} theme`}>
            {theme === "dark" ? "☀ Light" : "☾ Dark"}
          </button>
          <a href={REPO}>GitHub</a>
          <a href={DOCS}>Docs</a>
        </nav>
      </header>

      <section className="pickers" aria-label="Pick a backend and a frontend">
        <div className="pickers-head">
          <div className="intro">
            <h2>Write a validation rule once. Watch it run everywhere.</h2>
            <p>
              Pick a server and a client, then fill in the form: every error comes from one rule, written once on the
              server and enforced in the browser.
            </p>
          </div>
          <div className="share">
            <button type="button" className="share-btn" onClick={share} data-testid="copy-link" title={shown}>
              <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M4 12v7a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-7" />
                <path d="M16 6l-4-4-4 4" />
                <path d="M12 2v13" />
              </svg>
              <span aria-live="polite">{copied ? "Link copied" : "Share this setup"}</span>
            </button>
            <code className="sr-only" data-testid="share-url">{shown}</code>
          </div>
        </div>
        <div className="picker-panels">
          <Picker
            title="Backend"
            step="1"
            hint="where the rule is written"
            testId="backend"
            value={sel.backend}
            items={BACKENDS.map((b) => ({ id: b.id, label: b.label, sub: b.sub, tag: b.simulated ? "simulated server" : undefined }))}
            onPick={(id) => choose({ backend: id as BackendId })}
          />
          <Picker
            title="Frontend"
            step="2"
            hint="where the same rule runs"
            testId="frontend"
            value={sel.frontend}
            items={FRONTENDS.map((f) => ({ id: f.id, label: f.label, sub: f.sub }))}
            onPick={(id) => choose({ frontend: id as FrontendId })}
          />
        </div>
      </section>

      <div className="stage">
        <section className="card form-card" aria-label="Contact signup">
          <div className="card-head">
            <h2><span className="pick-step">3</span>Contact signup</h2>
            <span className="pill">{formName} · {backend.label} API</span>
          </div>
          {backend.simulated && (
            <p className="note" data-testid="simulated-note">
              <strong>Simulated.</strong> There is no cluster: a small Node handler runs the CRD's
              rules and answers in the Kubernetes <code>Status</code> shape. CI checks the
              translation against real Kubernetes CEL.
            </p>
          )}
          {simulated && (
            <RuleChangeBanner outcome={outcome} error={updateError} onUndo={undo} onUpdate={updateTab} />
          )}
          {skip && (
            <p className="note ok" data-testid="skip-note">
              <strong>Browser checks are off.</strong> Submit goes to the {backend.label} server. Its
              422 lands on the same fields, numbered to match the response.
            </p>
          )}
          <iframe
            ref={iframeRef}
            className="frame"
            title={`Contact form (${frontend.label}) talking to ${backend.label}`}
            src={src}
            data-testid="frame"
          />
          <label className="skip">
            <input
              type="checkbox"
              role="switch"
              checked={skip}
              onChange={(e) => {
                setSkip(e.target.checked);
                track("pg_skip_checks", { on: e.target.checked });
              }}
              data-testid="skip-toggle"
            />
            <span className="switch" aria-hidden="true" />
            <span>
              <strong>Skip browser checks</strong>
              <small>{skip ? "on · requests go straight to the server" : "off · errors appear as you type"}</small>
            </span>
          </label>
          {canSimulate && (
            <ServerRulesBox
              mode={sel.mode}
              onMode={(mode) => choose({ mode })}
              simulated={simulated}
              onSimulate={simulate}
            />
          )}
        </section>

        <div className="panels">
          <div className="tabs" role="tablist" aria-label="Panels" data-testid="tabs">
            {(
              [
                ["rule", `Rule in ${snippets[backend.id].language}`],
                ["x", "x-validonce"],
                ["response", "Server response"],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={tab === id}
                className={tab === id ? "on" : ""}
                onClick={() => setTab(id)}
                data-testid={`tab-${id}`}
              >
                {label}
              </button>
            ))}
          </div>

          <RulePanel active={tab === "rule"} backend={backend.id} language={snippets[backend.id].language} file={snippets[backend.id].file} code={snippets[backend.id].code} numbers={numbers} kindOf={kindOf} />
          <XPanel
            active={tab === "x"}
            backend={backend.id}
            rules={rules}
            error={rulesError}
            numbers={numbers}
            serverHash={serverHash}
            tab={tabRules}
            simulated={simulated}
          />
          <ResponsePanel active={tab === "response"} request={request} numbers={numbers} />
        </div>
      </div>

      <section className="runit" aria-label="Run it yourself">
        <strong>Run it yourself</strong>
        <a className="btn" href="https://codespaces.new/metatoy/validonce" onClick={() => track("pg_outbound", { target: "codespaces" })}>Open {backend.label} + {frontend.label} in Codespaces</a>
        <a href={`${DOCS}/docs/${backend.doc.replace(/\.md$/, "")}`} onClick={() => track("pg_outbound", { target: "docs" })}>
          {backend.id === "k8s" ? "Kubernetes guide" : `Getting started: ${backend.sub === "Huma" ? "Go" : backend.label}`} →
        </a>
      </section>

      {/* Footer in the style of the docs site (validonce.metatoy.com). */}
      <footer className="site-foot">
        <div className="site-foot-cols">
          <div>
            <h3>Docs</h3>
            <a href={`${DOCS}/docs/how-it-works`}>How it works</a>
            <a href={`${DOCS}/docs/rule-format-v1`}>Rule format v1</a>
            <a href={`${DOCS}/docs/agentic-migration`}>Agentic migration</a>
          </div>
          <div>
            <h3>Project</h3>
            <a href={REPO} onClick={() => track("pg_outbound", { target: "github" })}>GitHub</a>
            <a href={`${REPO}/blob/main/CHANGELOG.md`}>Changelog</a>
            <a href={DOCS}>Docs site</a>
          </div>
          <div>
            <h3>For agents</h3>
            <a href={`${DOCS}/llms.txt`}>llms.txt</a>
            <a href={`${DOCS}/llms-full.txt`}>llms-full.txt</a>
          </div>
        </div>
        <p className="site-foot-copy">Copyright 2026 Metatoy LLC. Apache-2.0.</p>
      </footer>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Pieces
// ---------------------------------------------------------------------------

interface Item {
  id: string;
  label: string;
  sub: string;
  tag?: string;
}

/** Chips on desktop, a select on mobile (the CSS shows one of them). */
function Picker(props: {
  title: string;
  step: string;
  hint: string;
  testId: string;
  value: string;
  items: Item[];
  onPick: (id: string) => void;
}) {
  return (
    <div className="picker">
      <h3>
        <span className="pick-step">{props.step}</span>
        {props.title}
        <span className="hint">{props.hint}</span>
      </h3>
      <div className="chips" role="radiogroup" aria-label={props.title}>
        {props.items.map((it) => (
          <button
            key={it.id}
            type="button"
            role="radio"
            aria-checked={props.value === it.id}
            className={`chip${props.value === it.id ? " on" : ""}`}
            onClick={() => props.onPick(it.id)}
            data-testid={`${props.testId}-${it.id}`}
          >
            <b>{it.label}</b>
            <span>{it.sub}</span>
            {it.tag && <em className="tag">{it.tag}</em>}
          </button>
        ))}
      </div>
      <select
        className="select"
        aria-label={props.title}
        value={props.value}
        onChange={(e) => props.onPick(e.target.value)}
        data-testid={`${props.testId}-select`}
      >
        {props.items.map((it) => (
          <option key={it.id} value={it.id}>
            {it.label} — {it.sub}
            {it.tag ? ` (${it.tag})` : ""}
          </option>
        ))}
      </select>
    </div>
  );
}

function Num({ n }: { n: number | undefined }) {
  return n ? <b className="num" data-testid={`marker-${n}`}>{n}</b> : null;
}

function Code({ lines, numbers }: { lines: Line[]; numbers: Map<string, number> }) {
  return (
    <pre className="code">
      {lines.map((l, i) => {
        const n = l.tag ? numbers.get(l.tag) : undefined;
        // biome-ignore lint/suspicious/noArrayIndexKey: lines are positional
        return (
          <div key={i} className={n ? "ln hit" : "ln"}>
            <span className="gut"><Num n={n} /></span>
            <span className="txt">{tint(l.text)}</span>
          </div>
        );
      })}
    </pre>
  );
}

function Panel(props: { active: boolean; id: string; step?: string; title: string; meta?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className={`card panel${props.active ? " active" : ""}`} data-testid={`panel-${props.id}`} role="tabpanel">
      <div className="card-head">
        <h2>
          {props.step && <span className="pick-step">{props.step}</span>}
          {props.title}
        </h2>
        <span className="meta">{props.meta}</span>
      </div>
      {props.children}
    </section>
  );
}

function RulePanel(props: { active: boolean; backend: BackendId; language: string; file: string; code: string; numbers: Map<string, number>; kindOf: Map<string, string> }) {
  const lines: Line[] = useMemo(() => {
    const raw = props.code.split("\n");
    const out: Line[] = raw.map((text) => ({ text }));
    const ranges = ruleRanges(props.backend, props.code);
    for (const [ruleId] of props.numbers) {
      const k: Kind | undefined = (props.kindOf.get(ruleId) as Kind | undefined) ?? KINDS.find((x) => ruleId.includes(x));
      const r = k ? ranges[k] : undefined;
      if (!r) continue;
      for (let i = r[0]; i <= r[1]; i++) (out[i] as Line).tag = ruleId;
    }
    return out;
  }, [props.backend, props.code, props.numbers, props.kindOf]);
  return (
    <Panel active={props.active} id="rule" step="4" title={`Rule in ${props.language}`} meta={props.file}>
      <Code lines={lines} numbers={props.numbers} />
    </Panel>
  );
}

function RuleChangeBanner(props: { outcome: Outcome; error: string | null; onUndo: () => void; onUpdate: () => void }) {
  const undo = (
    <button type="button" className="link-btn" onClick={props.onUndo} data-testid="undo">
      Undo
    </button>
  );
  const update = (
    <button type="button" className="note-btn" onClick={props.onUpdate} data-testid="update-rules">
      Update this tab's rules
    </button>
  );
  let tone = "new";
  let text: React.ReactNode;
  let action: React.ReactNode = null;
  switch (props.outcome) {
    case "stale-problem":
      tone = "bad";
      text = "The server checked with its newer rules and found a problem the tab didn't know about. It also said this tab's rules are out of date.";
      action = update;
      break;
    case "stale-saved":
      tone = "new";
      text = "The server saved it, and said this tab's rules are out of date.";
      action = update;
      break;
    case "recovered":
      tone = "new";
      text = "The server's rules changed, so this form updated. Your answers are kept. Check the highlighted field and submit again.";
      break;
    case "updated":
      tone = "new";
      text = "This tab now has the server's rules. Your answers are kept, and the new rule is checked as you type.";
      break;
    case "saved":
      tone = "ok";
      text = "Saved. The tab and the server now have the same rules.";
      break;
    case "failed":
      tone = "bad";
      text = "The server refused the old rules (412), and this tab could not load the new ones.";
      break;
    default:
      text = (
        <>
          <strong>The server's rules changed: Canada now needs a postal code.</strong> This tab still has the old
          rules. Submit to see what the server does.
        </>
      );
  }
  return (
    <div className={`note ${tone}`} role="status" data-testid="rule-banner" data-outcome={props.outcome ?? ""}>
      <span>{text}</span>
      {props.error && <span className="note-err" data-testid="update-error"> Could not load the new rules: {props.error}</span>}
      <span className="note-actions">
        {action}
        {undo}
      </span>
    </div>
  );
}

/** Under the form: what the server does with old rules, and the button that changes its rules. */
function ServerRulesBox(props: { mode: Mode; onMode: (m: Mode) => void; simulated: boolean; onSimulate: () => void }) {
  const id = useId();
  return (
    <section className="server-rules" aria-labelledby={`${id}-title`} data-testid="server-rules">
      <h3 id={`${id}-title`}>Server rules</h3>
      <fieldset className="mode">
        <legend>When a tab has old rules, the server should</legend>
        <div className="seg">
          {(
            [
              ["report", "Report"],
              ["enforce", "Enforce"],
            ] as const
          ).map(([value, label]) => (
            <label key={value} className={props.mode === value ? "on" : ""}>
              <input
                type="radio"
                name={`${id}-mode`}
                value={value}
                checked={props.mode === value}
                onChange={() => props.onMode(value)}
                data-testid={`mode-${value}`}
              />
              <span>{label}</span>
            </label>
          ))}
        </div>
      </fieldset>
      <div className="sim">
        {props.simulated ? (
          <p className="sim-done" data-testid="simulated">
            Rule change simulated <span aria-hidden="true">✓</span>
          </p>
        ) : (
          <>
            <button type="button" className="sim-btn" onClick={props.onSimulate} data-testid="simulate" aria-describedby={`${id}-sim-help`}>
              Simulate a rule change
            </button>
            <small id={`${id}-sim-help`}>The server's rules change; this tab keeps the old ones.</small>
          </>
        )}
      </div>
    </section>
  );
}

function HashLine(props: { tab: TabRules | null; server: string | null; simulated: boolean }) {
  if (!props.tab || !props.server) return null;
  const same = props.tab.hash === props.server;
  return (
    <p className="hashline" data-testid="hash-line">
      <span>
        this tab: <code title={props.tab.hash} data-testid="tab-hash">{shortHash(props.tab.hash)}</code>
      </span>
      <span>
        server: <code title={props.server} data-testid="server-hash">{shortHash(props.server)}</code>
      </span>
      {props.simulated && (
        <span className={`hash-badge ${same ? "same" : "stale"}`} data-testid="hash-badge">
          {same ? "same" : "stale"}
        </span>
      )}
    </p>
  );
}

function Diff({ lines }: { lines: DiffLine[] }) {
  return (
    <div className="diff" data-testid="rules-diff">
      <div className="diff-title">This tab ↔ server</div>
      <pre className="code">
        {lines.map((l, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: lines are positional
          <div key={i} className={`ln d-${l.change}`} data-change={l.change}>
            <span className="gut" aria-hidden="true">{l.change === "old" ? "−" : l.change === "new" ? "+" : ""}</span>
            <span className="sr-only">{l.change === "old" ? "this tab: " : l.change === "new" ? "server: " : ""}</span>
            <span className="txt">{l.text}</span>
          </div>
        ))}
      </pre>
    </div>
  );
}

function XPanel(props: {
  active: boolean;
  backend: BackendId;
  rules: XValidonce | null;
  error: string | null;
  numbers: Map<string, number>;
  serverHash: string | null;
  tab: TabRules | null;
  simulated: boolean;
}) {
  const lines = useMemo(
    () => (props.rules ? compactRulesLines(props.rules) : []),
    [props.rules],
  );
  const diff = useMemo(
    () =>
      props.rules && props.tab?.rules && props.tab.hash !== props.serverHash
        ? ruleDiff(props.tab.rules, props.rules)
        : [],
    [props.rules, props.tab, props.serverHash],
  );
  const meta = props.backend === "k8s" ? "translateCrd(contact-crd.json)" : "from the OpenAPI document";
  return (
    <Panel active={props.active} id="x" step="5" title="x-validonce" meta={meta}>
      {props.error ? (
        <p className="empty err" data-testid="x-error">Could not load the rules: {props.error}</p>
      ) : props.rules ? (
        <>
          <HashLine tab={props.tab} server={props.serverHash} simulated={props.simulated} />
          {diff.length > 0 && <Diff lines={diff} />}
          <Code lines={lines} numbers={props.numbers} />
        </>
      ) : (
        <p className="empty">Loading the rules…</p>
      )}
    </Panel>
  );
}

function ResponsePanel(props: { active: boolean; request: RequestRecord | null; numbers: Map<string, number> }) {
  const r = props.request;
  const lines = useMemo(() => (r ? prettyLines(r.body, ruleIdOf) : []), [r]);
  const sent = r ? Object.entries(r.requestHeaders) : [];
  const got = r ? Object.entries(r.responseHeaders) : [];
  return (
    <Panel
      active={props.active}
      id="response"
      step="6"
      title="Server response"
      meta={r && <span className={`status s${r.status >= 400 || r.status === 0 ? "bad" : "ok"}`} data-testid="status">{r.status || "network error"}</span>}
    >
      {r ? (
        <>
          <p className="reqline" data-testid="request-line">{r.method} {r.url.replace(/^https?:\/\//, "")} · {r.ms} ms</p>
          {(sent.length > 0 || got.length > 0) && (
            <dl className="headers" data-testid="headers">
              {sent.map(([k, v]) => (
                <div key={`s-${k}`} data-testid="sent-header">
                  <dt>{k}:</dt> <dd>{v}</dd> <span className="hdir">sent</span>
                </div>
              ))}
              {got.map(([k, v]) => (
                <div key={`g-${k}`} data-testid={`got-header-${k.toLowerCase()}`}>
                  <dt>{k}:</dt> <dd>{v}</dd> <span className="hdir">received</span>
                </div>
              ))}
            </dl>
          )}
          <Code lines={lines} numbers={props.numbers} />
        </>
      ) : (
        <p className="empty">Submit the form (with “Skip browser checks” on) to see the server's answer.</p>
      )}
    </Panel>
  );
}

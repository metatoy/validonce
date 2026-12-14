// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Metatoy LLC

// `<validonce-form>`: wraps a slotted <form> and attaches rules to it. Importing this
// module defines nothing; call `defineValidonceForm()` in the browser.

import { type Attached, attachRules, type RulesInput } from "./dom";
import { rulesHeader as headerFor } from "./live";
import type { Catalog } from "./messages";
import { rulesFromOpenApi } from "./openapi";
import { parseRuleSet } from "./parse";
import { staleRulesFrom } from "./server-errors";
import type { RuleSet } from "./types";

export interface ValidonceFormElement extends HTMLElement {
  /** Rules to apply; setting it (re)attaches to the slotted form. */
  rules: RulesInput | null;
  messages: Catalog | undefined;
  validate(): ReturnType<Attached["validate"]> | undefined;
  applyServerErrors(body: unknown): Record<string, string>;
  /** The `Validonce-Rules` header for the current rules (`{}` before rules load). */
  rulesHeader(): Record<string, string>;
  /**
   * After a stale-rules 412: take the rules from the body, or refetch `rules-url`, then re-check the
   * form as it is (values kept) and show the errors. Resolves true when the rules changed.
   */
  recoverStaleRules(body: unknown): Promise<boolean>;
}

function asSet(rules: RulesInput): RuleSet {
  return Array.isArray(rules)
    ? { version: 1, rules: rules as RuleSet["rules"] }
    : (rules as RuleSet);
}

/**
 * Register the element (default tag `validonce-form`). Rules come from the `rules` property,
 * or from the `rules-url` attribute: a rules document, or an OpenAPI document together with
 * a `schema` attribute naming the component schema (e.g. `schema="Signup"`).
 */
export function defineValidonceForm(tag = "validonce-form"): void {
  if (customElements.get(tag)) return;
  class Element extends HTMLElement {
    static observedAttributes = [
      "rules-url",
      "schema",
      "reveal",
      "mark-required",
      "native-required",
      "announce-required",
      "focus-invalid",
      "required",
    ];
    // Rules assigned through the property win over rules fetched from `rules-url`.
    #own: RulesInput | null = null;
    #fetched: RulesInput | null = null;
    #messages: Catalog | undefined;
    #attached: Attached | undefined;
    #token = 0;

    get rules(): RulesInput | null {
      return this.#own ?? this.#fetched;
    }
    set rules(v: RulesInput | null) {
      this.#token++; // a pending rules-url fetch must not overwrite what the caller set
      this.#own = v;
      if (v === null && this.isConnected) void this.#load();
      else this.#bind();
    }
    get messages(): Catalog | undefined {
      return this.#messages;
    }
    set messages(v: Catalog | undefined) {
      this.#messages = v;
      this.#bind();
    }

    connectedCallback(): void {
      if (this.#own) this.#bind();
      else void this.#load();
    }
    disconnectedCallback(): void {
      this.#attached?.detach();
      this.#attached = undefined;
    }
    attributeChangedCallback(name: string): void {
      if (!this.isConnected) return;
      if (name === "rules-url" || name === "schema") {
        if (!this.#own) void this.#load();
      } else {
        this.#bind(); // an option changed: attach again with it
      }
    }

    validate() {
      return this.#attached?.validate();
    }
    applyServerErrors(body: unknown): Record<string, string> {
      return this.#attached?.applyServerErrors(body) ?? {};
    }
    rulesHeader(): Record<string, string> {
      const rules = this.rules;
      return rules ? headerFor(asSet(rules)) : {};
    }
    async recoverStaleRules(body: unknown): Promise<boolean> {
      const stale = staleRulesFrom(body);
      if (!stale) return false;
      const before = this.rulesHeader();
      if (stale.rules !== undefined) {
        const next = parseRuleSet(stale.rules);
        if (this.#own) this.#own = next;
        else this.#fetched = next;
        this.#bind();
      } else if (!this.#own) {
        await this.#load(true);
      } else {
        return false;
      }
      this.#attached?.validate();
      return JSON.stringify(this.rulesHeader()) !== JSON.stringify(before);
    }

    #bind(): void {
      this.#attached?.detach();
      this.#attached = undefined;
      const form = this.querySelector("form");
      const rules = this.#own ?? this.#fetched;
      if (!form || !rules || !this.isConnected) return;
      const flag = (attr: string): boolean | undefined => {
        const v = this.getAttribute(attr);
        return v === null ? undefined : v !== "false";
      };
      const reveal = this.getAttribute("reveal");
      this.#attached = attachRules(form, rules, {
        messages: this.#messages,
        reveal: reveal === "input" || reveal === "blur" ? reveal : undefined,
        markRequired: flag("mark-required"),
        nativeRequired: flag("native-required"),
        announceRequired: flag("announce-required"),
        focusInvalid: flag("focus-invalid"),
        required: (this.getAttribute("required") ?? "")
          .split(",")
          .map((n) => n.trim())
          .filter((n) => n !== ""),
      });
      this.dispatchEvent(new CustomEvent("validonce-ready"));
    }

    async #load(fresh = false): Promise<void> {
      const url = this.getAttribute("rules-url");
      const mine = ++this.#token;
      this.#fetched = null;
      this.#bind(); // drop the old URL's rules while the new ones load
      if (!url) return;
      try {
        const doc: unknown = await (
          await fetch(url, fresh ? { cache: "no-store" } : {})
        ).json();
        if (mine !== this.#token) return;
        const schema = this.getAttribute("schema");
        const set = schema ? rulesFromOpenApi(doc, schema) : parseRuleSet(doc);
        if (!set) throw new Error(`no x-validonce rules for ${schema}`);
        this.#fetched = set;
        this.#bind();
      } catch (e) {
        this.dispatchEvent(new CustomEvent("validonce-error", { detail: e }));
      }
    }
  }
  customElements.define(tag, Element);
}

// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Metatoy LLC

import { Component, inject, signal } from "@angular/core";
import type { LiveRules } from "validonce";
import { requiredFromOpenApi, rulesFromOpenApi } from "validonce/openapi";
import {
  announceReady,
  applyTheme,
  fetchOpenApi,
  holdRules,
  readParams,
} from "validonce-playground-frame-shared";
import { ContactForm, RulesStore } from "./contact-form";

@Component({
  selector: "app-root",
  imports: [ContactForm],
  template: `
    <main>
      @if (loadError(); as err) {
        <p class="load-error" data-testid="load-error">{{ err }}</p>
      }
      @if (rules()) {
        <app-contact-form [api]="params.api" />
      } @else if (!loadError()) {
        <p>Loading rules…</p>
      }
    </main>
  `,
})
export class App {
  protected readonly params = readParams();
  protected readonly rules = signal<LiveRules | null>(null);
  private readonly store = inject(RulesStore);
  protected readonly loadError = signal<string | null>(null);

  constructor() {
    applyTheme(this.params.theme);
    fetchOpenApi(this.params)
      .then((doc) => {
        const rs = rulesFromOpenApi(doc, this.params.schema);
        if (!rs) throw new Error(`no x-validonce rules for ${this.params.schema}`);
        const live = holdRules(rs, this.params);
        this.store.required.set(requiredFromOpenApi(doc, this.params.schema));
        this.store.rules.set(live);
        this.rules.set(live);
        announceReady("angular");
      })
      .catch((e: unknown) => this.loadError.set(String(e)));
  }
}

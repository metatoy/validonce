// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Metatoy LLC

import { Component, inject, Injectable, signal, viewChild } from "@angular/core";
import {
  AbstractControl,
  FormControl,
  FormGroup,
  ReactiveFormsModule,
  ValidationErrors,
  Validators,
} from "@angular/forms";
import type { RuleSet } from "validonce";
import {
  validonceGroupValidator,
} from "validonce/angular";
import {
  SERVER_ERROR_KEY,
  VALIDONCE_DIRECTIVES,
  ValidonceFormDirective,
  type ValidonceA11yOptions,
} from "validonce/angular-a11y";
import { fieldErrorsFromIssues, issuesFromResponse } from "validonce/server-errors";

export const messages: Record<string, string> = {
  "rules.company_required": "Company is required on the Pro plan",
  "rules.end_after_start": "End date must be on or after the start date",
  "rules.quantity_min": "Quantity must be at least {min}",
};

// Default: same-origin `/api`, proxied to the chosen backend by proxy.conf.mjs. `?api=http://host:port`
// still points the form at a backend directly.
export const api = (new URLSearchParams(window.location.search).get("api") ?? "/api").replace(/\/$/, "");

/** Holds the server's rules; set once the OpenAPI document has loaded. */
@Injectable({ providedIn: "root" })
export class RulesStore {
  readonly rules = signal<RuleSet | null>(null);
  /** The fields the schema always requires, from its OpenAPI `required` list. */
  readonly required = signal<string[]>([]);
}

/** A field check that carries its own message (any error value with a string `message` is shown). */
const needed =
  (message: string) =>
  (c: AbstractControl): ValidationErrors | null =>
    Validators.required(c) ? { required: { message } } : null;

@Component({
  selector: "app-signup-form",
  imports: [ReactiveFormsModule, VALIDONCE_DIRECTIVES],
  templateUrl: "./signup-form.html",
  styleUrl: "./signup-form.css",
})
export class SignupForm {
  protected readonly rules = inject(RulesStore).rules;
  protected readonly skipClient = signal(false);
  protected readonly saved = signal(false);
  private readonly validonce = viewChild.required(ValidonceFormDirective);

  /** Ids `error-company` and so on; labels for "Company is now required." */
  protected readonly a11y: ValidonceA11yOptions = {
    idPrefix: "error",
    // Always required by the schema: marked from the start. Set before this form is created.
    required: inject(RulesStore).required(),
    labels: {
      plan: "Plan",
      company: "Company",
      email: "Email",
      start: "Start date",
      end: "End date",
      quantity: "Quantity",
    },
  };

  protected readonly form = new FormGroup(
    {
      plan: new FormControl<"free" | "pro">("free", { nonNullable: true }),
      company: new FormControl("", { nonNullable: true }),
      email: new FormControl("", {
        nonNullable: true,
        validators: [
          needed("Email is required"),
          (c) => (Validators.email(c) ? { email: { message: "Enter a valid email" } } : null),
        ],
      }),
      start: new FormControl("", { nonNullable: true, validators: [needed("Start date is required")] }),
      end: new FormControl("", { nonNullable: true }),
      quantity: new FormControl<number | null>(1, [needed("Quantity is required")]),
    },
    // The cross-field rules come from the server's OpenAPI document.
    { validators: validonceGroupValidator(() => this.rules() ?? [], { messages }) },
  );

  protected onSkip(e: Event) {
    this.skipClient.set((e.target as HTMLInputElement).checked);
  }

  protected async submit() {
    this.saved.set(false);
    // "Skip browser checks" sends whatever is in the form, so the server's 422 can be seen.
    if (this.skipClient() || this.form.valid) await this.post();
  }

  private async post() {
    const v = this.form.getRawValue();
    const body = {
      ...v,
      company: v.company === "" ? null : v.company,
      end: v.end === "" ? null : v.end,
    };
    const res = await fetch(`${api}/signups`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    if (res.ok) {
      this.saved.set(true);
      return;
    }
    const json: unknown = await res.json().catch(() => null);
    const errors = fieldErrorsFromIssues(issuesFromResponse(json), messages);
    for (const [name, text] of Object.entries(errors)) {
      const control = this.form.get(name);
      // A `server` error is shown at once; the next edit clears it.
      control?.setErrors({ ...(control.errors ?? {}), [SERVER_ERROR_KEY]: text });
    }
    this.validonce().focusFirstInvalid();
  }
}

// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Metatoy LLC

import {
  Component,
  computed,
  DestroyRef,
  effect,
  Injectable,
  inject,
  input,
  signal,
} from "@angular/core";
import { FormField, form, validateStandardSchema } from "@angular/forms/signals";
import type { Issue, LiveRules } from "validonce";
import { withRules } from "validonce/zod";
import {
  baseSchema,
  COUNTRIES,
  clientIssues,
  defaultValues,
  entriesByField,
  FIELDS,
  type Field,
  type FormValues,
  LABELS,
  messages,
  onSet,
  reportIssues,
  submitContact,
  toBody,
  touch,
} from "validonce-playground-frame-shared";
import { z } from "zod";
import { FieldErrors } from "./field-errors";

/** Holds the live rules; set before the form is created, because the form's schema needs them at once. */
@Injectable({ providedIn: "root" })
export class RulesStore {
  readonly rules = signal<LiveRules | null>(null);
}

@Component({
  selector: "app-contact-form",
  imports: [FormField, FieldErrors],
  templateUrl: "./contact-form.html",
})
export class ContactForm {
  private readonly store = inject(RulesStore);
  protected readonly rules = computed(() => {
    const r = this.store.rules();
    if (!r) throw new Error("rules not loaded");
    return r;
  });
  /** Bumped when the live rules are swapped (the LiveRules object itself stays the same). */
  private readonly version = signal(0);
  readonly api = input.required<string>();

  protected readonly labels = LABELS;
  protected readonly countries = COUNTRIES;
  protected readonly skipClient = signal(false);
  protected readonly saved = signal(false);
  private readonly submitted = signal(false);
  private readonly touched = signal<Set<string>>(new Set());
  private readonly server = signal<Issue[]>([]);

  protected readonly model = signal<FormValues>({ ...defaultValues });

  protected readonly f = form(this.model, (p) => {
    // The inputs hold text; the schema wants null for an empty optional field.
    const schema = z.preprocess(
      (v) => toBody(v as FormValues),
      withRules(baseSchema, this.rules(), { messages }),
    );
    validateStandardSchema(p, schema as never);
  });

  protected readonly entries = computed(() => {
    this.version();
    const primary: Partial<Record<Field, string>> = {};
    for (const name of FIELDS) {
      const shown = this.submitted() || this.touched().has(name);
      const msg = this.f[name]()
        .errors()
        .find((e) => e.message)?.message;
      if (shown && msg) primary[name] = msg;
    }
    return entriesByField({
      rules: this.rules(),
      values: this.model(),
      primary,
      touched: this.touched(),
      submitted: this.submitted(),
      server: this.server(),
    });
  });

  constructor() {
    onSet((v) => this.skipClient.set(v));
    effect(() => {
      this.version();
      reportIssues("client", clientIssues(this.rules(), this.model()));
    });
    // New rules: the schema reads them on every run, so hand the form the same values again to
    // re-check them. Nothing the user typed changes.
    const stop = this.rules().subscribe(() => {
      this.version.update((v) => v + 1);
      this.model.set({ ...this.model() });
    });
    inject(DestroyRef).onDestroy(stop);
  }

  protected edited(name: Field) {
    this.touched.set(touch(this.touched(), name, this.rules()));
    this.server.set([]);
    this.saved.set(false);
  }

  protected onSkip(e: Event) {
    this.skipClient.set((e.target as HTMLInputElement).checked);
  }

  protected async submit(e: Event) {
    e.preventDefault();
    this.saved.set(false);
    this.submitted.set(true);
    if (this.skipClient() || this.f().valid()) await this.post();
  }

  private async post() {
    const res = await submitContact(this.api(), this.model(), this.rules());
    this.server.set(res.issues);
    this.saved.set(res.ok);
  }
}

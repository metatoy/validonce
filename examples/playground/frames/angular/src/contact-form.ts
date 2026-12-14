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
  viewChild,
} from "@angular/core";
import {
  type AbstractControl,
  FormControl,
  FormGroup,
  ReactiveFormsModule,
  type ValidationErrors,
  type ValidatorFn,
} from "@angular/forms";
import type { Issue, LiveRules } from "validonce";
import {
  validonceGroupValidator,
} from "validonce/angular";
import {
  controlErrorMessage,
  SERVER_ERROR_KEY,
  VALIDONCE_DIRECTIVES,
  type ValidonceA11yOptions,
  ValidonceFormDirective,
} from "validonce/angular-a11y";
import { formatMessage } from "validonce/messages";
import {
  baseSchema,
  COUNTRIES,
  clientIssues,
  defaultValues,
  EMAIL_MESSAGE,
  entriesByField,
  FIELDS,
  type Field,
  type FormValues,
  LABELS,
  messages,
  onSet,
  PHONE_MESSAGE,
  PHONE_PATTERN,
  reportIssues,
  submitContact,
  touch,
} from "validonce-playground-frame-shared";
import { FieldErrors } from "./field-errors";

/** Holds the live rules; set before the form is created, because the form's validator needs them at once. */
@Injectable({ providedIn: "root" })
export class RulesStore {
  readonly rules = signal<LiveRules | null>(null);
  /** The fields the schema always requires, from its OpenAPI `required` list. */
  readonly required = signal<string[]>([]);
}

/** A field rule (email format, phone pattern) that carries its message. */
function fieldRule(test: (v: string) => boolean, message: string): ValidatorFn {
  return (c: AbstractControl): ValidationErrors | null => {
    const v = typeof c.value === "string" ? c.value.trim() : "";
    return v === "" || test(v) ? null : { field: { message } };
  };
}

@Component({
  selector: "app-contact-form",
  imports: [ReactiveFormsModule, VALIDONCE_DIRECTIVES, FieldErrors],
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
  /** Bumped on every form event, so the computed views below re-read the form. */
  private readonly tick = signal(0);
  /** A new array per swap, so `[validonceForm]` sees the change and re-reads without announcing. */
  protected readonly ruleList = computed(() => {
    this.version();
    return [...this.rules().rules];
  });
  readonly api = input.required<string>();
  private readonly validonce = viewChild.required(ValidonceFormDirective);

  protected readonly labels = LABELS;
  protected readonly countries = COUNTRIES;
  /** Error wrappers keep the ids `error-wrap-<field>`; labels are for "Email is now required." */
  protected readonly a11y: ValidonceA11yOptions = {
    idPrefix: "error-wrap",
    labels: LABELS,
    required: this.store.required(),
  };
  protected readonly skipClient = signal(false);
  protected readonly saved = signal(false);
  private readonly submitted = signal(false);
  private readonly touched = signal<Set<string>>(new Set());
  private readonly server = signal<Issue[]>([]);

  protected readonly form = new FormGroup(
    {
      email: new FormControl(defaultValues.email, {
        nonNullable: true,
        validators: [
          fieldRule((v) => baseSchema.shape.email.safeParse(v).success, EMAIL_MESSAGE),
        ],
      }),
      phone: new FormControl(defaultValues.phone, {
        nonNullable: true,
        validators: [fieldRule((v) => PHONE_PATTERN.test(v), PHONE_MESSAGE)],
      }),
      street: new FormControl(defaultValues.street, { nonNullable: true }),
      city: new FormControl(defaultValues.city, { nonNullable: true }),
      postalCode: new FormControl(defaultValues.postalCode, { nonNullable: true }),
      country: new FormControl(defaultValues.country, { nonNullable: true }),
      availableFrom: new FormControl(defaultValues.availableFrom, { nonNullable: true }),
      availableTo: new FormControl(defaultValues.availableTo, { nonNullable: true }),
    },
    // The cross-field rules, read on every run so a rules swap takes effect.
    { validators: validonceGroupValidator(() => this.rules(), { messages }) },
  );

  private values(): FormValues {
    return this.form.getRawValue() as FormValues;
  }

  protected readonly entries = computed(() => {
    this.version();
    this.tick();
    const primary: Partial<Record<Field, string>> = {};
    for (const name of FIELDS) {
      const { [SERVER_ERROR_KEY]: _server, ...own } = this.form.controls[name].errors ?? {};
      const msg = controlErrorMessage(own);
      // The form's own message shows once the user left the field or submitted.
      if (msg && (this.submitted() || this.touched().has(name))) primary[name] = msg;
    }
    return entriesByField({
      rules: this.rules(),
      values: this.values(),
      primary,
      touched: this.touched(),
      submitted: this.submitted(),
      server: this.server(),
    });
  });

  constructor() {
    onSet((v) => this.skipClient.set(v));
    const events = this.form.events.subscribe(() => this.tick.update((n) => n + 1));
    effect(() => {
      this.version();
      this.tick();
      reportIssues("client", clientIssues(this.rules(), this.values()));
    });
    // New rules: the group validator reads them on every run, so check the form again. Nothing the
    // user typed changes.
    const stop = this.rules().subscribe(() => {
      this.version.update((v) => v + 1);
      this.form.updateValueAndValidity();
    });
    inject(DestroyRef).onDestroy(() => {
      stop();
      events.unsubscribe();
    });
  }

  /** The user left a field: it and the fields whose rules read it show their errors. */
  protected blurred(name: Field) {
    const next = touch(this.touched(), name, this.rules());
    for (const f of next) this.form.get(f)?.markAsTouched();
    this.touched.set(next);
  }

  protected edited() {
    this.clearServerErrors();
    this.server.set([]);
    this.saved.set(false);
  }

  /** An edit clears the server's errors on every field, as the server list is cleared. */
  private clearServerErrors() {
    for (const control of Object.values(this.form.controls)) {
      const { [SERVER_ERROR_KEY]: gone, ...rest } = control.errors ?? {};
      if (gone !== undefined) {
        control.setErrors(Object.keys(rest).length > 0 ? rest : null);
      }
    }
  }

  protected onSkip(e: Event) {
    this.skipClient.set((e.target as HTMLInputElement).checked);
  }

  protected async submit() {
    this.saved.set(false);
    this.submitted.set(true);
    if (this.skipClient() || this.form.valid) await this.post();
  }

  private async post() {
    const res = await submitContact(this.api(), this.values(), this.rules());
    this.server.set(res.issues);
    this.saved.set(res.ok);
    // A `server` error on the control is shown at once and clears on the next edit.
    for (const issue of res.issues) {
      const control = this.form.get(issue.path.join("."));
      if (!control) continue;
      control.setErrors({
        ...(control.errors ?? {}),
        [SERVER_ERROR_KEY]: formatMessage(issue, messages, this.rules().rules),
      });
    }
    if (res.issues.length > 0) this.validonce().focusFirstInvalid();
  }
}

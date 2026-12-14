<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- Copyright 2026 Metatoy LLC -->
<script setup lang="ts">
import { ref } from "vue";
import { useForm } from "vee-validate";
import type { RuleSet } from "validonce";
import type { Catalog } from "validonce/messages";
import { fieldErrorsFromIssues, issuesFromResponse } from "validonce/server-errors";
import { visuallyHiddenStyle } from "validonce/a11y";
import { toVeeSchema, useValidonceA11y, watchDependents } from "validonce/vue";
import { withRules } from "validonce/zod";
import { z } from "zod";
import { api } from "./api";

const props = defineProps<{ rules: RuleSet; required: string[] }>();

const messages: Catalog = {
  "rules.company_required": "Company is required on the Pro plan",
  "rules.end_after_start": "End date must be on or after the start date",
  "rules.quantity_min": "Quantity must be at least {min}",
};

const baseSchema = z.object({
  plan: z.enum(["free", "pro"]),
  company: z.string().nullable(),
  email: z.string().min(1, "Email is required").email("Enter a valid email"),
  start: z.string().min(1, "Start date is required"),
  end: z.string().nullable(),
  quantity: z.number("Quantity is required"),
});
type FormValues = z.input<typeof baseSchema>;
type Field = keyof FormValues;

const schema = withRules(baseSchema, props.rules, { messages });

const form = useForm<FormValues>({
  validationSchema: toVeeSchema(schema),
  initialValues: {
    plan: "free",
    company: null,
    email: "",
    start: "",
    end: null,
    quantity: 1,
  },
});
const { values, errors, setFieldValue, handleSubmit } = form;
// Changing one field re-checks the fields whose rules read it.
watchDependents(form, props.rules);

const skipClient = ref(false);
const saved = ref(false);
const serverErrors = ref<Record<string, string>>({});

// Required state, error timing (after blur or a submit), aria wiring and the status region.
// idPrefix "error" gives the error elements the ids error-company and so on.
const a11y = useValidonceA11y(props.rules, form, {
  idPrefix: "error",
  // The fields the schema always requires, marked from the start.
  required: props.required,
  labels: { plan: "Plan", company: "Company", email: "Email", start: "Start date", end: "End date", quantity: "Quantity" },
  serverErrors,
});

async function post(body: unknown) {
  saved.value = false;
  serverErrors.value = {};
  const res = await fetch(`${api}/signups`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (res.ok) {
    saved.value = true;
    return;
  }
  const json: unknown = await res.json().catch(() => null);
  serverErrors.value = fieldErrorsFromIssues(issuesFromResponse(json), messages, props.rules);
  await a11y.focusFirstInvalid();
}

const onValid = handleSubmit((v) => post(v), a11y.onInvalidSubmit);
// "Skip browser checks" sends whatever is in the form, so the server's 422 can be seen.
function onSubmit(e: Event) {
  if (skipClient.value) void post(values);
  else void onValid(e);
}


// Blank inputs become null (or NaN for the number) so the Zod type check passes through to the rules.
const text = (e: Event) => (e.target as HTMLInputElement).value;
const nullable = (e: Event) => text(e) || null;
const num = (e: Event) => (text(e) === "" ? Number.NaN : Number(text(e)));
</script>

<template>
  <form novalidate @submit.prevent="onSubmit">
    <label>
      Plan
      <select
        data-testid="plan"
        v-bind="a11y.field('plan')"
        :value="values.plan"
        @change="setFieldValue('plan', text($event) as FormValues['plan'])"
      >
        <option value="free">free</option>
        <option value="pro">pro</option>
      </select>
    </label>
    <p v-bind="a11y.error('plan')" class="error" data-testid="error-plan" :data-empty="!a11y.state('plan').message || undefined">{{ a11y.state("plan").message }}</p>
    <label>
      Company
      <input
        data-testid="company"
        v-bind="a11y.field('company')"
        :value="values.company ?? ''"
        @input="setFieldValue('company', nullable($event))"
      />
    </label>
    <p v-bind="a11y.error('company')" class="error" data-testid="error-company" :data-empty="!a11y.state('company').message || undefined">{{ a11y.state("company").message }}</p>
    <label>
      Email
      <input
        data-testid="email"
        v-bind="a11y.field('email')"
        :value="values.email"
        @input="setFieldValue('email', text($event))"
      />
    </label>
    <p v-bind="a11y.error('email')" class="error" data-testid="error-email" :data-empty="!a11y.state('email').message || undefined">{{ a11y.state("email").message }}</p>
    <label>
      Start date
      <input
        type="date"
        data-testid="start"
        v-bind="a11y.field('start')"
        :value="values.start"
        @input="setFieldValue('start', text($event))"
      />
    </label>
    <p v-bind="a11y.error('start')" class="error" data-testid="error-start" :data-empty="!a11y.state('start').message || undefined">{{ a11y.state("start").message }}</p>
    <label>
      End date
      <input
        type="date"
        data-testid="end"
        v-bind="a11y.field('end')"
        :value="values.end ?? ''"
        @input="setFieldValue('end', nullable($event))"
      />
    </label>
    <p v-bind="a11y.error('end')" class="error" data-testid="error-end" :data-empty="!a11y.state('end').message || undefined">{{ a11y.state("end").message }}</p>
    <label>
      Quantity
      <input
        type="number"
        data-testid="quantity"
        v-bind="a11y.field('quantity')"
        :value="Number.isNaN(values.quantity) ? '' : values.quantity"
        @input="setFieldValue('quantity', num($event))"
      />
    </label>
    <p v-bind="a11y.error('quantity')" class="error" data-testid="error-quantity" :data-empty="!a11y.state('quantity').message || undefined">{{ a11y.state("quantity").message }}</p>
    <label class="check">
      <input type="checkbox" data-testid="skip-client" v-model="skipClient" />
      Skip browser checks
    </label>
    <button type="submit" data-testid="submit">Sign up</button>
    <p v-if="saved" data-testid="result">Saved</p>
    <div v-bind="a11y.status.value.props" data-testid="status" :style="visuallyHiddenStyle">{{ a11y.status.value.text }}</div>
  </form>
</template>

// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Metatoy LLC

// VeeValidate helpers. `vue` and `vee-validate` are optional peer dependencies: this module
// imports only `vue` (for `watch`); vee-validate is matched structurally.

import {
  type ComputedRef,
  computed,
  type MaybeRefOrGetter,
  nextTick,
  reactive,
  shallowRef,
  toValue,
  type WatchHandle,
  watch,
} from "vue";
import {
  type A11yOptions,
  createRequiredTracker,
  type ErrorAttributes,
  errorId,
  errorProps,
  type FieldAttributes,
  type FieldState,
  fieldA11y,
  revealed,
  type StatusAttributes,
  statusProps,
} from "./a11y";
import { dependentFields, type RulesLike } from "./deps";
import type { RequiredGroup, RequiredState } from "./evaluate";
import { ruleFields } from "./fields";
import type { Rule } from "./types";

export { dependentFields };

// ---------------------------------------------------------------------------
// Schema adapter (vee-validate 4.x)
// ---------------------------------------------------------------------------

/** The part of Standard Schema (https://standardschema.dev) this module reads. */
export interface StandardSchemaLike<TInput = unknown, TOutput = TInput> {
  readonly "~standard": {
    readonly validate: (
      value: unknown,
    ) => StandardResult<TOutput> | Promise<StandardResult<TOutput>>;
    readonly types?: { readonly input: TInput; readonly output: TOutput };
  };
}

type StandardResult<TOutput> =
  | { readonly value: TOutput; readonly issues?: undefined }
  | {
      readonly issues: ReadonlyArray<{
        readonly message: string;
        readonly path?: ReadonlyArray<
          PropertyKey | { readonly key: PropertyKey }
        >;
      }>;
    };

/** vee-validate 4's `TypedSchema` (structural; `__type` is its brand). */
export interface VeeTypedSchema<TInput = unknown, TOutput = TInput> {
  __type: "VVTypedSchema";
  parse(values: TInput): Promise<{
    value?: TOutput;
    errors: { path?: string; errors: string[] }[];
  }>;
}

/** A Standard Schema issue path as vee-validate's path string: `a.b`, `items[1].end`. */
export function veePath(
  path: ReadonlyArray<PropertyKey | { readonly key: PropertyKey }> | undefined,
): string {
  let out = "";
  for (const seg of path ?? []) {
    const key = typeof seg === "object" ? seg.key : seg;
    if (typeof key === "number") out += `[${key}]`;
    else out += out ? `.${String(key)}` : String(key);
  }
  return out;
}

/**
 * Adapt a Standard Schema (a Zod 4 schema, with or without `withRules`) to
 * vee-validate 4's `validationSchema`. vee-validate 5 accepts Standard Schema
 * directly, so this is not needed there.
 *
 * Every issue is kept: issues on the same path are grouped, in order.
 */
export function toVeeSchema<TInput = unknown, TOutput = TInput>(
  schema: StandardSchemaLike<TInput, TOutput>,
): VeeTypedSchema<TInput, TOutput> {
  return {
    __type: "VVTypedSchema",
    async parse(values) {
      const result = await schema["~standard"].validate(values);
      if (!result.issues) return { value: result.value, errors: [] };
      const byPath = new Map<string, string[]>();
      for (const issue of result.issues) {
        const path = veePath(issue.path);
        const list = byPath.get(path) ?? [];
        list.push(issue.message);
        byPath.set(path, list);
      }
      return {
        errors: [...byPath].map(([path, errors]) => ({ path, errors })),
      };
    },
  };
}

// ---------------------------------------------------------------------------
// Dependent fields
// ---------------------------------------------------------------------------

/** What `watchDependents` needs from `useForm()`'s return value. */
export interface DependentsForm {
  values: Record<string, unknown>;
  validateField(name: never): Promise<unknown>;
}

function getPath(obj: unknown, path: string): unknown {
  let cur = obj;
  for (const part of path.split(/[.[\]]+/).filter(Boolean)) {
    if (typeof cur !== "object" || cur === null) return undefined;
    cur = (cur as Record<string, unknown>)[part];
  }
  return cur;
}

/**
 * Re-validate the fields whose rules read a field when that field changes
 * (`plan` changes -> `company` is checked again; `start` changes -> `end`).
 * Call it once, in `setup()`, next to `useForm`:
 *
 *   const form = useForm({ validationSchema: toVeeSchema(schema) });
 *   watchDependents(form, rules);
 *
 * Returns a function that stops the watchers (they stop with the component anyway).
 */
export function watchDependents(
  form: DependentsForm,
  rules: RulesLike,
): () => void {
  const handles: WatchHandle[] = [];
  for (const [field, dependents] of Object.entries(dependentFields(rules))) {
    handles.push(
      watch(
        () => getPath(form.values, field),
        () => {
          for (const dep of dependents) void form.validateField(dep as never);
        },
        // Deep: an array field changed in place (push, splice, an indexed set) must
        // re-check too, since `present` / `absent` read whether it is empty.
        { deep: true },
      ),
    );
  }
  return () => {
    for (const h of handles) h.stop();
  };
}

// ---------------------------------------------------------------------------
// Accessibility
// ---------------------------------------------------------------------------

/** What `useValidonceA11y` needs from `useForm()`'s return value. */
export interface A11yForm {
  values: Record<string, unknown>;
  errors: { readonly value: Partial<Record<string, string | undefined>> };
  submitCount: { readonly value: number };
  isFieldTouched(name: never): boolean;
  setFieldTouched(name: never, touched: boolean): void;
}

export interface VueA11yOptions extends A11yOptions {
  /**
   * Errors from the server (after a 422), by field name. Shown at once, with no
   * wait for blur. A ref, a getter or a plain object.
   */
  serverErrors?: MaybeRefOrGetter<
    Readonly<Record<string, string | undefined>> | undefined
  >;
  /**
   * Where `focusFirstInvalid` looks for `[aria-invalid="true"]`: the form
   * element, or a getter for a template ref. Default: the whole document.
   */
  root?: MaybeRefOrGetter<ParentNode | null | undefined>;
}

/** Attributes to `v-bind` on a control. `onBlur` marks the field as touched. */
export type VueFieldAttributes = FieldAttributes & { onBlur: () => void };

/**
 * The result of `useValidonceA11y`. `status`, `required` and `groups` are
 * computed refs: read `.value` in script, and in a template as
 * `a11y.status.value` (they are properties of this object, so Vue does not
 * unwrap them for you).
 */
export interface VueA11yApi {
  /** `v-bind` onto the control. Reads reactive state, so the template updates. */
  field(name: string): VueFieldAttributes;
  /** `v-bind` onto the element that shows the field's error. */
  error(name: string): ErrorAttributes;
  /** Plain state (`invalid`, `required`, `errorId`, `message`). */
  state(name: string): FieldState;
  /** The status region: `v-bind` the `props`, render `text` inside. A computed ref. */
  status: ComputedRef<{ props: StatusAttributes; text: string }>;
  /** Fields required right now, sorted. A computed ref. */
  required: ComputedRef<readonly string[]>;
  /** "Fill in one of these" rules, in rule order. A computed ref. */
  groups: ComputedRef<readonly RequiredGroup[]>;
  /** Mark a field touched (the same as its `onBlur`). */
  touch(name: string): void;
  /** Pass as `handleSubmit`'s second argument: focuses the first invalid control. */
  onInvalidSubmit(): void;
  /** Focus the first `[aria-invalid="true"]` control in document order, after the DOM updates. */
  focusFirstInvalid(): Promise<void>;
  /** Swap the rules (after a stale-rules recovery). Nothing is announced for the swap. */
  replaceRules(rules: RulesLike): void;
  /** Stop the watchers (they stop with the component anyway). */
  stop(): void;
}

function rulesList(rules: RulesLike): readonly Rule[] {
  return Array.isArray(rules)
    ? (rules as readonly Rule[])
    : (rules as { rules: readonly Rule[] }).rules;
}

function clientFields(rules: RulesLike): string[] {
  const out = new Set<string>();
  for (const r of rulesList(rules)) {
    if (r.server_only) continue;
    for (const f of ruleFields(r)) out.add(f);
  }
  return [...out];
}

/**
 * Accessible wiring for a vee-validate form: required state, error timing,
 * error wiring and a status region.
 *
 *   const form = useForm({ validationSchema: toVeeSchema(schema) });
 *   const a11y = useValidonceA11y(rules, form, { labels });
 *   const onValid = form.handleSubmit(save, a11y.onInvalidSubmit);
 *
 *   <input v-bind="a11y.field('company')" ... />
 *   <p v-bind="a11y.error('company')">{{ a11y.state('company').message }}</p>
 *   <div v-bind="a11y.status.value.props" :style="visuallyHiddenStyle">{{ a11y.status.value.text }}</div>
 *
 * A field's error shows after blur or a submit attempt (`reveal: "blur"`, the
 * default), or as the user types (`reveal: "input"`). A required state shows at
 * once. One required tracker is used per form; only the fields the client-side
 * rules read are watched.
 */
export function useValidonceA11y(
  rules: RulesLike,
  form: A11yForm,
  options?: VueA11yOptions,
): VueA11yApi {
  const tracker = createRequiredTracker(rules, options);
  const state = shallowRef<RequiredState>({ required: [], groups: [] });
  const text = shallowRef("");
  const localTouched = reactive(new Set<string>());
  let watched = clientFields(rules);
  let ticket = 0;

  function announce(message: string): void {
    const mine = ++ticket;
    // Clear first and set on a later tick, so the same sentence announced twice is
    // two DOM changes and a screen reader says it both times.
    text.value = "";
    if (message === "") return;
    void nextTick().then(() => {
      if (mine === ticket) text.value = message;
    });
  }

  function read(): Record<string, unknown> {
    const data: Record<string, unknown> = {};
    for (const f of watched) data[f] = form.values[f];
    return data;
  }

  let before = new Map<string, string>();
  function snapshot(data: Record<string, unknown>): Map<string, string> {
    const m = new Map<string, string>();
    for (const f of watched) m.set(f, JSON.stringify(data[f]) ?? "");
    return m;
  }

  function recompute(): void {
    const data = read();
    const now = snapshot(data);
    const changedNames = [...now].filter(([f, v]) => before.get(f) !== v);
    before = now;
    const { state: next, announcement } = tracker.update(
      data,
      changedNames.length === 1 ? changedNames[0]?.[0] : undefined,
    );
    state.value = next;
    if (announcement !== "") announce(announcement);
  }

  let handle: WatchHandle | undefined;
  function start(): void {
    handle?.stop();
    handle = watch(() => watched.map((f) => form.values[f]), recompute, {
      deep: true,
      immediate: true,
    });
  }
  start();

  const requiredSet = computed(() => new Set(state.value.required));
  const prefix = options?.idPrefix;

  function touched(name: string): boolean {
    return localTouched.has(name) || form.isFieldTouched(name as never);
  }

  function stateOf(name: string): FieldState {
    const id = errorId(name, prefix);
    const server = toValue(options?.serverErrors)?.[name];
    const own = form.errors.value[name];
    let message: string | undefined;
    if (server !== undefined && server !== "") message = server;
    else if (
      own !== undefined &&
      own !== "" &&
      revealed(options?.reveal, {
        touched: touched(name),
        submitted: form.submitCount.value > 0,
      })
    ) {
      message = own;
    }
    return {
      name,
      invalid: message !== undefined,
      required: requiredSet.value.has(name),
      errorId: id,
      message,
    };
  }

  function touch(name: string): void {
    localTouched.add(name);
    form.setFieldTouched(name as never, true);
  }

  async function focusFirstInvalid(): Promise<void> {
    await nextTick();
    const root =
      toValue(options?.root) ??
      (typeof document === "undefined" ? null : document);
    root?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  }

  return {
    field(name) {
      return {
        ...fieldA11y(stateOf(name)),
        onBlur: () => touch(name),
      };
    },
    error: (name) => errorProps(errorId(name, prefix)),
    state: stateOf,
    status: computed(() => ({ props: statusProps(), text: text.value })),
    required: computed(() => state.value.required),
    groups: computed(() => state.value.groups),
    touch,
    onInvalidSubmit() {
      void focusFirstInvalid();
    },
    focusFirstInvalid,
    replaceRules(next) {
      tracker.replaceRules(next);
      watched = clientFields(next);
      before = new Map();
      start();
    },
    stop() {
      handle?.stop();
    },
  };
}

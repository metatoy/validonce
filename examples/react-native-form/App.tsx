// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Metatoy LLC

import { zodResolver } from "@hookform/resolvers/zod";
import { useEffect, useMemo, useState } from "react";
import { Controller, useForm } from "react-hook-form";
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from "react-native";
import type { LiveRules } from "validonce";
import { registerDeps } from "validonce/react-hook-form";
import {
  blankToNull,
  type ContactValues,
  contactSchema,
  countries,
  DEFAULT_API,
  emptyContact,
  type Field,
  type LoadedRules,
  loadRules,
  submitContact,
} from "./src/contact";

const api = (process.env.EXPO_PUBLIC_VALIDONCE_API ?? DEFAULT_API).replace(
  /\/$/,
  "",
);

const textFields: { name: Exclude<Field, "country">; label: string; hint?: string }[] = [
  { name: "email", label: "Email" },
  { name: "phone", label: "Phone" },
  { name: "street", label: "Street" },
  { name: "city", label: "City" },
  { name: "postalCode", label: "Postal code" },
  { name: "availableFrom", label: "Available from", hint: "YYYY-MM-DD" },
  { name: "availableTo", label: "Available to", hint: "YYYY-MM-DD" },
];

function ContactForm({ live }: { live: LiveRules }) {
  const schema = useMemo(() => contactSchema(live), [live]);
  // Changing one field re-checks the fields whose rules read it (country -> postalCode, ...).
  const deps = useMemo(() => registerDeps<Field>(live), [live]);
  const form = useForm<ContactValues>({
    resolver: zodResolver(schema),
    mode: "onTouched",
    defaultValues: emptyContact,
  });
  const [serverErrors, setServerErrors] = useState<Record<string, string>>({});
  const [status, setStatus] = useState<string | null>(null);
  const [simulateChange, setSimulateChange] = useState(false);

  // After a stale-rules 412 replaces the rules, re-check what the user typed.
  useEffect(() => live.subscribe(() => void form.trigger()), [live, form]);

  const onSubmit = form.handleSubmit(async (values) => {
    setStatus(null);
    setServerErrors({});
    const result = await submitContact(values, live, {
      api,
      // The playground's ContactNext route enforces newer rules, to show the 412 recovery.
      route: simulateChange ? "/contacts/next/enforce" : "/contacts",
    });
    if (result.kind === "saved") setStatus("Saved");
    else if (result.kind === "errors") setServerErrors(result.errors);
    else if (result.kind === "stale")
      setStatus(
        result.changed
          ? "The server's rules changed. Check the highlighted fields and send again."
          : "The server reported stale rules.",
      );
    else setStatus(result.message);
  });

  const errorOf = (name: Field) =>
    form.formState.errors[name]?.message ?? serverErrors[name];

  return (
    <View style={styles.form}>
      {textFields.map(({ name, label, hint }) => (
        <View key={name} style={styles.field}>
          <Text style={styles.label}>{label}</Text>
          <Controller
            control={form.control}
            name={name}
            rules={deps(name)}
            render={({ field }) => (
              <TextInput
                testID={name}
                accessibilityLabel={label}
                style={[styles.input, errorOf(name) ? styles.inputError : null]}
                value={field.value ?? ""}
                placeholder={hint}
                autoCapitalize="none"
                autoCorrect={false}
                keyboardType={
                  name === "email"
                    ? "email-address"
                    : name === "phone"
                      ? "phone-pad"
                      : "default"
                }
                onBlur={field.onBlur}
                onChangeText={(text) => field.onChange(blankToNull(text))}
              />
            )}
          />
          <FieldError name={name} text={errorOf(name)} />
        </View>
      ))}
      <View style={styles.field}>
        <Text style={styles.label}>Country</Text>
        <Controller
          control={form.control}
          name="country"
          rules={deps("country")}
          render={({ field }) => (
            <View style={styles.segments} accessibilityRole="radiogroup">
              {countries.map((c) => (
                <Pressable
                  key={c}
                  testID={`country-${c}`}
                  accessibilityRole="radio"
                  accessibilityState={{ checked: field.value === c }}
                  style={[styles.segment, field.value === c && styles.segmentOn]}
                  onPress={() => field.onChange(c)}
                >
                  <Text style={field.value === c ? styles.segmentTextOn : undefined}>{c}</Text>
                </Pressable>
              ))}
            </View>
          )}
        />
        <FieldError name="country" text={errorOf("country")} />
      </View>
      <View style={styles.switchRow}>
        <Switch
          testID="simulate-change"
          value={simulateChange}
          onValueChange={setSimulateChange}
        />
        <Text>Simulate a rule change on the server</Text>
      </View>
      <Pressable testID="submit" style={styles.button} onPress={() => void onSubmit()}>
        <Text style={styles.buttonText}>Send</Text>
      </Pressable>
      {status && <Text testID="status">{status}</Text>}
    </View>
  );
}

function FieldError({ name, text }: { name: Field; text: string | undefined }) {
  if (!text) return null;
  return (
    <Text testID={`error-${name}`} style={styles.error} accessibilityLiveRegion="polite">
      {text}
    </Text>
  );
}

export default function App() {
  const [loaded, setLoaded] = useState<LoadedRules | null>(null);

  useEffect(() => {
    void loadRules(api).then(setLoaded);
  }, []);

  return (
    <View style={styles.screen}>
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <Text style={styles.title}>Contact</Text>
        <Text testID="backend">
          {api}
          {loaded && ` (rules: ${loaded.source})`}
        </Text>
        {loaded ? <ContactForm live={loaded.live} /> : <ActivityIndicator />}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: "#e8e2d2" },
  content: { padding: 16, paddingTop: 64, gap: 12 },
  title: { fontSize: 24, fontWeight: "700", color: "#231f20" },
  form: { gap: 12 },
  field: { gap: 4 },
  label: { fontWeight: "600", color: "#231f20" },
  input: {
    backgroundColor: "#fff",
    borderColor: "#8a8577",
    borderWidth: 1,
    borderRadius: 4,
    padding: 8,
  },
  inputError: { borderColor: "#9b2c1d" },
  error: { color: "#9b2c1d" },
  segments: { flexDirection: "row", gap: 8 },
  segment: {
    borderColor: "#8a8577",
    borderWidth: 1,
    borderRadius: 4,
    paddingVertical: 6,
    paddingHorizontal: 12,
    backgroundColor: "#fff",
  },
  segmentOn: { backgroundColor: "#4f7a17", borderColor: "#4f7a17" },
  segmentTextOn: { color: "#fff" },
  switchRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  button: { backgroundColor: "#4f7a17", padding: 12, borderRadius: 4, alignItems: "center" },
  buttonText: { color: "#fff", fontWeight: "600" },
});

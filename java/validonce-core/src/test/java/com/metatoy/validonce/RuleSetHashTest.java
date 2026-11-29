// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Metatoy LLC

package com.metatoy.validonce;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.io.IOException;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.stream.Stream;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.Arguments;
import org.junit.jupiter.params.provider.MethodSource;

/** conformance/hash: rule-set identity, the same cases every language runs. */
class RuleSetHashTest {
    private static final ObjectMapper MAPPER = new ObjectMapper();

    private static List<JsonNode> cases(String file) throws IOException {
        List<JsonNode> out = new ArrayList<>();
        MAPPER.readTree(Path.of(System.getProperty("validonce.hash"), file).toFile()).get("cases").forEach(out::add);
        return out;
    }

    static Stream<Arguments> ruleSets() throws IOException {
        return cases("rule-sets.json").stream().map(c -> Arguments.of(c.get("id").asText(), c));
    }

    static Stream<Arguments> golden() throws IOException {
        return cases("golden.json").stream().map(c -> Arguments.of(c.get("id").asText(), c));
    }

    @Test
    void loadsExactly20RuleSetCasesAnd6GoldenDocuments() throws IOException {
        assertThat(cases("rule-sets.json")).hasSize(20);
        assertThat(cases("golden.json")).hasSize(6);
        assertThat(cases("numbers.json")).hasSize(400);
    }

    @Test
    void serializesEveryNumberAsEcmaScriptDoes() throws IOException {
        List<String> wrong = new ArrayList<>();
        for (JsonNode c : cases("numbers.json")) {
            String got = RuleSetHash.canonicalJson(c.get("value"));
            if (!got.equals(c.get("canonical").asText())) {
                wrong.add(c.get("id").asText() + ": " + got + " != " + c.get("canonical").asText());
            }
        }
        assertThat(wrong).isEmpty();
    }

    @ParameterizedTest(name = "{0}")
    @MethodSource("ruleSets")
    void hashesTheRuleSet(String id, JsonNode c) {
        assertThat(RuleSetHash.canonicalJson(c.get("ruleSet"))).as(id).isEqualTo(c.get("canonical").asText());
        assertThat(RuleSetHash.of(c.get("ruleSet"))).as(id).isEqualTo(c.get("hash").asText());
    }

    @ParameterizedTest(name = "{0}")
    @MethodSource("golden")
    void hashesEveryRuleSetInTheGoldenDocument(String id, JsonNode c) throws IOException {
        JsonNode doc = MAPPER.readTree(Path.of(System.getProperty("validonce.golden"), c.get("document").asText()).toFile());
        Map<String, String> want = new LinkedHashMap<>();
        c.get("hashes").properties().forEach(e -> want.put(e.getKey(), e.getValue().asText()));
        assertThat(RuleSetHash.all(doc)).as(id).isEqualTo(want);
    }

    @Test
    void rejectsAnInvalidRuleSet() throws IOException {
        JsonNode bad = MAPPER.readTree("{\"version\":1,\"rules\":[{\"id\":\"x\",\"kind\":\"nope\"}]}");
        assertThatThrownBy(() -> RuleSetHash.of(bad)).isInstanceOf(ValidonceFormatException.class);
    }

    @Test
    void parsedRuleSetHashesLikeItsJson() throws IOException {
        JsonNode c = cases("rule-sets.json").stream().filter(x -> x.get("id").asText().equals("hash-015")).findFirst().orElseThrow();
        assertThat(RuleSet.fromJson(c.get("ruleSet")).hash()).isEqualTo(c.get("hash").asText());
    }
}

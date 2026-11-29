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
import java.util.List;
import java.util.stream.Stream;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.Arguments;
import org.junit.jupiter.params.provider.MethodSource;

/** conformance/pinning: the server-side decision, the same cases every language runs. */
class RulesPinningTest {
    private static final ObjectMapper MAPPER = new ObjectMapper();

    private static List<JsonNode> cases() throws IOException {
        List<JsonNode> out = new ArrayList<>();
        MAPPER.readTree(Path.of(System.getProperty("validonce.pinning"), "check.json").toFile()).get("cases").forEach(out::add);
        return out;
    }

    static Stream<Arguments> each() throws IOException {
        return cases().stream().map(c -> Arguments.of(c.get("id").asText(), c));
    }

    @Test
    void loadsExactly22Cases() throws IOException {
        assertThat(cases()).hasSize(22);
    }

    @ParameterizedTest(name = "{0}")
    @MethodSource("each")
    void decides(String id, JsonNode c) {
        List<RulesPinning.AcceptHash> accept = new ArrayList<>();
        for (JsonNode a : c.path("acceptHashes")) {
            accept.add(a.isTextual()
                    ? RulesPinning.AcceptHash.of(a.asText())
                    : new RulesPinning.AcceptHash(a.get("hash").asText(), RulesPinning.parseUntil(a.get("until").asText())));
        }
        String header = c.get("header").isNull() ? null : c.get("header").asText();
        RulesPinning.Check got = RulesPinning.check(header, c.get("current").asText(), accept,
                RulesPinning.parseUntil(c.get("now").asText()));
        List<String> want = new ArrayList<>();
        c.get("expect").get("submitted").forEach(s -> want.add(s.asText()));
        assertThat(got.outcome().name().toLowerCase()).as(id).isEqualTo(c.get("expect").get("outcome").asText());
        assertThat(got.submitted()).as(id).isEqualTo(want);
    }

    @Test
    void writesHeaderStatusAndProblem() {
        String h = "sha256-HjTovGwQlRZCDktEM4LybM4euaCKeY8UmnTFDyfnc+M=";
        assertThat(RulesPinning.headerValue(h)).isEqualTo(":HjTovGwQlRZCDktEM4LybM4euaCKeY8UmnTFDyfnc+M=:");
        assertThat(RulesPinning.statusValue(h)).isEqualTo("stale; current=:HjTovGwQlRZCDktEM4LybM4euaCKeY8UmnTFDyfnc+M=:");
        JsonNode p = RulesPinning.staleProblem(new RulesPinning.Check(RulesPinning.Outcome.STALE, h, List.of("sha256-x")), null, null);
        assertThat(p.get("status").asInt()).isEqualTo(412);
        assertThat(p.get("validonce").get("submitted").get(0).asText()).isEqualTo("sha256-x");
    }

    @Test
    void untilNeedsAnOffset() {
        assertThatThrownBy(() -> RulesPinning.parseUntil("2026-12-01T00:00:00")).isInstanceOf(ValidonceFormatException.class);
    }
}

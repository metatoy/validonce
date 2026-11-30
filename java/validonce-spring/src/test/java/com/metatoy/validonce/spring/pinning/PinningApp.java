// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Metatoy LLC

package com.metatoy.validonce.spring.pinning;

import com.metatoy.validonce.Condition;
import com.metatoy.validonce.RuleDefinition;
import com.metatoy.validonce.RuleSetBuilder;
import com.metatoy.validonce.RulesPinning;
import com.metatoy.validonce.spring.StaleRulesListener;
import com.metatoy.validonce.spring.ValidonceRules;
import com.metatoy.validonce.spring.ValidonceRulesMode;
import jakarta.validation.Valid;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import org.springframework.boot.autoconfigure.SpringBootApplication;
import org.springframework.context.annotation.Bean;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RestController;

/** Test application for the Validonce-Rules check. */
@SpringBootApplication
public class PinningApp {
    @ValidonceRules(SignupRules.class)
    public record Signup(String plan, String company) {}

    static final class SignupRules extends RuleDefinition<Signup> {
        SignupRules() {
            super(Signup.class);
        }

        @Override
        protected void define(RuleSetBuilder<Signup> r) {
            r.requiredWhen("company", Condition.eq("plan", "pro")).key("rules.company_required");
        }
    }

    static final List<RulesPinning.Outcome> SEEN = new ArrayList<>();

    @Bean
    StaleRulesListener listener() {
        return (request, check) -> SEEN.add(check.outcome());
    }

    @RestController
    static class Controller {
        @PostMapping("/signups")
        Map<String, Boolean> post(@Valid @RequestBody Signup body) {
            return Map.of("ok", true);
        }
    }

    /** Per-route overrides of the global mode. */
    @RestController
    static class PinnedController {
        @PostMapping("/pinned/enforce")
        @ValidonceRulesMode(mode = RulesPinning.Mode.ENFORCE, exposeCurrent = true, includeRules = true)
        Map<String, Boolean> enforce(@Valid @RequestBody Signup body) {
            return Map.of("ok", true);
        }

        @PostMapping("/pinned/report")
        @ValidonceRulesMode(mode = RulesPinning.Mode.REPORT)
        Map<String, Boolean> report(@Valid @RequestBody Signup body) {
            return Map.of("ok", true);
        }
    }

    /** A controller-level override, and a method that wins over it. */
    @RestController
    @ValidonceRulesMode(mode = RulesPinning.Mode.ENFORCE)
    static class EnforcedController {
        @PostMapping("/enforced")
        Map<String, Boolean> post(@Valid @RequestBody Signup body) {
            return Map.of("ok", true);
        }

        @PostMapping("/enforced/off")
        @ValidonceRulesMode(mode = RulesPinning.Mode.OFF)
        Map<String, Boolean> off(@Valid @RequestBody Signup body) {
            return Map.of("ok", true);
        }
    }
}

// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Metatoy LLC

package com.metatoy.validonce.spring;

import com.metatoy.validonce.RulesPinning;
import java.lang.annotation.Documented;
import java.lang.annotation.ElementType;
import java.lang.annotation.Inherited;
import java.lang.annotation.Retention;
import java.lang.annotation.RetentionPolicy;
import java.lang.annotation.Target;

/**
 * Sets the {@code Validonce-Rules} check for one handler method, or every handler of a controller, over the
 * {@code validonce.rules.*} properties. A method's annotation wins over its class's. Accept hashes and
 * {@link StaleRulesListener}s still come from the global configuration.
 *
 * <pre>{@code
 * @PostMapping("/contacts/next/enforce")
 * @ValidonceRulesMode(mode = RulesPinning.Mode.ENFORCE, exposeCurrent = true, includeRules = true)
 * Map<String, Boolean> enforce(@Valid @RequestBody ContactNext body) { ... }
 * }</pre>
 */
@Documented
@Inherited
@Target({ElementType.METHOD, ElementType.TYPE})
@Retention(RetentionPolicy.RUNTIME)
public @interface ValidonceRulesMode {
    /** What to do with the {@code Validonce-Rules} request header on this route. */
    RulesPinning.Mode mode();

    /** Add {@code Validonce-Rules-Current} to every response of this route. */
    boolean exposeCurrent() default false;

    /** Put the current rule set in this route's 412 body. */
    boolean includeRules() default false;

    /** A URL of the current OpenAPI document for this route's 412 body. Empty uses {@code validonce.rules.openapi}. */
    String openapi() default "";
}

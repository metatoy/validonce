// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Metatoy LLC

package com.metatoy.validonce.spring;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.metatoy.validonce.RuleSet;
import com.metatoy.validonce.RuleSetHash;
import com.metatoy.validonce.RulesPinning;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.util.Collections;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.core.MethodParameter;
import org.springframework.core.annotation.AnnotatedElementUtils;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.method.HandlerMethod;
import org.springframework.web.servlet.HandlerInterceptor;

/**
 * Compares the request's {@code Validonce-Rules} header with the hash of the {@code @RequestBody} type's
 * rules, as the OpenAPI customizer publishes them. {@code preHandle} runs before Spring reads and validates
 * the body, so a stale request is answered first. A request without the header always passes.
 * {@link ValidonceRulesMode} on the handler method or its controller overrides the {@code validonce.rules.*} properties.
 */
public class ValidonceRulesInterceptor implements HandlerInterceptor {
    private final ValidonceTypes types;
    private final ValidonceRulesProperties properties;
    private final ObjectMapper mapper;
    private final ObjectProvider<StaleRulesListener> listeners;
    private final List<RulesPinning.AcceptHash> accept;
    private final Map<Class<?>, String> hashes = new ConcurrentHashMap<>();

    public ValidonceRulesInterceptor(ValidonceTypes types, ValidonceRulesProperties properties, ObjectMapper mapper,
            ObjectProvider<StaleRulesListener> listeners) {
        this.types = types;
        this.properties = properties;
        this.mapper = mapper;
        this.listeners = listeners;
        this.accept = properties.getAcceptHashes().stream().map(ValidonceRulesProperties.Accept::toAcceptHash).toList();
    }

    @Override
    public boolean preHandle(HttpServletRequest request, HttpServletResponse response, Object handler) throws Exception {
        if (!(handler instanceof HandlerMethod hm)) return true;
        ValidonceRulesMode route = hm.getMethodAnnotation(ValidonceRulesMode.class);
        if (route == null) route = AnnotatedElementUtils.findMergedAnnotation(hm.getBeanType(), ValidonceRulesMode.class);
        RulesPinning.Mode mode = route != null ? route.mode() : properties.getMode();
        if (mode == RulesPinning.Mode.OFF) return true;
        boolean exposeCurrent = route != null ? route.exposeCurrent() : properties.isExposeCurrent();
        boolean includeRules = route != null ? route.includeRules() : properties.isIncludeRules();
        String openapi = route != null && !route.openapi().isEmpty() ? route.openapi() : properties.getOpenapi();
        Class<?> body = bodyType(hm);
        RuleSet rules = body == null ? null : types.rules().get(body);
        if (rules == null) return true;
        String current = hashes.computeIfAbsent(body, b -> RuleSetHash.of(rules.toJson()));
        if (exposeCurrent) response.setHeader(RulesPinning.CURRENT_HEADER, RulesPinning.headerValue(current));
        List<String> values = Collections.list(request.getHeaders(RulesPinning.HEADER));
        RulesPinning.Check check = RulesPinning.check(values.isEmpty() ? null : String.join(", ", values), current, accept, null);
        if (check.outcome() != RulesPinning.Outcome.STALE) return true;
        listeners.orderedStream().forEach(l -> l.onStale(request, check));
        if (mode == RulesPinning.Mode.REPORT) {
            response.setHeader(RulesPinning.STATUS_HEADER, RulesPinning.statusValue(current));
            return true;
        }
        response.setStatus(412);
        response.setContentType("application/problem+json");
        mapper.writeValue(response.getOutputStream(),
                RulesPinning.staleProblem(check, includeRules ? rules.toJson() : null, openapi));
        return false;
    }

    private static Class<?> bodyType(HandlerMethod hm) {
        for (MethodParameter p : hm.getMethodParameters()) {
            if (p.hasParameterAnnotation(RequestBody.class)) return p.getParameterType();
        }
        return null;
    }
}

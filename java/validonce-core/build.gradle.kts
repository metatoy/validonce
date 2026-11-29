// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Metatoy LLC

plugins {
    `java-library`
    `maven-publish`
    signing
}

dependencies {
    implementation(platform("org.springframework.boot:spring-boot-dependencies:${property("springBootVersion")}"))
    api("com.fasterxml.jackson.core:jackson-databind")

    testImplementation(platform("org.junit:junit-bom:5.12.2"))
    testImplementation("org.junit.jupiter:junit-jupiter")
    testImplementation("org.assertj:assertj-core")
    testRuntimeOnly("org.junit.platform:junit-platform-launcher")
}

val conformanceDir = rootDir.parentFile.resolve("conformance/rules")
val invalidDir = rootDir.parentFile.resolve("conformance/invalid")
val hashDir = rootDir.parentFile.resolve("conformance/hash")
val goldenDir = rootDir.parentFile.resolve("conformance/golden")
val pinningDir = rootDir.parentFile.resolve("conformance/pinning")

tasks.test {
    systemProperty("validonce.conformance", conformanceDir.absolutePath)
    systemProperty("validonce.invalid", invalidDir.absolutePath)
    inputs.dir(conformanceDir)
    inputs.dir(invalidDir)
    systemProperty("validonce.hash", hashDir.absolutePath)
    systemProperty("validonce.golden", goldenDir.absolutePath)
    inputs.dir(hashDir)
    inputs.dir(goldenDir)
    systemProperty("validonce.pinning", pinningDir.absolutePath)
    inputs.dir(pinningDir)
}

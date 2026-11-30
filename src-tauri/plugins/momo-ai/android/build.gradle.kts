import org.jetbrains.kotlin.gradle.dsl.JvmTarget

plugins {
    id("com.android.library")
    id("org.jetbrains.kotlin.android")
}

android {
    namespace = "cam.mimo.plugin.ai"
    compileSdk = 37

    defaultConfig {
        // firebase-ai-ondevice (ML Kit Prompt API, Gemini Nano) needs API level 26.
        minSdk = 26

        testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"
        consumerProguardFiles("consumer-rules.pro")
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_1_8
        targetCompatibility = JavaVersion.VERSION_1_8
    }
}

kotlin {
    compilerOptions {
        jvmTarget = JvmTarget.JVM_1_8
    }
}

dependencies {

    implementation("androidx.core:core-ktx:1.9.0")
    implementation("androidx.appcompat:appcompat:1.6.0")
    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-android:1.9.0")

    // Firebase AI Logic hybrid inference. Versions from the Firebase documents and Google Maven, 2026-11-21.
    // The on-device library is not in the Firebase BoM yet, so each version is given here.
    implementation("com.google.firebase:firebase-ai:18.2.0")
    // Google sign-in for Firebase Authentication (Credential Manager).
    implementation("androidx.credentials:credentials:1.3.0")
    implementation("androidx.credentials:credentials-play-services-auth:1.3.0")
    implementation("com.google.android.libraries.identity.googleid:googleid:1.1.1")
    implementation("com.google.firebase:firebase-ai-ondevice:16.0.0-beta08")
    // App Check: the debug provider for debuggable builds, Play Integrity for release builds.
    implementation("com.google.firebase:firebase-appcheck-debug:20.1.0")
    implementation("com.google.firebase:firebase-appcheck-playintegrity:20.1.0")

    implementation(project(":tauri-android"))
}

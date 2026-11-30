plugins {
    `kotlin-dsl`
}

gradlePlugin {
    plugins {
        create("pluginsForCoolKids") {
            id = "rust"
            implementationClass = "RustPlugin"
        }
    }
}

repositories {
    google()
    mavenCentral()
}

dependencies {
    compileOnly(gradleApi())
    implementation("com.android.tools.build:gradle:9.3.1")
    // buildSrc is the parent class loader of the build: without this, the Kotlin built into Gradle (2.2)
    // compiles the app and the plugins, and it cannot read the Firebase on-device library (Kotlin 2.4).
    implementation("org.jetbrains.kotlin:kotlin-gradle-plugin:2.4.0")
}


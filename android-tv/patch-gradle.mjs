import fs from 'node:fs';
import path from 'node:path';

const rootGradlePath = path.resolve('android/build.gradle');
const appGradlePath = path.resolve('android/app/build.gradle');
const variablesGradlePath = path.resolve('android/variables.gradle');

// 1. Ensure Google Maven Central mirror (avoids 429 on GitHub Actions) + Kotlin Gradle plugin in android/build.gradle
let rootGradle = fs.readFileSync(rootGradlePath, 'utf8');
const gcsMirror = "maven { url 'https://maven-central.storage-download.googleapis.com/maven2' }";
if (!rootGradle.includes('maven-central.storage-download.googleapis.com')) {
  rootGradle = rootGradle.replace(
    /mavenCentral\(\)/g,
    `${gcsMirror}\n        mavenCentral()`,
  );
}
if (!rootGradle.includes('kotlin-gradle-plugin')) {
  rootGradle = rootGradle.replace(
    /dependencies\s*\{/,
    "dependencies {\n        classpath 'org.jetbrains.kotlin:kotlin-gradle-plugin:1.9.25'",
  );
}
fs.writeFileSync(rootGradlePath, rootGradle, 'utf8');

// 2. Ensure minSdkVersion >= 23 in android/variables.gradle (required for Media3 + modern WebView)
if (fs.existsSync(variablesGradlePath)) {
  let varsGradle = fs.readFileSync(variablesGradlePath, 'utf8');
  varsGradle = varsGradle.replace(/minSdkVersion\s*=\s*(\d+)/, (match, num) =>
    Number(num) < 23 ? 'minSdkVersion = 23' : match,
  );
  fs.writeFileSync(variablesGradlePath, varsGradle, 'utf8');
}

// 3. Patch android/app/build.gradle: kotlin-android, Java/Kotlin 17, Media3 ExoPlayer dependencies
let appGradle = fs.readFileSync(appGradlePath, 'utf8');
if (!appGradle.includes('kotlin-android')) {
  appGradle = appGradle.replace(
    /apply plugin:\s*'com\.android\.application'/,
    "apply plugin: 'com.android.application'\napply plugin: 'kotlin-android'",
  );
}
if (!appGradle.includes('kotlinOptions')) {
  appGradle = appGradle.replace(
    /android\s*\{/,
    [
      'android {',
      '    compileOptions {',
      '        sourceCompatibility JavaVersion.VERSION_17',
      '        targetCompatibility JavaVersion.VERSION_17',
      '    }',
      '    kotlinOptions {',
      "        jvmTarget = '17'",
      '    }',
    ].join('\n'),
  );
}

const media3Deps = [
  "implementation 'androidx.media3:media3-exoplayer:1.4.1'",
  "implementation 'androidx.media3:media3-exoplayer-hls:1.4.1'",
  "implementation 'androidx.media3:media3-exoplayer-dash:1.4.1'",
  "implementation 'androidx.media3:media3-ui:1.4.1'",
];
const missingDeps = media3Deps.filter((dep) => !appGradle.includes(dep));
if (missingDeps.length > 0) {
  appGradle = appGradle.replace(
    /dependencies\s*\{/,
    `dependencies {\n${missingDeps.map((d) => `    ${d}`).join('\n')}`,
  );
}

fs.writeFileSync(appGradlePath, appGradle, 'utf8');
console.log('Patched Gradle files for Kotlin 1.9.25, Java/JVM 17, minSdk >= 23, and Media3 1.4.1.');

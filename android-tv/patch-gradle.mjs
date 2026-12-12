import fs from 'node:fs';
import path from 'node:path';

const rootGradlePath = path.resolve('android/build.gradle');
const appGradlePath = path.resolve('android/app/build.gradle');

let rootGradle = fs.readFileSync(rootGradlePath, 'utf8');
if (!rootGradle.includes('kotlin-gradle-plugin')) {
  rootGradle = rootGradle.replace(
    /dependencies\s*\{/,
    "dependencies {\n        classpath 'org.jetbrains.kotlin:kotlin-gradle-plugin:1.9.25'",
  );
  fs.writeFileSync(rootGradlePath, rootGradle, 'utf8');
}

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
fs.writeFileSync(appGradlePath, appGradle, 'utf8');
console.log('Patched android/build.gradle and android/app/build.gradle for Kotlin + Java 17.');

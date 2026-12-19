const { withAppBuildGradle, withGradleProperties } = require('@expo/config-plugins');

// Kept stable from earlier revisions so non-clean prebuilds still detect the
// snippet already present in android/app/build.gradle.
const MARKER = '// [caimao] Windows short CMake build paths';

// Cross-platform release packaging defaults for android/gradle.properties.
const ANDROID_PACKAGING_PROPERTIES = [
  ['android.enableMinifyInReleaseBuilds', 'true'],
  ['android.enableShrinkResourcesInReleaseBuilds', 'true'],
  ['android.enableBundleCompression', 'true'],
  ['expo.useLegacyPackaging', 'true'],
];

// Earlier revisions pinned CMake's staging directory to a shared D:/b folder.
// Strip those legacy declarations if prebuild runs against an already-generated
// android/ tree, so re-running prebuild without --clean also drops D:/b.
const LEGACY_STAGING_PATTERNS = [
  /^[ \t]*android\.externalNativeBuild\.cmake\.buildStagingDirectory\s*=\s*file\(\s*(['"])D:\/b\1\s*\)[ \t]*(?:\r?\n)?/gm,
  /^[ \t]*externalNativeBuild\s*\{\s*cmake\s*\{\s*buildStagingDirectory(?:\s*=\s*|\s+)file\(\s*(['"])D:\/b\1\s*\)\s*\}\s*\}\s*(?:\r?\n)?/gm,
];

const SNIPPET = `
${MARKER}
if (System.getProperty('os.name').toLowerCase().contains('windows')) {
    tasks.matching { it.name.contains('generateAutolinkingNewArchitectureFiles') }.configureEach {
        doLast {
            def f = file("$buildDir/generated/autolinking/src/main/jni/Android-autolinking.cmake")
            if (f.exists()) {
                def updated = f.text
                    .replace('safeareacontext_autolinked_build', 'sa')
                    .replace('rngesturehandler_codegen_autolinked_build', 'gh')
                    .replace('_autolinked_build', '_b')
                f.text = updated
            }
        }
    }
}
`;

function withWindowsShortAutolinkingNames(config) {
  return withAppBuildGradle(config, (mod) => {
    const contents = LEGACY_STAGING_PATTERNS.reduce(
      (gradle, pattern) => gradle.replace(pattern, ''),
      mod.modResults.contents,
    );
    mod.modResults.contents = contents.includes(MARKER) ? contents : `${contents}\n${SNIPPET}`;
    const pathLimit = "android.defaultConfig.externalNativeBuild.cmake.arguments '-DCMAKE_OBJECT_PATH_MAX=180'";
    if (!mod.modResults.contents.includes(pathLimit)) {
      mod.modResults.contents += "\nif (System.getProperty('os.name').toLowerCase().contains('windows')) {\n    " + pathLimit + "\n}\n";
    }
    return mod;
  });
}

function withAndroidPackagingProperties(config) {
  return withGradleProperties(config, (mod) => {
    const properties = mod.modResults;
    for (const [key, value] of ANDROID_PACKAGING_PROPERTIES) {
      const matches = [];
      properties.forEach((prop, index) => {
        if (prop?.type === 'property' && String(prop.key ?? '').trim() === key) {
          matches.push(index);
        }
      });
      if (matches.length === 0) {
        properties.push({ type: 'property', key, value });
        continue;
      }
      const [first, ...duplicates] = matches;
      properties[first].key = key;
      properties[first].value = value;
      for (let i = duplicates.length - 1; i >= 0; i -= 1) {
        properties.splice(duplicates[i], 1);
      }
    }
    return mod;
  });
}

module.exports = function withWindowsShortCmakePaths(config) {
  return withWindowsShortAutolinkingNames(withAndroidPackagingProperties(config));
};

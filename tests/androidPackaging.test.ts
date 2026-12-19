import { AndroidConfig } from '@expo/config-plugins';
import { describe, expect, it } from 'vitest';
import withWindowsShortCmakePaths from '../plugins/withWindowsShortCmakePaths.js';

type GradleProperty =
  | { type: 'empty' }
  | { type: 'comment'; value: string }
  | { type: 'property'; key: string; value: string };

type ModInput<T> = {
  modRequest: {
    platform: 'android';
    projectRoot: string;
    platformProjectRoot: string;
    modName: string;
    introspect: boolean;
    nextMod: (config: unknown) => Promise<unknown>;
  };
  modResults: T;
};

type AndroidMods = {
  gradleProperties: (mod: ModInput<GradleProperty[]>) => Promise<{ modResults: GradleProperty[] }>;
  appBuildGradle: (mod: ModInput<{ contents: string }>) => Promise<{ modResults: { contents: string } }>;
};

type PluginConfig = {
  name: string;
  slug: string;
  mods?: { android?: AndroidMods };
};

const PACKAGING_DEFAULTS: Array<[string, string]> = [
  ['android.enableMinifyInReleaseBuilds', 'true'],
  ['android.enableShrinkResourcesInReleaseBuilds', 'true'],
  ['android.enableBundleCompression', 'true'],
  ['expo.useLegacyPackaging', 'true'],
];

const MARKER = '// [caimao] Windows short CMake build paths';

const BASE_GRADLE = `apply plugin: "com.android.application"

android {
    namespace 'cn.edu.gdcmxy.caimaolife'
    signingConfigs {
        debug {
            storeFile file('debug.keystore')
        }
    }
}
`;

async function runAndroidMod<T>(
  modName: keyof AndroidMods,
  modResults: T,
  pluginApplications = 1,
): Promise<T> {
  let config: PluginConfig = { name: 'caimao-life-test', slug: 'caimao-life-test' };
  for (let i = 0; i < pluginApplications; i += 1) {
    config = withWindowsShortCmakePaths(config);
  }
  const mod = config.mods?.android?.[modName];
  if (!mod) throw new Error(`Expected android.${modName} mod to be registered`);

  const result = await (mod as unknown as (input: ModInput<T>) => Promise<{ modResults: T }>)({
    modRequest: {
      platform: 'android',
      projectRoot: '/virtual/caimao-life-test',
      platformProjectRoot: '/virtual/caimao-life-test/android',
      modName,
      introspect: false,
      nextMod: async (next) => next,
    },
    modResults,
  });
  return result.modResults;
}

async function applyPackaging(
  properties: GradleProperty[],
  pluginApplications = 1,
): Promise<GradleProperty[]> {
  return runAndroidMod('gradleProperties', properties, pluginApplications);
}

async function applyGradle(contents: string): Promise<string> {
  const result = await runAndroidMod('appBuildGradle', { contents });
  return result.contents;
}

function parseProperties(lines: string[]): GradleProperty[] {
  return AndroidConfig.Properties.parsePropertiesFile(lines.join('\n')) as GradleProperty[];
}

function serializeProperties(properties: GradleProperty[]): string {
  return AndroidConfig.Properties.propertiesListToString(properties);
}

function propertyLines(serialized: string, key: string): string[] {
  return serialized
    .split('\n')
    .filter((line) => line.startsWith(`${key}=`) || line.startsWith(`${key} =`));
}

describe('android release packaging config plugin', () => {
  it('adds all four packaging properties and keeps existing gradle.properties intact', async () => {
    const input = parseProperties([
      '# Project-wide Gradle settings.',
      'org.gradle.jvmargs=-Xmx2048m -XX:MaxMetaspaceSize=512m',
      'reactNativeArchitectures=armeabi-v7a,arm64-v8a,x86,x86_64',
      'newArchEnabled=true',
      '',
    ]);

    const output = await applyPackaging(input);
    const serialized = serializeProperties(output);

    for (const [key, value] of PACKAGING_DEFAULTS) {
      expect(propertyLines(serialized, key)).toEqual([`${key}=${value}`]);
    }
    expect(serialized).toContain('# Project-wide Gradle settings.');
    expect(serialized).toContain('org.gradle.jvmargs=-Xmx2048m -XX:MaxMetaspaceSize=512m');
    expect(serialized).toContain('reactNativeArchitectures=armeabi-v7a,arm64-v8a,x86,x86_64');
    expect(serialized).toContain('newArchEnabled=true');
  });

  it('updates existing values and deduplicates repeated packaging keys', async () => {
    const input = parseProperties([
      'expo.useLegacyPackaging=false',
      '# keep this comment',
      'android.enableMinifyInReleaseBuilds=false',
      'expo.useLegacyPackaging=true',
      'android.enableMinifyInReleaseBuilds=true',
      'newArchEnabled=true',
      'expo.useLegacyPackaging = false',
    ]);

    const output = await applyPackaging(input);
    const serialized = serializeProperties(output);

    for (const [key, value] of PACKAGING_DEFAULTS) {
      expect(propertyLines(serialized, key)).toEqual([`${key}=${value}`]);
    }
    expect(serialized).toContain('# keep this comment');
    expect(serialized).toContain('newArchEnabled=true');
    expect(
      output
        .filter((prop): prop is Extract<GradleProperty, { type: 'property' }> => prop.type === 'property')
        .map((prop) => prop.key)
        .sort(),
    ).toEqual([...PACKAGING_DEFAULTS.map(([key]) => key), 'newArchEnabled'].sort());
  });

  it('is idempotent across repeated runs and repeated plugin registration', async () => {
    const input = parseProperties([
      'android.enableBundleCompression=false',
      'expo.useLegacyPackaging=false',
      'expo.useLegacyPackaging=false',
      '',
    ]);

    const first = await applyPackaging(input);
    const firstSerialized = serializeProperties(first);

    const second = await applyPackaging(parseProperties(firstSerialized.split('\n')));
    expect(serializeProperties(second)).toBe(firstSerialized);

    const stacked = await applyPackaging(parseProperties(firstSerialized.split('\n')), 2);
    expect(serializeProperties(stacked)).toBe(firstSerialized);

    for (const [key] of PACKAGING_DEFAULTS) {
      expect(propertyLines(firstSerialized, key)).toHaveLength(1);
    }
  });

  it('keeps the Windows autolinking shortening snippet without the shared D:/b staging dir', async () => {
    const output = await applyGradle(BASE_GRADLE);

    expect(output.startsWith(BASE_GRADLE)).toBe(true);
    expect(output.match(new RegExp(MARKER.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'g'))).toHaveLength(1);
    expect(output).toContain("if (System.getProperty('os.name').toLowerCase().contains('windows')) {");
    expect(output).toContain("tasks.matching { it.name.contains('generateAutolinkingNewArchitectureFiles') }");
    expect(output).toContain('file("$buildDir/generated/autolinking/src/main/jni/Android-autolinking.cmake")');
    expect(output).toContain(".replace('rngesturehandler_codegen_autolinked_build', 'gh')");
    expect(output).toContain(".replace('_autolinked_build', '_b')");
    expect(output).not.toMatch(/D:[\\/]+b\b/i);
    expect(output).not.toContain('buildStagingDirectory');
  });

  it('does not duplicate the Gradle snippet on repeat runs', async () => {
    const first = await applyGradle(BASE_GRADLE);
    const second = await applyGradle(first);

    expect(second).toBe(first);
    expect(second.split(MARKER)).toHaveLength(2);
  });

  it('strips legacy D:/b staging declarations from previously generated build.gradle', async () => {
    const legacy = `${BASE_GRADLE}
android {
    externalNativeBuild {
        cmake {
            buildStagingDirectory file("D:/b")
        }
    }
    externalNativeBuild {
        cmake {
            path "src/main/jni/CMakeLists.txt"
        }
    }
}
${MARKER}
if (System.getProperty('os.name').toLowerCase().contains('windows')) {
    android.externalNativeBuild.cmake.buildStagingDirectory = file("D:/b")
    tasks.matching { it.name.contains('generateAutolinkingNewArchitectureFiles') }.configureEach {
        doLast {
            println 'legacy'
        }
    }
}
`;

    for (const input of [legacy, legacy.replace(/\n/g, '\r\n')]) {
      const output = await applyGradle(input);

      expect(output).not.toMatch(/D:[\\/]+b\b/i);
      expect(output).not.toContain('buildStagingDirectory');
      expect(output).not.toContain('D:\\b');
      expect(output.split(MARKER)).toHaveLength(2);
      expect(output).toContain('path "src/main/jni/CMakeLists.txt"');
      expect(output).toContain("generateAutolinkingNewArchitectureFiles");
    }
  });
});

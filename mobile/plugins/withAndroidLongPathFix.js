const { withAppBuildGradle } = require("@expo/config-plugins");

const CMAKE_ARG = "-DCMAKE_OBJECT_PATH_MAX=250";

/**
 * Windows builds fail when generated C++ codegen object paths exceed 260
 * characters (e.g. react-native-gesture-handler shadow node sources).
 * Passing CMAKE_OBJECT_PATH_MAX lets CMake hash those object file names.
 */
module.exports = function withAndroidLongPathFix(config) {
  return withAppBuildGradle(config, (cfg) => {
    if (cfg.modResults.language !== "groovy") return cfg;
    if (cfg.modResults.contents.includes(CMAKE_ARG)) return cfg;

    const defaultConfigRe = /(defaultConfig\s*\{[\s\S]*?)(\n(\s*)\})/;
    if (!defaultConfigRe.test(cfg.modResults.contents)) return cfg;

    cfg.modResults.contents = cfg.modResults.contents.replace(
      defaultConfigRe,
      (match, body, closing, indent) => {
        const innerIndent = `${indent}    `;
        const block = [
          `${innerIndent}// Windows builds hit MAX_PATH on generated codegen object paths.`,
          `${innerIndent}externalNativeBuild {`,
          `${innerIndent}    cmake {`,
          `${innerIndent}        arguments "${CMAKE_ARG}"`,
          `${innerIndent}    }`,
          `${innerIndent}}`,
        ].join("\n");
        return `${body}\n${block}${closing}`;
      }
    );

    return cfg;
  });
};

const fs = require("fs");
const path = require("path");
const { withAppBuildGradle, withDangerousMod } = require("@expo/config-plugins");

const DEV_SUFFIX_LINE = 'applicationIdSuffix ".dev"';
const DEBUG_STRINGS_XML = `<resources>
  <string name="app_name">SafeCordon Dev</string>
</resources>
`;

/**
 * Gives debug builds a separate package ID (com.safecordon.app.dev) and
 * launcher label (SafeCordon Dev) so local wireless debugging can live
 * side-by-side on the same phone as the Play Store build (com.safecordon.app).
 * Release builds remain completely untouched.
 */
module.exports = function withDevPackageSuffix(config) {
  config = withAppBuildGradle(config, (cfg) => {
    if (cfg.modResults.language !== "groovy") return cfg;
    if (cfg.modResults.contents.includes(DEV_SUFFIX_LINE)) return cfg;

    const debugBlockRe =
      /(buildTypes\s*\{[\s\S]*?\bdebug\s*\{[\s\S]*?signingConfig\s+signingConfigs\.debug)/;
    if (!debugBlockRe.test(cfg.modResults.contents)) return cfg;

    cfg.modResults.contents = cfg.modResults.contents.replace(
      debugBlockRe,
      `$1\n            ${DEV_SUFFIX_LINE}`
    );
    return cfg;
  });

  config = withDangerousMod(config, [
    "android",
    async (cfg) => {
      const targetDir = path.join(
        cfg.modRequest.platformProjectRoot,
        "app",
        "src",
        "debug",
        "res",
        "values"
      );
      fs.mkdirSync(targetDir, { recursive: true });
      fs.writeFileSync(
        path.join(targetDir, "strings.xml"),
        DEBUG_STRINGS_XML,
        "utf8"
      );
      return cfg;
    },
  ]);

  return config;
};

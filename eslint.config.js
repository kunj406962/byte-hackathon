import browser from "@inglorious/eslint-config/browser"
import typescript from "@inglorious/eslint-config/typescript"

export default [
  { ignores: ["dist*/**", ".agents/**", "graphify-out/**"] },
  ...browser,
  ...typescript,
  {
    rules: {
      "no-magic-numbers": "off",
      "@typescript-eslint/no-magic-numbers": "off",
    },
  },
  {
    // The simulation must round the same in Node and in every browser: see src/core/maths.ts.
    files: ["src/core/**", "src/gameplay/**"],
    ignores: ["src/gameplay/input.ts", "src/gameplay/controls.ts"],
    rules: {
      "no-restricted-properties": [
        "error",
        ...["sin", "cos", "tan", "atan", "atan2", "hypot", "exp", "log"].map(
          (property) => ({ object: "Math", property }),
        ),
      ],
    },
  },
]
